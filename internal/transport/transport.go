// Package transport validates deployment boundaries independently of account authorization.
package transport

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
)

type Config struct {
	Mode             string   `yaml:"mode"`
	Origin           string   `yaml:"origin"`
	Certificate      string   `yaml:"certificate"`
	Key              string   `yaml:"key"`
	TrustedProxies   []string `yaml:"trustedProxies"`
	AllowHTTPBackend bool     `yaml:"allowHTTPBackend"`
}

func (c Config) Validate(listen string) error {
	host, port, err := net.SplitHostPort(listen)
	if err != nil || port == "" {
		return errors.New("listen must be host:port")
	}
	mode := c.mode()
	if c.AllowHTTPBackend && (mode != "proxy" || c.NativeTLS()) {
		return errors.New("allowHTTPBackend belongs to proxy mode without backend TLS")
	}
	if mode == "local" {
		// A DNS name such as localhost could be reconfigured; bind an actual loopback IP.
		ip := net.ParseIP(host)
		if ip == nil || !ip.IsLoopback() {
			return errors.New("local HTTP must bind a loopback IP; choose an explicit network transport mode")
		}
	} else if mode != "http" && mode != "https" && mode != "proxy" {
		return errors.New("transport mode must be local, http, https, or proxy")
	}
	if mode != "local" || c.Origin != "" {
		origin, err := url.Parse(c.Origin)
		if err != nil || origin.Hostname() == "" || origin.User != nil || origin.RawQuery != "" || origin.Fragment != "" || origin.Path != "" || origin.Opaque != "" {
			return errors.New("transport origin must be an absolute origin without a path, credentials, query, or fragment")
		}
		want := "http"
		if c.Secure() {
			want = "https"
		}
		if origin.Scheme != want {
			return fmt.Errorf("transport origin must use %s", want)
		}
	}
	if mode == "https" || (mode == "proxy" && (c.Certificate != "" || c.Key != "")) {
		if c.Certificate == "" || c.Key == "" {
			return errors.New("native HTTPS requires certificate and key files")
		}
	} else if c.Certificate != "" || c.Key != "" {
		return errors.New("certificate and key belong to native HTTPS mode")
	}
	if mode == "proxy" {
		if len(c.TrustedProxies) == 0 {
			return errors.New("proxy mode requires explicit trusted proxy CIDRs")
		}
		for _, value := range c.TrustedProxies {
			prefix, err := netip.ParsePrefix(value)
			if err != nil || prefix.Bits() == 0 {
				return errors.New("trusted proxy entries must be explicit, non-universal CIDRs")
			}
			if !c.NativeTLS() && !prefix.Masked().Addr().Unmap().IsLoopback() && !(c.AllowHTTPBackend && privateProxyPrefix(prefix)) {
				return errors.New("plaintext proxy backends require loopback peers; use backend TLS for another network hop")
			}
		}
		if !c.NativeTLS() && !c.AllowHTTPBackend {
			ip := net.ParseIP(host)
			if ip == nil || !ip.IsLoopback() {
				return errors.New("plaintext proxy backends must bind loopback; configure backend TLS for a network listener")
			}
		}
	} else if len(c.TrustedProxies) != 0 {
		return errors.New("trusted proxies belong to proxy mode")
	}
	return nil
}

func (c Config) mode() string {
	if c.Mode == "" {
		return "local"
	}
	return c.Mode
}
func (c Config) Secure() bool { return c.mode() == "https" || c.mode() == "proxy" }
func (c Config) NativeTLS() bool {
	return c.mode() == "https" || (c.mode() == "proxy" && c.Certificate != "" && c.Key != "")
}
func (c Config) InsecureNetwork() bool {
	return c.mode() == "http" || (c.mode() == "proxy" && c.AllowHTTPBackend)
}

func privateProxyPrefix(prefix netip.Prefix) bool {
	for _, network := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"} {
		allowed := netip.MustParsePrefix(network)
		if prefix.Bits() >= allowed.Bits() && allowed.Contains(prefix.Masked().Addr()) {
			return true
		}
	}
	return false
}

func (c Config) RequestOrigin(r *http.Request) (string, error) {
	if c.NativeTLS() && r.TLS == nil {
		return "", errors.New("HTTPS is required on this listener")
	}
	if c.mode() == "proxy" {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			return "", errors.New("untrusted proxy")
		}
		ip, err := netip.ParseAddr(host)
		if err != nil {
			return "", errors.New("untrusted proxy")
		}
		trusted := false
		for _, value := range c.TrustedProxies {
			prefix, err := netip.ParsePrefix(value)
			if err == nil && prefix.Contains(ip.Unmap()) {
				trusted = true
			}
		}
		if !trusted || r.Header.Get("X-Forwarded-Proto") != "https" {
			return "", errors.New("untrusted or unencrypted proxy request")
		}
	} else if c.NativeTLS() && r.TLS == nil {
		return "", errors.New("HTTPS is required on this listener")
	}
	scheme := "http"
	if c.Secure() {
		scheme = "https"
	}
	origin := scheme + "://" + r.Host
	if c.Origin != "" && origin != c.Origin {
		return "", errors.New("request does not match the configured origin")
	}
	if c.mode() == "local" {
		host := r.Host
		if value, _, err := net.SplitHostPort(host); err == nil {
			host = value
		}
		host = strings.Trim(host, "[]")
		ip := net.ParseIP(host)
		if host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			return "", errors.New("local HTTP origin must use localhost or a loopback IP")
		}
	}
	return origin, nil
}

func (c Config) ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	if c.mode() == "proxy" {
		if _, err := c.RequestOrigin(r); err != nil {
			return host
		}
		// The proxy must replace this with one client address, not append an untrusted chain.
		if ip := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Forwarded-For"))); ip != nil {
			return ip.String()
		}
	}
	return host
}

func StrictTLS() *tls.Config {
	return &tls.Config{
		MinVersion:             tls.VersionTLS13,
		MaxVersion:             tls.VersionTLS13,
		CurvePreferences:       []tls.CurveID{tls.X25519MLKEM768},
		SessionTicketsDisabled: true,
		VerifyConnection: func(state tls.ConnectionState) error {
			if state.Version != tls.VersionTLS13 || state.CurveID != tls.X25519MLKEM768 {
				return errors.New("hybrid post-quantum TLS is required")
			}
			return nil
		},
	}
}
