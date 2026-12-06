package config_test

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"filecanvas/internal/config"
)

func TestDefaultsKeepSourcesReadOnlyAndListenOnLoopback(t *testing.T) {
	cfg, err := config.Parse([]byte("sources: [{id: files, name: Files, path: ./library}]"), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	host, _, err := net.SplitHostPort(cfg.Listen)
	if err != nil || !net.ParseIP(host).IsLoopback() || !cfg.Sources[0].ReadOnly {
		t.Fatalf("unsafe defaults: %+v", cfg)
	}
}

func TestParseRejectsInvalidConfigs(t *testing.T) {
	base := t.TempDir()
	if err := os.MkdirAll(filepath.Join(base, "library", "state"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(base, "library"), filepath.Join(base, "alias")); err != nil {
		t.Fatal(err)
	}
	source := "sources: [{id: files, name: Files, path: ./library}]\n"
	tests := map[string]struct{ yaml, message string }{
		"empty":              {"", "empty"},
		"unknown key":        {source + "listne: 127.0.0.1:9000\n", "listne"},
		"unknown source key": {"sources: [{id: files, name: Files, path: ./library, mode: rw}]\n", "mode"},
		"two documents":      {source + "---\n" + source, "single YAML document"},
		"no sources":         {"listen: 127.0.0.1:8080\n", "at least one source"},
		"bad id":             {"sources: [{id: Files, name: Files, path: ./library}]\n", "must match"},
		"duplicate id":       {"sources: [{id: files, name: A, path: ./a}, {id: files, name: B, path: ./b}]\n", "more than once"},
		"missing name":       {"sources: [{id: files, path: ./library}]\n", "name"},
		"missing path":       {"sources: [{id: files, name: Files}]\n", "path is required"},
		"data in source":     {source + "dataDir: ./library/state\n", "dataDir"},
		"data via symlink":   {source + "dataDir: ./alias/new-state\n", "dataDir"},
		"source in data":     {"dataDir: ./library\nsources: [{id: files, name: Files, path: ./library/state}]\n", "dataDir"},
		"data equals source": {source + "dataDir: ./library\n", "dataDir"},
		"secret in source":   {source + "authKeyFile: ./library/auth.key\n", "secret key"},
		"writable alias":     {"sources: [{id: first, name: First, path: ./library, readOnly: false}, {id: nested, name: Nested, path: ./library/nested}]\n", "overlap"},
		"public listen":      {source + "listen: 0.0.0.0:8080\n", "loopback"},
		"all interfaces":     {source + "listen: :8080\n", "loopback"},
		"no port":            {source + "listen: 127.0.0.1\n", "host:port"},
		"host with port":     {source + "allowedHosts: [localhost:8080]\n", "without a port"},
		"no hosts":           {source + "allowedHosts: []\n", "at least one hostname"},
		"index interval":     {source + "index: {interval: hourly}\n", "duration"},
		"index too often":    {source + "index: {interval: 10s}\n", "at least"},
		"unknown index key":  {source + "index: {every: 1h}\n", "every"},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := config.Parse([]byte(tc.yaml), base)
			if err == nil || !strings.Contains(err.Error(), tc.message) {
				t.Fatalf("got %v, want error mentioning %q", err, tc.message)
			}
		})
	}
}

func TestNonLoopbackListenNeedsExplicitOptIn(t *testing.T) {
	base := t.TempDir()
	cfg, err := config.Parse([]byte("listen: 0.0.0.0:8080\ntransport: {mode: http, origin: 'http://files.example:8080'}\nallowedHosts: [Files.Example, \"::1\"]\nsources: [{id: files, name: Files, path: ./library}]\n"), base)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Transport.Mode != "http" || cfg.AllowedHosts[0] != "files.example" {
		t.Fatalf("got %+v", cfg)
	}
	for _, listen := range []string{"[::1]:8080", "127.0.0.2:8080"} {
		if _, err := config.Parse([]byte("listen: \""+listen+"\"\nsources: [{id: files, name: Files, path: ./library}]\n"), base); err != nil {
			t.Errorf("%s: %v", listen, err)
		}
	}
}

func TestLoadResolvesAgainstConfigDirectory(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "filecanvas.yaml")
	if err := os.WriteFile(path, []byte("sources: [{id: files, name: Files, path: library}]\n"), 0600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Sources[0].Path != filepath.Join(directory, "library") {
		t.Fatalf("got %s", cfg.Sources[0].Path)
	}
}

func TestRootShortcutIsReadOnlyAndRejectsDataOverlap(t *testing.T) {
	directory := t.TempDir()
	cfg, err := config.ForRoot("library", directory)
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Sources) != 1 || !cfg.Sources[0].ReadOnly {
		t.Fatalf("got %+v", cfg.Sources)
	}
	if _, err := config.ForRoot(".", directory); err == nil {
		t.Fatal("a root containing the default data directory was accepted")
	}
}
