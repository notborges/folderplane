package transport

import (
	"crypto/mldsa"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHybridTLSRequiresExchangeAndVerifiesPQIdentity(t *testing.T) {
	key, err := mldsa.GenerateKey(mldsa.MLDSA65())
	if err != nil {
		t.Fatal(err)
	}
	root := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Disposable TLS fixture"}, NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour), BasicConstraintsValid: true, IsCA: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature}
	rootDER, err := x509.CreateCertificate(rand.Reader, root, root, key.Public(), key)
	if err != nil {
		t.Fatal(err)
	}
	rootCert, err := x509.ParseCertificate(rootDER)
	if err != nil {
		t.Fatal(err)
	}
	leaf := &x509.Certificate{SerialNumber: big.NewInt(2), DNSNames: []string{"localhost"}, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, NotBefore: root.NotBefore, NotAfter: root.NotAfter, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	leafDER, err := x509.CreateCertificate(rand.Reader, leaf, rootCert, key.Public(), key)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	server.TLS = StrictTLS()
	server.TLS.Certificates = []tls.Certificate{{Certificate: [][]byte{leafDER, rootDER}, PrivateKey: key}}
	server.StartTLS()
	defer server.Close()
	pool := x509.NewCertPool()
	pool.AddCert(rootCert)
	client := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS13, CurvePreferences: []tls.CurveID{tls.X25519MLKEM768}}}, Timeout: 5 * time.Second}
	defer client.CloseIdleConnections()
	response, err := client.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 204 || response.TLS.CurveID != tls.X25519MLKEM768 || response.TLS.PeerCertificates[0].SignatureAlgorithm != rootCert.SignatureAlgorithm {
		t.Fatal("negotiated an unexpected transport")
	}
	for _, config := range []*tls.Config{
		{RootCAs: pool, MinVersion: tls.VersionTLS13, CurvePreferences: []tls.CurveID{tls.X25519}},
		{RootCAs: pool, MaxVersion: tls.VersionTLS12},
		{RootCAs: x509.NewCertPool(), MinVersion: tls.VersionTLS13, CurvePreferences: []tls.CurveID{tls.X25519MLKEM768}},
	} {
		transport := &http.Transport{TLSClientConfig: config}
		client := &http.Client{Transport: transport, Timeout: 5 * time.Second}
		if response, err := client.Get(server.URL); err == nil {
			response.Body.Close()
			t.Fatal("accepted classical exchange, old TLS, or an untrusted identity")
		}
		transport.CloseIdleConnections()
	}
}

func TestDeploymentBoundariesRejectImplicitExposureAndSpoofedProxy(t *testing.T) {
	if err := (Config{}).Validate("0.0.0.0:8080"); err == nil {
		t.Fatal("default exposed HTTP beyond loopback")
	}
	if err := (Config{Mode: "http", Origin: "http://server.invalid:8080"}).Validate("0.0.0.0:8080"); err != nil {
		t.Fatal(err)
	}
	proxy := Config{Mode: "proxy", Origin: "https://files.invalid", TrustedProxies: []string{"127.0.0.1/32"}}
	if err := proxy.Validate("127.0.0.1:8080"); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "https://files.invalid/", nil)
	r.Header.Set("X-Forwarded-Proto", "https")
	r.RemoteAddr = "192.0.2.1:1234"
	if _, err := proxy.RequestOrigin(r); err == nil {
		t.Fatal("trusted an arbitrary forwarding header")
	}
	r.RemoteAddr = "127.0.0.1:1234"
	if _, err := proxy.RequestOrigin(r); err != nil {
		t.Fatal(err)
	}
	r.Host = "other.invalid"
	if _, err := proxy.RequestOrigin(r); err == nil {
		t.Fatal("accepted a different external origin")
	}
	for _, test := range []struct {
		name, peer   string
		allow, valid bool
	}{
		{"LAN requires opt-in", "192.168.20.2/32", false, false},
		{"private LAN", "192.168.20.2/32", true, true},
		{"private IPv6", "fd12:3456::2/128", true, true},
		{"public peer", "203.0.113.2/32", true, false},
		{"partially private range", "10.0.0.0/7", true, false},
		{"universal peer", "0.0.0.0/0", true, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			config := Config{Mode: "proxy", Origin: "https://files.invalid", TrustedProxies: []string{test.peer}, AllowHTTPBackend: test.allow}
			if err := config.Validate("0.0.0.0:8080"); (err == nil) != test.valid {
				t.Fatalf("validate: %v", err)
			}
		})
	}
	if err := (Config{Mode: "http", Origin: "http://files.invalid", AllowHTTPBackend: true}).Validate("0.0.0.0:8080"); err == nil {
		t.Fatal("accepted a proxy-only opt-in in direct HTTP mode")
	}
}
