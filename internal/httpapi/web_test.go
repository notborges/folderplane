package httpapi_test

import (
	"strings"
	"testing"
	"testing/fstest"
)

func TestServesOnlyBuiltAssets(t *testing.T) {
	assets := fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<!doctype html><title>Folderplane</title>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log('fixture')")},
		"private.txt":   &fstest.MapFile{Data: []byte("not a public asset")},
	}
	f := newFixture(t, assets)
	for _, tc := range []struct {
		path   string
		status int
	}{
		{"/", 200}, {"/assets/app.js", 200}, {"/assets/", 404}, {"/private.txt", 404}, {"/api/unknown", 404},
	} {
		t.Run(tc.path, func(t *testing.T) {
			rec := f.do(t, "GET", tc.path, "")
			if rec.Code != tc.status {
				t.Fatalf("got %d for %s", rec.Code, tc.path)
			}
			if strings.Contains(rec.Body.String(), "not a public asset") {
				t.Fatal("served a non-asset file")
			}
			if tc.path == "/" && !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
				t.Fatal("missing HTML content type")
			}
			csp := rec.Header().Get("Content-Security-Policy")
			if tc.status == 200 && (!strings.Contains(csp, "script-src 'self'") || !strings.Contains(csp, "worker-src 'self' blob:") || strings.Contains(csp, "unsafe-eval")) {
				t.Fatalf("interface security policy: %s", csp)
			}
		})
	}
}
