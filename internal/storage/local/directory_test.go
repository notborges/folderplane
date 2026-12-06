package local_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"filecanvas/internal/files"
	"filecanvas/internal/storage/local"
)

func openBrowser(t *testing.T, root string) *local.Browser {
	t.Helper()
	browser, err := local.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { browser.Close() })
	return browser
}

func TestCursorSurvivesConcurrentChanges(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a", "b", "c", "d"} {
		if err := os.WriteFile(filepath.Join(root, name), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	browser := openBrowser(t, root)
	first, err := browser.ReadDirectory(context.Background(), ".", "", 2)
	if err != nil || first.NextCursor == nil {
		t.Fatalf("first page: %+v, %v", first, err)
	}
	// Removing an already-listed entry and adding one before the cursor must
	// not shift the next page.
	if err := os.Remove(filepath.Join(root, "a")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "0"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	second, err := browser.ReadDirectory(context.Background(), ".", *first.NextCursor, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(second.Entries) != 2 || second.Entries[0].Name != "c" || second.Entries[1].Name != "d" || second.NextCursor != nil {
		t.Fatalf("second page: %+v", second)
	}
}

func TestRejectsMalformedCursor(t *testing.T) {
	browser := openBrowser(t, t.TempDir())
	for _, cursor := range []string{"!!", "eA", "AA"} {
		if _, err := browser.ReadDirectory(context.Background(), ".", cursor, 10); !errors.Is(err, files.ErrInvalidCursor) {
			t.Fatalf("cursor %q: got %v", cursor, err)
		}
	}
}
