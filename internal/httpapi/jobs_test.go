package httpapi_test

import (
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"filecanvas/internal/access"
	"filecanvas/internal/config"
	"filecanvas/internal/httpapi"
	"filecanvas/internal/operations"
	"filecanvas/internal/sources"
)

type jobJSON struct {
	ID       string `json:"id"`
	State    string `json:"state"`
	Conflict *struct {
		ID       string `json:"id"`
		Existing struct{ Path string }
		Incoming struct {
			Kind string
			Size int64
		}
	} `json:"conflict"`
	Items []struct {
		Status string `json:"status"`
		Name   string `json:"name"`
		Entry  *struct{ Path string }
		Error  *struct{ Code string }
	} `json:"items"`
}

func newJobsFixture(t *testing.T) fixture {
	t.Helper()
	root := writableRoot(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	other := t.TempDir()
	if err := os.WriteFile(filepath.Join(other, "c.txt"), []byte("c"), 0o600); err != nil {
		t.Fatal(err)
	}
	registry := sources.Open([]config.Source{
		{ID: "rw", Name: "Writable", Path: root},
		{ID: "other", Name: "Other", Path: other},
	}, logger)
	f := authenticatedFixture(t, httpapi.Services{Library: registry, Operations: registry}, httpapi.Options{AllowedHosts: []string{"localhost"}, Logger: logger}, root, t.TempDir())
	guarded := access.NewSources(registry, f.accounts)
	jobs := operations.New(guarded)
	t.Cleanup(func() {
		jobs.Close()
		registry.Close()
	})
	f.handler = httpapi.New(
		httpapi.Services{Auth: f.accounts, SourceStatus: registry, Library: guarded, Operations: guarded, Jobs: access.NewJobs(jobs, f.accounts)},
		httpapi.Options{AllowedHosts: []string{"localhost"}, Logger: logger},
	)
	return f
}

func pollJob(t *testing.T, f fixture, id string, states ...string) jobJSON {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		job := decode[jobJSON](t, f.do(t, "GET", "/api/v1/operations/"+id, ""))
		for _, state := range states {
			if job.State == state {
				return job
			}
		}
	}
	t.Fatalf("operation %s never reached %v", id, states)
	return jobJSON{}
}

func TestCopyJobAPI(t *testing.T) {
	f := newJobsFixture(t)
	w := f.do(t, "POST", "/api/v1/operations",
		`{"action":"copy","items":[{"from":{"sourceId":"other","path":"c.txt"},"to":{"sourceId":"rw","path":"Inbox"}},`+
			`{"from":{"sourceId":"rw","path":"Inbox/a.txt"},"to":{"sourceId":"other","path":"."}}]}`)
	if w.Code != http.StatusAccepted || w.Header().Get("Location") == "" {
		t.Fatalf("submit: %d %s", w.Code, w.Body)
	}
	job := pollJob(t, f, decode[jobJSON](t, w).ID, "done")
	if job.Items[0].Entry == nil || job.Items[0].Entry.Path != "Inbox/c.txt" || job.Items[1].Status != "done" {
		t.Fatalf("job = %+v", job)
	}
	listed := decode[struct{ Operations []jobJSON }](t, f.do(t, "GET", "/api/v1/operations", ""))
	if len(listed.Operations) != 1 || listed.Operations[0].ID != job.ID {
		t.Fatalf("list = %+v", listed)
	}
	if w := f.do(t, "DELETE", "/api/v1/operations/"+job.ID, ""); w.Code != http.StatusNoContent {
		t.Fatalf("dismiss: %d %s", w.Code, w.Body)
	}
	if w := f.do(t, "GET", "/api/v1/operations/"+job.ID, ""); w.Code != http.StatusNotFound || decode[apiError](t, w).Error.Code != "operation_not_found" {
		t.Fatalf("after dismiss: %d %s", w.Code, w.Body)
	}
}

func TestJobConflictAPI(t *testing.T) {
	f := newJobsFixture(t)
	w := f.do(t, "POST", "/api/v1/operations", `{"action":"copy","items":[{"from":{"sourceId":"rw","path":"Inbox/b.txt"},"to":{"sourceId":"rw","path":"Archive"}}]}`)
	id := decode[jobJSON](t, w).ID
	waiting := pollJob(t, f, id, "waiting")
	if waiting.Conflict == nil || waiting.Conflict.Existing.Path != "Archive/b.txt" || waiting.Conflict.Incoming.Kind != "file" {
		t.Fatalf("conflict = %+v", waiting.Conflict)
	}
	if w := f.do(t, "POST", "/api/v1/operations/"+id+"/decide", `{"conflict":"nope","decision":"skip"}`); w.Code != http.StatusConflict {
		t.Fatalf("stale decision: %d %s", w.Code, w.Body)
	}
	body := fmt.Sprintf(`{"conflict":%q,"decision":"keep_both"}`, waiting.Conflict.ID)
	if w := f.do(t, "POST", "/api/v1/operations/"+id+"/decide", body); w.Code != http.StatusOK {
		t.Fatalf("decide: %d %s", w.Code, w.Body)
	}
	if job := pollJob(t, f, id, "done"); job.Items[0].Name != "b 2.txt" {
		t.Fatalf("job = %+v", job)
	}
}

func TestJobRefusalsAPI(t *testing.T) {
	f := newJobsFixture(t)
	cases := []struct {
		body   string
		status int
		code   string
	}{
		{`{"action":"delete","items":[{"from":{"sourceId":"rw","path":"Inbox/a.txt"},"to":{"sourceId":"rw","path":"."}}]}`, http.StatusBadRequest, "invalid_body"},
		{`{"action":"copy","items":[]}`, http.StatusBadRequest, "invalid_body"},
		{`{"action":"copy","items":[{"from":{"sourceId":"rw","path":"Inbox/a.txt"},"to":{"sourceId":"nope","path":"."}}]}`, http.StatusNotFound, "not_found"},
		{`{"action":"copy","items":[{"from":{"sourceId":"rw","path":"Inbox/a.txt"},"to":{"sourceId":"rw","path":"."},"name":"a/b"}]}`, http.StatusBadRequest, "invalid_name"},
	}
	for _, c := range cases {
		w := f.do(t, "POST", "/api/v1/operations", c.body)
		if w.Code != c.status || decode[apiError](t, w).Error.Code != c.code {
			t.Errorf("%s: %d %s, want %d %s", c.body, w.Code, w.Body, c.status, c.code)
		}
	}
}
