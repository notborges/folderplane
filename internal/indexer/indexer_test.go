package indexer

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"filecanvas/internal/config"
	"filecanvas/internal/files"
	"filecanvas/internal/index"
	"filecanvas/internal/preview"
	"filecanvas/internal/sources"
	"filecanvas/internal/store"
)

type fixture struct {
	root, cache string
	library     *sources.Registry
	previews    *preview.Service
	index       *index.Index
	worker      *Indexer
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	ctx := context.Background()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	f := &fixture{root: t.TempDir(), cache: t.TempDir()}
	f.library = sources.Open([]config.Source{{ID: "files", Name: "Files", Path: f.root, ReadOnly: true}}, logger)
	t.Cleanup(f.library.Close)
	db, err := store.OpenIndex(ctx, filepath.Join(t.TempDir(), "index.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	f.index = index.New(db)
	f.previews, err = preview.New(ctx, f.library, preview.Options{CacheDirectory: f.cache, Index: f.index, Logger: logger})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.previews.Close() })
	f.worker = New(f.library, f.previews, f.index, time.Hour, logger)
	return f
}

// pass is one turn of the worker's loop, without its waits.
func (f *fixture) pass(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	f.worker.walkAll(ctx)
	f.worker.prepareAll(ctx, time.Now().Add(time.Minute))
}

func (f *fixture) write(t *testing.T, name string, data []byte) {
	t.Helper()
	full := filepath.Join(f.root, name)
	if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) status(t *testing.T) index.SourceStatus {
	t.Helper()
	status, err := f.worker.Status(context.Background())
	if err != nil || len(status.Sources) != 1 {
		t.Fatalf("status: %+v %v", status, err)
	}
	return status.Sources[0]
}

// cached lists the files in the thumbnail cache.
func (f *fixture) cached(t *testing.T) []string {
	t.Helper()
	var names []string
	err := filepath.WalkDir(f.cache, func(name string, entry fs.DirEntry, err error) error {
		if err == nil && !entry.IsDir() {
			names = append(names, name)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return names
}

func photo(t *testing.T, shade uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 600, 400))
	for i := range img.Pix {
		img.Pix[i] = shade
	}
	img.Set(0, 0, color.RGBA{255, 0, 0, 255})
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestWorkerPreparesNewFilesAndNoticesChanges(t *testing.T) {
	f := newFixture(t)
	f.write(t, "Trip/beach.png", photo(t, 200))
	f.write(t, "Trip/notes.txt", []byte("sunny"))
	f.write(t, "Trip/.DS_Store", []byte("hidden"))
	f.write(t, "@eaDir/beach.png/SYNOPHOTO_THUMB_M.png", photo(t, 10))

	f.pass(t)
	status := f.status(t)
	if status.Files != 2 || status.Pending != 0 || status.Failed != 0 || status.Pictures != 1 || status.WalkFinishedAt == nil {
		t.Fatalf("after the first pass: %+v", status)
	}
	first := f.cached(t)
	if len(first) != 1 {
		t.Fatalf("cache after the first pass: %v", first)
	}

	// An unchanged file is not prepared again.
	f.pass(t)
	if got := f.cached(t); len(got) != 1 || got[0] != first[0] {
		t.Fatalf("an unchanged file was prepared again: %v", got)
	}

	// A changed photo gets a new picture, and its old one is deleted.
	f.write(t, "Trip/beach.png", photo(t, 90))
	later := time.Now().Add(time.Minute)
	if err := os.Chtimes(filepath.Join(f.root, "Trip/beach.png"), later, later); err != nil {
		t.Fatal(err)
	}
	f.pass(t)
	if got := f.cached(t); len(got) != 1 || got[0] == first[0] {
		t.Fatalf("cache after a change: %v (was %v)", got, first)
	}

	// A removed file leaves the index, with its picture.
	if err := os.RemoveAll(filepath.Join(f.root, "Trip")); err != nil {
		t.Fatal(err)
	}
	f.pass(t)
	if status := f.status(t); status.Files != 0 || status.Pictures != 0 {
		t.Fatalf("after removal: %+v", status)
	}
	if got := f.cached(t); len(got) != 0 {
		t.Fatalf("a removed file's picture stayed: %v", got)
	}
}

func TestPreparationFailuresLeaveNoPendingWork(t *testing.T) {
	f := newFixture(t)
	f.write(t, "broken.png", []byte("not a picture"))
	f.write(t, "good.png", photo(t, 120))
	f.pass(t)
	if status := f.status(t); status.Files != 2 || status.Pending != 0 || status.Failed != 1 {
		t.Fatalf("status: %+v", status)
	}
}

// failingLibrary can't list one folder, as when a share drops mid-walk.
type failingLibrary struct {
	Library
	folder string
}

func (l failingLibrary) ReadDirectory(ctx context.Context, sourceID, path, cursor string, limit int) (files.Directory, error) {
	if path == l.folder {
		return files.Directory{}, files.ErrSourceUnavailable
	}
	return l.Library.ReadDirectory(ctx, sourceID, path, cursor, limit)
}

func TestAnIncompleteWalkRemovesNothing(t *testing.T) {
	f := newFixture(t)
	f.write(t, "Photos/one.png", photo(t, 30))
	f.write(t, "Other/two.png", photo(t, 60))
	f.pass(t)
	if status := f.status(t); status.Files != 2 || status.Pictures != 2 {
		t.Fatalf("status: %+v", status)
	}
	f.worker.library = failingLibrary{Library: f.library, folder: "Photos"}
	f.pass(t)
	status := f.status(t)
	if status.Files != 2 || status.Pictures != 2 || status.WalkError == "" {
		t.Fatalf("an incomplete walk removed files: %+v", status)
	}
	if len(f.cached(t)) != 2 {
		t.Fatal("an incomplete walk deleted pictures")
	}
}
