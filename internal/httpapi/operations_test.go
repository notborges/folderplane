package httpapi_test

import (
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/config"
	"filecanvas/internal/httpapi"
	"filecanvas/internal/sources"
)

// newWritableFixture serves one writable source ("rw") and one read-only
// source ("ro") over the same disposable folder.
func newWritableFixture(t *testing.T) fixture {
	t.Helper()
	root := writableRoot(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	registry := sources.Open([]config.Source{
		{ID: "rw", Name: "Writable", Path: root, ReadOnly: false},
		{ID: "ro", Name: "Read-only", Path: root, ReadOnly: true},
	}, logger)
	t.Cleanup(registry.Close)
	return authenticatedFixture(t,
		httpapi.Services{Library: registry, Operations: registry},
		httpapi.Options{AllowedHosts: []string{"localhost"}, Logger: logger}, root, t.TempDir(),
	)
}

func writableRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	for _, dir := range []string{"Inbox", "Archive"} {
		if err := os.Mkdir(filepath.Join(root, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"Inbox/a.txt", "Inbox/b.txt", "Archive/b.txt"} {
		if err := os.WriteFile(filepath.Join(root, filepath.FromSlash(name)), []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

type entryResult struct {
	Path  string `json:"path"`
	Entry *struct {
		Path string `json:"path"`
		Kind string `json:"kind"`
	} `json:"entry"`
	Error *struct{ Code string } `json:"error"`
}

func TestCreateFolderAPI(t *testing.T) {
	f := newWritableFixture(t)
	w := f.do(t, "POST", "/api/v1/sources/rw/folders", `{"path":"Inbox","name":"New"}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", w.Code, w.Body)
	}
	created := decode[struct {
		Entry struct{ Path, Kind string }
	}](t, w)
	if created.Entry.Path != "Inbox/New" || created.Entry.Kind != "directory" {
		t.Fatalf("created %+v", created)
	}
	cases := []struct {
		source, body string
		status       int
		code         string
	}{
		{"rw", `{"path":"Inbox","name":"New"}`, http.StatusConflict, "conflict"},
		{"rw", `{"path":"Inbox","name":"a:b"}`, http.StatusBadRequest, "invalid_name"},
		{"rw", `{"path":"../x","name":"y"}`, http.StatusBadRequest, "invalid_path"},
		{"rw", `{"path":"Inbox","name":"y","extra":1}`, http.StatusBadRequest, "invalid_body"},
		{"ro", `{"path":"Inbox","name":"Other"}`, http.StatusForbidden, "read_only"},
		{"nope", `{"path":"Inbox","name":"Other"}`, http.StatusNotFound, "not_found"},
	}
	for _, c := range cases {
		w := f.do(t, "POST", "/api/v1/sources/"+c.source+"/folders", c.body)
		if w.Code != c.status || decode[apiError](t, w).Error.Code != c.code {
			t.Errorf("%s %s: %d %s, want %d %s", c.source, c.body, w.Code, w.Body, c.status, c.code)
		}
	}
	if _, err := os.Stat(filepath.Join(f.root, "Inbox", "Other")); !os.IsNotExist(err) {
		t.Fatal("the read-only source created a folder")
	}
}

func TestWritesNeedJSONAndSameOrigin(t *testing.T) {
	f := newWritableFixture(t)
	r := f.do(t, "POST", "/api/v1/sources/rw/folders", `{"path":"Inbox","name":"X"}`, "Content-Type", "text/plain")
	if r.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("form-like body: %d", r.Code)
	}
	r = f.do(t, "POST", "/api/v1/sources/rw/trash", `{"paths":["Inbox/a.txt"]}`, "Sec-Fetch-Site", "cross-site")
	if r.Code != http.StatusForbidden || decode[apiError](t, r).Error.Code != "cross_origin_rejected" {
		t.Fatalf("cross-site trash: %d %s", r.Code, r.Body)
	}
	if _, err := os.Stat(filepath.Join(f.root, "Inbox", "a.txt")); err != nil {
		t.Fatal("a refused request changed a file")
	}
}

func TestMoveAPIReportsEachItem(t *testing.T) {
	f := newWritableFixture(t)
	w := f.do(t, "POST", "/api/v1/sources/rw/move", `{"items":[
		{"path":"Inbox/a.txt","to":"Archive"},
		{"path":"Inbox/b.txt","to":"Archive"},
		{"path":"Inbox","to":"Inbox"}
	]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("move: %d %s", w.Code, w.Body)
	}
	results := decode[struct{ Results []entryResult }](t, w).Results
	if len(results) != 3 || results[0].Entry == nil || results[0].Entry.Path != "Archive/a.txt" ||
		results[1].Error == nil || results[1].Error.Code != "conflict" ||
		results[2].Error == nil || results[2].Error.Code != "into_itself" {
		t.Fatalf("results %s", w.Body)
	}
	if data, _ := os.ReadFile(filepath.Join(f.root, "Archive", "b.txt")); string(data) != "Archive/b.txt" {
		t.Fatal("a conflicting move replaced a file")
	}
	// Undo with the item as the move left it, then with a stale description.
	w = f.do(t, "POST", "/api/v1/sources/rw/move", `{"items":[{"path":"Archive/a.txt","to":"Inbox","expect":{"kind":"directory"}}]}`)
	if r := decode[struct{ Results []entryResult }](t, w).Results; r[0].Error == nil || r[0].Error.Code != "changed" {
		t.Fatalf("stale undo: %s", w.Body)
	}
	w = f.do(t, "POST", "/api/v1/sources/rw/move", `{"items":[{"path":"Archive/a.txt","to":"Inbox","name":"a.txt","expect":{"kind":"file"}}]}`)
	if r := decode[struct{ Results []entryResult }](t, w).Results; r[0].Entry == nil || r[0].Entry.Path != "Inbox/a.txt" {
		t.Fatalf("undo: %s", w.Body)
	}
}

func TestTrashAPI(t *testing.T) {
	f := newWritableFixture(t)
	w := f.do(t, "POST", "/api/v1/sources/rw/trash", `{"paths":["Inbox/a.txt","Inbox/missing.txt"]}`)
	trashed := decode[struct {
		Results []struct {
			Item  *struct{ ID, Path string }
			Error *struct{ Code string }
		}
	}](t, w).Results
	if len(trashed) != 2 || trashed[0].Item == nil || trashed[0].Item.Path != "Inbox/a.txt" || trashed[1].Error == nil || trashed[1].Error.Code != "not_found" {
		t.Fatalf("trash: %s", w.Body)
	}
	id := trashed[0].Item.ID

	listing := decode[struct{ Items []struct{ ID string } }](t, f.do(t, "GET", "/api/v1/sources/rw/trash", ""))
	if len(listing.Items) != 1 || listing.Items[0].ID != id {
		t.Fatalf("trash listing %+v", listing)
	}
	if w := f.do(t, "GET", "/api/v1/sources/rw/entries?path=.filecanvas-trash", ""); w.Code != http.StatusNotFound {
		t.Fatalf("trash browsable: %d", w.Code)
	}
	if w := f.do(t, "POST", "/api/v1/sources/ro/trash", `{"paths":["Inbox/b.txt"]}`); decode[struct {
		Results []struct{ Error *struct{ Code string } }
	}](t, w).Results[0].Error.Code != "read_only" {
		t.Fatalf("read-only trash: %s", w.Body)
	}

	w = f.do(t, "POST", "/api/v1/sources/rw/trash/restore", `{"items":[{"id":"`+id+`"}]}`)
	if r := decode[struct{ Results []entryResult }](t, w).Results; r[0].Entry == nil || r[0].Entry.Path != "Inbox/a.txt" {
		t.Fatalf("restore: %s", w.Body)
	}

	f.do(t, "POST", "/api/v1/sources/rw/trash", `{"paths":["Inbox/a.txt","Inbox/b.txt"]}`)
	w = f.do(t, "POST", "/api/v1/sources/rw/trash/delete", `{"all":true}`)
	if r := decode[struct {
		Results []struct{ Error *struct{ Code string } }
	}](t, w).Results; len(r) != 2 || r[0].Error != nil || r[1].Error != nil {
		t.Fatalf("empty trash: %s", w.Body)
	}
	for _, name := range []string{"a.txt", "b.txt"} {
		if _, err := os.Stat(filepath.Join(f.root, "Inbox", name)); !os.IsNotExist(err) {
			t.Fatalf("%s survived emptying the trash", name)
		}
	}
}
