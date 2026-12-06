package sources_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/config"
	"filecanvas/internal/files"
	"filecanvas/internal/sources"
)

func TestUnavailableSourcesDoNotStopOthers(t *testing.T) {
	ready, unmarked, marked := t.TempDir(), t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(marked, config.MountMarker), nil, 0600); err != nil {
		t.Fatal(err)
	}
	registry := sources.Open([]config.Source{
		{ID: "ready", Name: "Ready", Path: ready, ReadOnly: true},
		{ID: "missing", Name: "Missing", Path: filepath.Join(ready, "not-mounted"), ReadOnly: true},
		{ID: "unmarked", Name: "Unmarked", Path: unmarked, ReadOnly: true, RequireMount: true},
		{ID: "marked", Name: "Marked", Path: marked, ReadOnly: true, RequireMount: true},
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer registry.Close()

	want := map[string]files.SourceStatus{
		"ready": files.SourceOK, "missing": files.SourceUnavailable,
		"unmarked": files.SourceUnavailable, "marked": files.SourceOK,
	}
	list := registry.Sources(context.Background())
	for _, source := range list {
		if source.Status != want[source.ID] {
			t.Errorf("%s: status %s", source.ID, source.Status)
		}

	}
	if _, err := registry.ReadDirectory(context.Background(), "ready", ".", "", 10); err != nil {
		t.Fatalf("available source: %v", err)
	}
	if _, err := registry.ReadDirectory(context.Background(), "unmarked", ".", "", 10); !errors.Is(err, files.ErrSourceUnavailable) {
		t.Fatalf("unavailable source: %v", err)
	}

}

func TestUnavailableSourceComesOnlineWhenMounted(t *testing.T) {
	mount := t.TempDir()
	registry := sources.Open([]config.Source{
		{ID: "share", Name: "Share", Path: mount, ReadOnly: true, RequireMount: true},
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer registry.Close()

	if _, err := registry.ReadDirectory(context.Background(), "share", ".", "", 10); !errors.Is(err, files.ErrSourceUnavailable) {
		t.Fatalf("before mounting: %v", err)
	}
	if err := os.WriteFile(filepath.Join(mount, config.MountMarker), nil, 0600); err != nil {
		t.Fatal(err)
	}
	// Within the retry interval the source stays offline rather than probing the mount again.
	if _, err := registry.ReadDirectory(context.Background(), "share", ".", "", 10); !errors.Is(err, files.ErrSourceUnavailable) {
		t.Fatalf("within the retry interval: %v", err)
	}
	registry.RetryInterval = 0
	if _, err := registry.ReadDirectory(context.Background(), "share", ".", "", 10); err != nil {
		t.Fatalf("after mounting: %v", err)
	}
	if status := registry.Sources(context.Background())[0].Status; status != files.SourceOK {
		t.Fatalf("status after mounting: %s", status)
	}
}
