package main

import (
	"crypto/x509"
	"errors"
	"flag"
	"net"
	"net/http"
	"net/url"
	"os"
	"time"

	"filecanvas/internal/config"
	"filecanvas/internal/transport"
)

func healthCommand(args []string) error {
	flags := flag.NewFlagSet("healthcheck", flag.ContinueOnError)
	path := flags.String("config", os.Getenv("FILECANVAS_CONFIG"), "YAML configuration file")
	if err := flags.Parse(args); err != nil {
		return err
	}
	cfg := config.Config{Listen: config.DefaultListen}
	if *path != "" {
		var err error
		cfg, err = config.Load(*path)
		if err != nil {
			return err
		}
	}
	host, port, err := net.SplitHostPort(cfg.Listen)
	if err != nil {
		return err
	}
	if host == "" || host == "0.0.0.0" {
		host = "127.0.0.1"
	} else if host == "::" {
		host = "::1"
	}
	endpoint := "http://" + net.JoinHostPort(host, port) + "/healthz"
	clientTransport := &http.Transport{Proxy: nil}
	if cfg.Transport.NativeTLS() {
		origin, err := url.Parse(cfg.Transport.Origin)
		if err != nil {
			return err
		}
		pool, err := x509.SystemCertPool()
		if err != nil {
			pool = x509.NewCertPool()
		}
		certificate, err := os.ReadFile(cfg.Transport.Certificate)
		if err != nil {
			return err
		}
		if !pool.AppendCertsFromPEM(certificate) {
			return errors.New("healthcheck certificate is invalid")
		}
		clientTransport.TLSClientConfig = transport.StrictTLS()
		clientTransport.TLSClientConfig.RootCAs = pool
		clientTransport.TLSClientConfig.ServerName = origin.Hostname()
		endpoint = "https://" + net.JoinHostPort(host, port) + "/healthz"
	}
	defer clientTransport.CloseIdleConnections()
	request, err := http.NewRequest("GET", endpoint, nil)
	if err != nil {
		return err
	}
	if cfg.Transport.Origin != "" {
		origin, err := url.Parse(cfg.Transport.Origin)
		if err != nil {
			return err
		}
		request.Host = origin.Host
	}
	client := &http.Client{Timeout: 2 * time.Second, Transport: clientTransport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return errors.New("server is not healthy")
	}
	return nil
}
