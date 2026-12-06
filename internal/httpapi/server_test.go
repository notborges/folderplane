package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"filecanvas/internal/access"
	"filecanvas/internal/auth"
	"filecanvas/internal/boards"
	"filecanvas/internal/config"
	"filecanvas/internal/httpapi"
	"filecanvas/internal/preview"
	"filecanvas/internal/sources"
	"filecanvas/internal/store"
)

type fixture struct {
	accounts      *auth.Service
	session       auth.Session
	handler       http.Handler
	root, outside string
}

// newFixture serves a temp source "files", an unmounted source "offline" and a disabled source "off".
// webFS may be nil for API-only mode.
func newFixture(t *testing.T, webFS fs.FS) fixture {
	t.Helper()
	root, outside, data := t.TempDir(), t.TempDir(), t.TempDir()
	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewGray(image.Rect(0, 0, 40, 20)), nil); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string][]byte{
		"sample.txt":           []byte("sample"),
		"photo.jpg":            photo.Bytes(),
		"page.html":            []byte("<script>alert(1)</script>"),
		"drawing.svg":          []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`),
		"paper.pdf":            []byte("%PDF-1.7"),
		"clip.mp4":             []byte("0123456789"),
		"folder/inner.txt":     []byte("inner"),
		"Résumé \"final\".bin": []byte("x"),
	} {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, content, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("outside the source"), 0600); err != nil {
		t.Fatal(err)
	}
	for name, target := range map[string]string{
		"escape.txt":          filepath.Join(outside, "secret.txt"),
		"escape-dir":          outside,
		"relative-escape.txt": "../" + filepath.Base(outside) + "/secret.txt",
		"internal-dir":        "folder",
		"clip-link.mp4":       "clip.mp4",
	} {
		if err := os.Symlink(target, filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	registry := sources.Open([]config.Source{
		{ID: "files", Name: "Files", Path: root, ReadOnly: true},
		{ID: "offline", Name: "Offline", Path: filepath.Join(outside, "not-mounted"), ReadOnly: true},
		{ID: "off", Name: "Off", Path: root, ReadOnly: true, Disabled: true},
	}, logger)
	t.Cleanup(registry.Close)
	previews, err := preview.New(context.Background(), registry, preview.Options{CacheDirectory: filepath.Join(data, "thumbnails"), Logger: logger})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { previews.Close() })
	db, err := store.Open(context.Background(), filepath.Join(data, "filecanvas.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return authenticatedFixture(t,
		httpapi.Services{Library: registry, Previews: previews, Boards: boards.NewStore(db), Operations: registry},
		httpapi.Options{AllowedHosts: []string{"localhost"}, WebFS: webFS, Logger: logger},
		root, outside,
	)
}

func authenticatedFixture(t *testing.T, services httpapi.Services, options httpapi.Options, root, outside string) fixture {
	t.Helper()
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "auth.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	accounts, err := auth.New(ctx, db, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(accounts.Close)
	token, err := auth.Bootstrap(ctx, db, "owner")
	if err != nil {
		t.Fatal(err)
	}
	session, err := accounts.Activate(ctx, token, "cobalt orchard lantern 73", "http://localhost:8080")
	if err != nil {
		t.Fatal(err)
	}
	registry := services.Library.(*sources.Registry)
	bindings := []auth.SourceBinding{}
	for _, source := range registry.Sources(ctx) {
		bindings = append(bindings, auth.SourceBinding{ID: source.ID, Root: source.ID})
	}
	if err := accounts.SyncSources(ctx, bindings); err != nil {
		t.Fatal(err)
	}
	actor := auth.WithIdentity(ctx, session.Identity)
	for _, source := range bindings {
		if err := accounts.SetGrant(actor, session.User.ID, source.ID, "write"); err != nil {
			t.Fatal(err)
		}
	}
	guarded := access.NewSources(registry, accounts)
	services.Auth, services.Library, services.Operations, services.SourceStatus = accounts, guarded, guarded, registry
	if services.Previews != nil {
		services.Previews = access.NewPreviews(services.Previews.(*preview.Service), accounts)
	}
	return fixture{handler: httpapi.New(services, options), accounts: accounts, session: session, root: root, outside: outside}
}

// do sends a request; headers are name/value pairs.
func (f fixture) do(t *testing.T, method, target, body string, headers ...string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r.Host = "localhost:8080"
	r.AddCookie(&http.Cookie{Name: "folderplane_http_session", Value: f.session.Token})
	r.Header.Set("X-CSRF-Token", f.session.CSRF)
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	if strings.Contains(w.Body.String(), f.root) || strings.Contains(w.Body.String(), f.outside) {
		t.Fatalf("%s %s disclosed a host path", method, target)
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("%s %s: missing protective headers", method, target)
	}
	return w
}

func decode[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil {
		t.Fatalf("decode %q: %v", w.Body.String(), err)
	}
	return value
}

type apiError struct {
	Error struct{ Code, Message string } `json:"error"`
}

func TestErrorResponses(t *testing.T) {
	f := newFixture(t, nil)
	tests := []struct {
		name, method, target string
		status               int
		code                 string
	}{
		{"traversal", "GET", "/api/v1/sources/files/entries?path=..%2Fprivate", 400, "invalid_path"},
		{"absolute path", "GET", "/api/v1/sources/files/content?path=%2Fetc%2Fpasswd", 400, "invalid_path"},
		{"missing folder", "GET", "/api/v1/sources/files/entries?path=missing", 404, "not_found"},
		{"limit too large", "GET", "/api/v1/sources/files/entries?limit=5001", 400, "invalid_limit"},
		{"unknown source", "GET", "/api/v1/sources/nope/entries", 404, "not_found"},
		{"offline source", "GET", "/api/v1/sources/offline/entries", 503, "source_unavailable"},
		{"disabled source", "GET", "/api/v1/sources/off/entries", 403, "source_disabled"},
		{"folder content", "GET", "/api/v1/sources/files/content?path=folder", 400, "not_file"},
		{"escaping directory", "GET", "/api/v1/sources/files/entries?path=escape-dir", 403, "access_denied"},
		{"escaping file", "GET", "/api/v1/sources/files/content?path=escape.txt", 403, "access_denied"},
		{"relative escaping file", "GET", "/api/v1/sources/files/content?path=relative-escape.txt", 403, "access_denied"},
		{"escaping preview", "GET", "/api/v1/sources/files/text?path=escape.txt", 403, "access_denied"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			w := f.do(t, tc.method, tc.target, "")
			if w.Code != tc.status || decode[apiError](t, w).Error.Code != tc.code {
				t.Fatalf("got %d %s", w.Code, w.Body.String())
			}
		})
	}
	t.Run("untrusted hostname", func(t *testing.T) {
		r := httptest.NewRequest("GET", "/api/v1/sources", nil)
		r.Host = "attacker.invalid"
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		if w.Code != 403 || !strings.Contains(w.Body.String(), "host_not_allowed") {
			t.Fatalf("got %d %s", w.Code, w.Body.String())
		}
	})
}

func TestEntriesPaginate(t *testing.T) {
	f := newFixture(t, nil)
	type page struct {
		Path    string
		Entries []struct {
			Name, Path, Kind string
			Size             int64
		}
		// A pointer distinguishes an explicit null from a missing field.
		NextCursor *string
	}
	var names []string
	seen := make(map[string]bool)
	target := "/api/v1/sources/files/entries?path=.&limit=3"
	for range 10 {
		w := f.do(t, "GET", target, "")
		if w.Code != 200 {
			t.Fatalf("got %d %s", w.Code, w.Body.String())
		}
		body := decode[page](t, w)
		for _, e := range body.Entries {
			if seen[e.Path] {
				t.Fatalf("pagination repeated %s", e.Path)
			}
			seen[e.Path] = true
			if e.Name == "sample.txt" && (e.Path != "sample.txt" || e.Kind != "file" || e.Size != 6) {
				t.Fatalf("invalid file metadata: %+v", e)
			}
			names = append(names, e.Name)
		}
		if body.NextCursor == nil {
			if !strings.Contains(w.Body.String(), `"nextCursor":null`) {
				t.Fatal("last page must send nextCursor: null")
			}
			break
		}
		target = "/api/v1/sources/files/entries?path=.&limit=3&cursor=" + *body.NextCursor
	}
	if len(names) != 13 || names[0] != "folder" {
		t.Fatalf("got %v", names)
	}
	linked := f.do(t, "GET", "/api/v1/sources/files/entries?path=internal-dir", "")
	if linked.Code != 200 || len(decode[page](t, linked).Entries) != 1 {
		t.Fatalf("an internal directory link was refused: %d %s", linked.Code, linked.Body)
	}
}

func TestContentHeaders(t *testing.T) {
	f := newFixture(t, nil)
	tests := []struct {
		path, query, contentType, disposition string
	}{
		{"photo.jpg", "", "image/jpeg", "inline"},
		{"photo.jpg", "&download=1", "image/jpeg", "attachment"},
		{"clip.mp4", "", "video/mp4", "inline"},
		{"page.html", "", "application/octet-stream", "attachment"},
		{"drawing.svg", "", "application/octet-stream", "attachment"},
		{"sample.txt", "", "application/octet-stream", "attachment"},
		{"paper.pdf", "", "application/pdf", "attachment"},
	}
	for _, tc := range tests {
		t.Run(tc.path+tc.query, func(t *testing.T) {
			w := f.do(t, "GET", "/api/v1/sources/files/content?path="+tc.path+tc.query, "")
			h := w.Header()
			if w.Code != 200 || h.Get("Content-Type") != tc.contentType {
				t.Fatalf("got %d %q", w.Code, h.Get("Content-Type"))
			}
			if !strings.HasPrefix(h.Get("Content-Disposition"), tc.disposition+`; filename="`+tc.path+`"`) {
				t.Fatalf("disposition %q", h.Get("Content-Disposition"))
			}
			if h.Get("Content-Security-Policy") != "default-src 'none'; frame-ancestors 'none'; sandbox" ||
				h.Get("Cache-Control") != "no-store" || h.Get("Last-Modified") == "" {
				t.Fatalf("headers %v", h)
			}
		})
	}
	t.Run("unicode filename", func(t *testing.T) {
		w := f.do(t, "GET", "/api/v1/sources/files/content?path=R%C3%A9sum%C3%A9%20%22final%22.bin", "")
		want := `attachment; filename="R_sum_ \"final\".bin"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.bin`
		if got := w.Header().Get("Content-Disposition"); got != want {
			t.Fatalf("got %s", got)
		}
	})
}

func TestContentRange(t *testing.T) {
	f := newFixture(t, nil)
	w := f.do(t, "GET", "/api/v1/sources/files/content?path=clip-link.mp4", "", "Range", "bytes=2-5")
	if w.Code != 206 || w.Body.String() != "2345" || w.Header().Get("Content-Range") != "bytes 2-5/10" {
		t.Fatalf("range through an internal file link: %d %q %v", w.Code, w.Body.String(), w.Header())
	}
}

func TestTextAndThumbnail(t *testing.T) {
	f := newFixture(t, nil)
	w := f.do(t, "GET", "/api/v1/sources/files/text?path=folder/inner.txt&limit=4", "")
	text := decode[struct {
		Path, Text, Encoding string
		Truncated            bool
		Size                 int64
	}](t, w)
	if w.Code != 200 || text.Text != "inne" || !text.Truncated || text.Encoding != "utf-8" || text.Size != 5 || text.Path != "folder/inner.txt" {
		t.Fatalf("text: %d %s", w.Code, w.Body.String())
	}
	w = f.do(t, "GET", "/api/v1/sources/files/thumbnail?path=photo.jpg&size=256", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("thumbnail: %d %v", w.Code, w.Header())
	}
	if config, err := jpeg.DecodeConfig(w.Body); err != nil || config.Width != 40 || config.Height != 20 {
		t.Fatalf("small images keep their size: %+v %v", config, err)
	}

}

func TestBoardsAPI(t *testing.T) {
	f := newFixture(t, nil)
	type board struct {
		ID, Name, UpdatedAt string
		Version             int64
		Document            json.RawMessage
	}
	w := f.do(t, "POST", "/api/v1/boards", `{"name":"Trip","document":{"frames":[]}}`)
	created := decode[board](t, w)
	if w.Code != 201 || created.Version != 1 || string(created.Document) != `{"frames":[]}` || w.Header().Get("Location") != "/api/v1/boards/"+created.ID {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	w = f.do(t, "PUT", "/api/v1/boards/"+created.ID, `{"name":"Trip","document":{"frames":[1]},"version":1}`)
	if w.Code != 200 || decode[board](t, w).Version != 2 {
		t.Fatalf("update: %d %s", w.Code, w.Body.String())
	}
	w = f.do(t, "PUT", "/api/v1/boards/"+created.ID, `{"name":"Stale","document":{},"version":1}`)
	conflict := decode[struct {
		Error   struct{ Code string }
		Current board
	}](t, w)
	if w.Code != 409 || conflict.Error.Code != "version_conflict" || conflict.Current.Version != 2 || string(conflict.Current.Document) != `{"frames":[1]}` {
		t.Fatalf("conflict: %d %s", w.Code, w.Body.String())
	}
	w = f.do(t, "GET", "/api/v1/boards", "")
	list := decode[struct{ Boards []map[string]any }](t, w)
	if len(list.Boards) != 1 || list.Boards[0]["document"] != nil || list.Boards[0]["version"] != float64(2) {
		t.Fatalf("list: %s", w.Body.String())
	}
	if w := f.do(t, "DELETE", "/api/v1/boards/"+created.ID, ""); w.Code != 204 {
		t.Fatalf("delete: %d", w.Code)
	}
	if w := f.do(t, "GET", "/api/v1/boards/"+created.ID, ""); w.Code != 404 {
		t.Fatalf("get after delete: %d", w.Code)
	}
}

func TestBoardRequestValidation(t *testing.T) {
	f := newFixture(t, nil)
	for name, tc := range map[string]struct {
		method, body string
		headers      []string
		status       int
		code         string
	}{
		"cross-site browser": {"POST", `{"name":"x","document":{}}`, []string{"Sec-Fetch-Site", "cross-site"}, 403, "cross_origin_rejected"},
		"foreign origin":     {"POST", `{"name":"x","document":{}}`, []string{"Origin", "https://attacker.invalid"}, 403, "cross_origin_rejected"},
		"form content type":  {"POST", `{"name":"x","document":{}}`, []string{"Content-Type", "text/plain"}, 415, "unsupported_media_type"},
		"unknown field":      {"POST", `{"name":"x","document":{},"owner":"root"}`, nil, 400, "invalid_body"},
		"trailing data":      {"POST", `{"name":"x","document":{}} {}`, nil, 400, "invalid_body"},
		"array document":     {"POST", `{"name":"x","document":[]}`, nil, 400, "invalid_document"},
		"empty name":         {"POST", `{"name":"","document":{}}`, nil, 400, "invalid_name"},
		"missing version":    {"PUT", `{"name":"x","document":{}}`, nil, 400, "invalid_version"},
		"too large":          {"POST", `{"name":"x","document":{"a":"` + strings.Repeat("x", 3<<20) + `"}}`, nil, 413, "too_large"},
	} {
		t.Run(name, func(t *testing.T) {
			target := "/api/v1/boards"
			if tc.method == "PUT" {
				target += "/some-id"
			}
			w := f.do(t, tc.method, target, tc.body, tc.headers...)
			if w.Code != tc.status || decode[apiError](t, w).Error.Code != tc.code {
				t.Fatalf("got %d %s", w.Code, w.Body.String())
			}
		})
	}
	same := f.do(t, "POST", "/api/v1/boards", `{"name":"x","document":{}}`, "Sec-Fetch-Site", "same-origin", "Origin", "http://localhost:8080")
	if same.Code != 201 {
		t.Fatalf("same-origin browser request: %d %s", same.Code, same.Body.String())
	}
}
