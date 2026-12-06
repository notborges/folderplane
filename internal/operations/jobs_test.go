package operations_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"filecanvas/internal/config"
	"filecanvas/internal/files"
	"filecanvas/internal/operations"
	"filecanvas/internal/sources"
)

type fixture struct {
	jobs     *operations.Manager
	inbox    string // source "inbox"
	library  string // source "library"
	readOnly string // source "archive", read-only
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	return newFixtureWithStorage(t, func(storage operations.Storage) operations.Storage { return storage })
}

func newFixtureWithStorage(t *testing.T, decorate func(operations.Storage) operations.Storage) fixture {
	t.Helper()
	f := fixture{inbox: t.TempDir(), library: t.TempDir(), readOnly: t.TempDir()}
	registry := sources.Open([]config.Source{
		{ID: "inbox", Name: "Inbox", Path: f.inbox},
		{ID: "library", Name: "Library", Path: f.library},
		{ID: "archive", Name: "Archive", Path: f.readOnly, ReadOnly: true},
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.jobs = operations.New(decorate(registry))
	t.Cleanup(func() {
		f.jobs.Close()
		registry.Close()
	})
	return f
}

func write(t *testing.T, root string, names ...string) {
	t.Helper()
	for _, name := range names {
		full := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("content of "+name), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func read(t *testing.T, root, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(data)
}

func exists(root, name string) bool {
	_, err := os.Lstat(filepath.Join(root, filepath.FromSlash(name)))
	return err == nil
}

// await polls a job until it reaches one of the states.
func await(t *testing.T, jobs *operations.Manager, id string, states ...operations.State) operations.Snapshot {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		snap, err := jobs.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		for _, state := range states {
			if snap.State == state {
				return snap
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("job %s never reached %v", id, states)
	return operations.Snapshot{}
}

func submit(t *testing.T, jobs *operations.Manager, request operations.Request) operations.Snapshot {
	t.Helper()
	snap, err := jobs.Submit(request)
	if err != nil {
		t.Fatal(err)
	}
	return snap
}

func item(fromSource, from, toSource, to string) operations.RequestItem {
	return operations.RequestItem{From: operations.Location{SourceID: fromSource, Path: from}, To: operations.Location{SourceID: toSource, Path: to}}
}

func TestCopyBetweenSources(t *testing.T) {
	f := newFixture(t)
	write(t, f.inbox, "Album/one.txt", "Album/two.txt", "notes.txt")
	write(t, f.library, "Music/.keep")
	if err := os.Mkdir(filepath.Join(f.inbox, "Album", "Empty"), 0o700); err != nil {
		t.Fatal(err)
	}
	snap := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{
		item("inbox", "Album", "library", "Music"),
		item("inbox", "notes.txt", "library", "."),
	}})
	done := await(t, f.jobs, snap.ID, operations.Done)
	for i, result := range done.Items {
		if result.Status != operations.ItemDone || result.Entry == nil {
			t.Fatalf("item %d = %+v", i, result)
		}
	}
	if done.BytesDone != done.BytesTotal || done.BytesTotal == 0 {
		t.Fatalf("bytes %d of %d", done.BytesDone, done.BytesTotal)
	}
	if read(t, f.library, "Music/Album/two.txt") != "content of Album/two.txt" || !exists(f.inbox, "Album/two.txt") {
		t.Fatal("copy incomplete, or the original went missing")
	}
	if info, err := os.Stat(filepath.Join(f.library, "Music", "Album", "Empty")); err != nil || !info.IsDir() {
		t.Fatal("the copy dropped an empty folder")
	}
}

func TestMoveBetweenSourcesTrashesTheOriginal(t *testing.T) {
	f := newFixture(t)
	write(t, f.inbox, "photo.jpg")
	snap := submit(t, f.jobs, operations.Request{Action: operations.Move, Items: []operations.RequestItem{item("inbox", "photo.jpg", "library", ".")}})
	done := await(t, f.jobs, snap.ID, operations.Done)
	result := done.Items[0]
	if result.Status != operations.ItemDone || result.SourceTrash == "" {
		t.Fatalf("result = %+v", result)
	}
	if exists(f.inbox, "photo.jpg") || read(t, f.library, "photo.jpg") != "content of photo.jpg" {
		t.Fatal("the move didn't land")
	}
	if !exists(f.inbox, filepath.Join(".filecanvas-trash", result.SourceTrash, "photo.jpg")) {
		t.Fatal("the original isn't in its source's trash")
	}
}

func TestMoveWithinASourceRenames(t *testing.T) {
	f := newFixture(t)
	write(t, f.library, "a.txt", "Docs/.keep")
	snap := submit(t, f.jobs, operations.Request{Action: operations.Move, Items: []operations.RequestItem{item("library", "a.txt", "library", "Docs")}})
	done := await(t, f.jobs, snap.ID, operations.Done)
	if done.Items[0].Status != operations.ItemDone || done.BytesTotal != 0 || !exists(f.library, "Docs/a.txt") || exists(f.library, "a.txt") {
		t.Fatalf("result = %+v", done.Items[0])
	}
}

func TestConflictWaitsForADecision(t *testing.T) {
	f := newFixture(t)
	write(t, f.inbox, "a.txt", "b.txt")
	write(t, f.library, "a.txt", "b.txt")
	snap := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{
		item("inbox", "a.txt", "library", "."),
		item("inbox", "b.txt", "library", "."),
	}})
	waiting := await(t, f.jobs, snap.ID, operations.Waiting)
	if waiting.Conflict == nil || waiting.Conflict.Item != 0 || !waiting.Conflict.CanReplace || waiting.Conflict.Remaining != 1 {
		t.Fatalf("conflict = %+v", waiting.Conflict)
	}
	if _, err := f.jobs.Decide(snap.ID, "stale", operations.KeepBoth, false); !errors.Is(err, operations.ErrNotWaiting) {
		t.Fatalf("decision for another conflict: %v", err)
	}
	if _, err := f.jobs.Decide(snap.ID, waiting.Conflict.ID, operations.KeepBoth, false); err != nil {
		t.Fatal(err)
	}
	second := await(t, f.jobs, snap.ID, operations.Waiting)
	if second.Conflict == nil || second.Conflict.Item != 1 {
		t.Fatalf("second conflict = %+v", second.Conflict)
	}
	if _, err := f.jobs.Decide(snap.ID, second.Conflict.ID, operations.Replace, false); err != nil {
		t.Fatal(err)
	}
	done := await(t, f.jobs, snap.ID, operations.Done)
	if done.Items[0].Name != "a 2.txt" || read(t, f.library, "a 2.txt") != "content of a.txt" || read(t, f.library, "a.txt") != "content of a.txt" {
		t.Fatalf("keep both = %+v", done.Items[0])
	}
	// Replace trashed what was there, so it can come back.
	if done.Items[1].ReplacedTrash == "" || read(t, f.library, "b.txt") != "content of b.txt" ||
		!exists(f.library, filepath.Join(".filecanvas-trash", done.Items[1].ReplacedTrash, "b.txt")) {
		t.Fatalf("replace = %+v", done.Items[1])
	}
}

func TestCancelWhileWaiting(t *testing.T) {
	f := newFixture(t)
	write(t, f.inbox, "a.txt", "b.txt")
	write(t, f.library, "a.txt")
	snap := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{
		item("inbox", "a.txt", "library", "."),
		item("inbox", "b.txt", "library", "."),
	}})
	await(t, f.jobs, snap.ID, operations.Waiting)
	if _, err := f.jobs.Cancel(snap.ID); err != nil {
		t.Fatal(err)
	}
	done := await(t, f.jobs, snap.ID, operations.Cancelled)
	if done.Items[1].Status != operations.ItemCancelled || exists(f.library, "b.txt") {
		t.Fatalf("after cancel = %+v", done.Items)
	}
	if err := f.jobs.Dismiss(snap.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.jobs.Get(snap.ID); !errors.Is(err, operations.ErrNotFound) {
		t.Fatalf("dismissed job still listed: %v", err)
	}
}

func TestRefusals(t *testing.T) {
	f := newFixture(t)
	write(t, f.inbox, "Folder/a.txt")
	write(t, f.readOnly, "old.txt")
	if _, err := f.jobs.Submit(operations.Request{Action: operations.Copy, Items: []operations.RequestItem{item("inbox", "Folder", "archive", ".")}}); !errors.Is(err, files.ErrReadOnly) {
		t.Fatalf("copy into a read-only source: %v", err)
	}
	if _, err := f.jobs.Submit(operations.Request{Action: operations.Move, Items: []operations.RequestItem{item("archive", "old.txt", "inbox", ".")}}); !errors.Is(err, files.ErrReadOnly) {
		t.Fatalf("move out of a read-only source: %v", err)
	}
	// Copying out of a read-only source is fine.
	ok := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{item("archive", "old.txt", "inbox", ".")}})
	if done := await(t, f.jobs, ok.ID, operations.Done); done.Items[0].Status != operations.ItemDone {
		t.Fatalf("copy from read-only = %+v", done.Items[0])
	}
	into := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{item("inbox", "Folder", "inbox", "Folder")}})
	if done := await(t, f.jobs, into.ID, operations.Done); !errors.Is(done.Items[0].Err, files.ErrIntoItself) {
		t.Fatalf("copy into itself = %+v", done.Items[0])
	}
}

type fullDestination struct {
	operations.Storage
	staged bool
}

func (s *fullDestination) Free(context.Context, string) (uint64, error) { return 0, nil }

func (s *fullDestination) StageCopy(ctx context.Context, from string, plan files.CopyPlan, to string, progress func(int64)) (files.Stage, error) {
	s.staged = true
	return s.Storage.StageCopy(ctx, from, plan, to, progress)
}

func TestNoSpaceRefusesBeforeCopying(t *testing.T) {
	var storage *fullDestination
	f := newFixtureWithStorage(t, func(base operations.Storage) operations.Storage {
		storage = &fullDestination{Storage: base}
		return storage
	})
	write(t, f.inbox, "a.txt")
	snap := submit(t, f.jobs, operations.Request{Action: operations.Copy, Items: []operations.RequestItem{item("inbox", "a.txt", "library", ".")}})
	done := await(t, f.jobs, snap.ID, operations.Failed)
	if !errors.Is(done.Err, files.ErrNoSpace) || done.Space == nil || storage.staged || exists(f.library, "a.txt") {
		t.Fatalf("no-space refusal = %+v, staged = %v", done, storage.staged)
	}
	if read(t, f.inbox, "a.txt") != "content of a.txt" {
		t.Fatal("no-space refusal changed the original")
	}
}
