package local_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"filecanvas/internal/files"
	"filecanvas/internal/storage/local"
)

// writeTree makes files (name → content) and folders (names ending in /) under root.
func writeTree(t *testing.T, root string, items ...string) {
	t.Helper()
	for _, item := range items {
		full := filepath.Join(root, filepath.FromSlash(item))
		if item[len(item)-1] == '/' {
			if err := os.MkdirAll(full, 0o700); err != nil {
				t.Fatal(err)
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("content of "+item), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func readText(t *testing.T, root, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	return string(data)
}

func TestPermanentDeletionStopsAtAuthorityBoundaryWithoutFollowingLinks(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	writeTree(t, root, "tree/a.txt", "tree/nested/b.txt")
	writeTree(t, outside, "keep.txt")
	if err := os.Symlink(outside, filepath.Join(root, "tree", "link")); err != nil {
		t.Fatal(err)
	}
	browser := openBrowser(t, root)
	item, err := browser.Trash(context.Background(), "tree")
	if err != nil {
		t.Fatal(err)
	}
	steps := 0
	ctx := files.WithMutationGuard(context.Background(), func(context.Context) (func(), error) {
		steps++
		if steps > 1 {
			return nil, files.ErrAccessDenied
		}
		return func() {}, nil
	})
	if err := browser.DeleteForever(ctx, item.ID); !errors.Is(err, files.ErrAccessDenied) {
		t.Fatalf("delete ignored revocation: %v", err)
	}
	if got := readText(t, outside, "keep.txt"); got != "content of keep.txt" {
		t.Fatal("deletion followed an escaping link")
	}
	remaining, err := browser.ListTrash(context.Background())
	if err != nil || len(remaining) != 1 {
		t.Fatalf("partial recovery item disappeared: %v", err)
	}
	if err := browser.DeleteForever(context.Background(), item.ID); err != nil {
		t.Fatal(err)
	}
	if got := readText(t, outside, "keep.txt"); got != "content of keep.txt" {
		t.Fatal("deletion followed an escaping link")
	}
}

func TestCreateFolder(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "Photos/", "notes.txt")
	browser := openBrowser(t, root)
	ctx := context.Background()

	entry, err := browser.CreateFolder(ctx, "Photos", "2026")
	if err != nil || entry.Path != "Photos/2026" || entry.Kind != files.DirectoryKind {
		t.Fatalf("CreateFolder = %+v, %v", entry, err)
	}
	if _, err := browser.CreateFolder(ctx, "Photos", "2026"); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("existing folder: %v, want conflict", err)
	}
	if _, err := browser.CreateFolder(ctx, "", "notes.txt"); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("existing file: %v, want conflict", err)
	}
	if _, err := browser.CreateFolder(ctx, "Missing", "x"); !errors.Is(err, files.ErrNotFound) {
		t.Fatalf("missing parent: %v", err)
	}
	if _, err := browser.CreateFolder(ctx, "notes.txt", "x"); !errors.Is(err, files.ErrNotDirectory) {
		t.Fatalf("file as parent: %v", err)
	}
	for _, name := range []string{"", ".", "..", "a/b", `a\b`, "a\x00b", " lead", "trail ", "dot.", "CON", "lpt1.txt", "what?", ".filecanvas-trash"} {
		if _, err := browser.CreateFolder(ctx, "", name); !errors.Is(err, files.ErrInvalidName) {
			t.Errorf("name %q: %v, want invalid name", name, err)
		}
	}
	if _, err := browser.CreateFolder(ctx, "../outside", "x"); !errors.Is(err, files.ErrInvalidPath) {
		t.Fatalf("parent traversal: %v", err)
	}
}

func TestMoveNeverReplaces(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt", "b.txt", "Inbox/a.txt", "Inbox/Deep/", "Archive/")
	browser := openBrowser(t, root)
	ctx := context.Background()

	if _, err := browser.Move(ctx, "a.txt", "", "b.txt", nil); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("rename onto a file: %v, want conflict", err)
	}
	if _, err := browser.Move(ctx, "a.txt", "Inbox", "", nil); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("move onto a file: %v, want conflict", err)
	}
	if _, err := browser.Move(ctx, "Archive", "Inbox", "Deep", nil); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("move onto an empty folder: %v, want conflict", err)
	}
	if readText(t, root, "b.txt") != "content of b.txt" || readText(t, root, "Inbox/a.txt") != "content of Inbox/a.txt" {
		t.Fatal("a refused move changed an existing file")
	}

	entry, err := browser.Move(ctx, "a.txt", "", "renamed.txt", nil)
	if err != nil || entry.Path != "renamed.txt" || readText(t, root, "renamed.txt") != "content of a.txt" {
		t.Fatalf("rename = %+v, %v", entry, err)
	}
	entry, err = browser.Move(ctx, "renamed.txt", "Archive", "", nil)
	if err != nil || entry.Path != "Archive/renamed.txt" {
		t.Fatalf("move = %+v, %v", entry, err)
	}
	if _, err := os.Stat(filepath.Join(root, "renamed.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the moved file is still in its old place")
	}
}

func TestMoveRefusals(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	writeTree(t, root, "Inbox/Deep/", "file.txt", ".filecanvas-source")
	if err := os.Symlink(outside, filepath.Join(root, "Out")); err != nil {
		t.Fatal(err)
	}
	browser := openBrowser(t, root)
	ctx := context.Background()

	cases := []struct {
		from, to, name string
		want           error
	}{
		{"Inbox", "Inbox/Deep", "", files.ErrIntoItself},
		{"Inbox", "Inbox", "", files.ErrIntoItself},
		{".", "Inbox", "x", files.ErrRootOperation},
		{"", "Inbox", "x", files.ErrRootOperation},
		{"../x", "Inbox", "", files.ErrInvalidPath},
		{"file.txt", "../", "", files.ErrInvalidPath},
		{"file.txt", "Missing", "", files.ErrNoParentFolder},
		{"file.txt", "Out", "", files.ErrAccessDenied},
		{"missing.txt", "Inbox", "", files.ErrNotFound},
		{"file.txt", "", "bad/name", files.ErrInvalidName},
		{"file.txt", ".filecanvas-trash", "", files.ErrNotFound},
		{".filecanvas-source", "Inbox", "", files.ErrRootOperation},
	}
	for _, c := range cases {
		if _, err := browser.Move(ctx, c.from, c.to, c.name, nil); !errors.Is(err, c.want) {
			t.Errorf("Move(%q → %q/%q) = %v, want %v", c.from, c.to, c.name, err, c.want)
		}
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatal("a move reached outside the source")
	}
}

func TestMoveSymlinkMovesTheLink(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	writeTree(t, outside, "secret.txt")
	writeTree(t, root, "Archive/")
	if err := os.Symlink(filepath.Join(outside, "secret.txt"), filepath.Join(root, "link.txt")); err != nil {
		t.Fatal(err)
	}
	entry, err := openBrowser(t, root).Move(context.Background(), "link.txt", "Archive", "", nil)
	if err != nil || entry.Kind != files.SymlinkKind {
		t.Fatalf("Move = %+v, %v", entry, err)
	}
	if readText(t, outside, "secret.txt") != "content of secret.txt" {
		t.Fatal("the link's target was touched")
	}
}

func TestMoveWithExpect(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt", "Folder/")
	browser := openBrowser(t, root)
	ctx := context.Background()
	info, err := os.Lstat(filepath.Join(root, "a.txt"))
	if err != nil {
		t.Fatal(err)
	}
	size, modified := info.Size(), info.ModTime()
	other := size + 1
	if _, err := browser.Move(ctx, "a.txt", "", "b.txt", &files.Expect{Kind: files.FileKind, Size: &other, ModifiedAt: &modified}); !errors.Is(err, files.ErrChanged) {
		t.Fatalf("changed size: %v, want changed", err)
	}
	if _, err := browser.Move(ctx, "a.txt", "", "b.txt", &files.Expect{Kind: files.DirectoryKind}); !errors.Is(err, files.ErrChanged) {
		t.Fatalf("changed kind: %v, want changed", err)
	}
	if _, err := browser.Move(ctx, "a.txt", "", "b.txt", &files.Expect{Kind: files.FileKind, Size: &size, ModifiedAt: &modified}); err != nil {
		t.Fatalf("unchanged item: %v", err)
	}
	// A folder's own time follows its contents, so only its kind is compared.
	stale := time.Unix(0, 0)
	if _, err := browser.Move(ctx, "Folder", "", "Renamed", &files.Expect{Kind: files.DirectoryKind, ModifiedAt: &stale}); err != nil {
		t.Fatalf("folder: %v", err)
	}
}

func TestTrashAndRestore(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "Inbox/report.pdf", "Inbox/Album/one.jpg")
	browser := openBrowser(t, root)
	ctx := context.Background()

	item, err := browser.Trash(ctx, "Inbox/report.pdf")
	if err != nil || item.Path != "Inbox/report.pdf" || item.Name != "report.pdf" || item.Kind != files.FileKind {
		t.Fatalf("Trash = %+v, %v", item, err)
	}
	folder, err := browser.Trash(ctx, "Inbox/Album")
	if err != nil || folder.Kind != files.DirectoryKind {
		t.Fatalf("Trash folder = %+v, %v", folder, err)
	}
	listing, err := browser.ReadDirectory(ctx, "", "", 100)
	if err != nil || len(listing.Entries) != 1 || listing.Entries[0].Name != "Inbox" {
		t.Fatalf("root listing shows the trash: %+v, %v", listing.Entries, err)
	}
	if _, err := browser.ReadDirectory(ctx, local.TrashFolder, "", 100); !errors.Is(err, files.ErrNotFound) {
		t.Fatalf("trash is browsable: %v", err)
	}
	if _, err := browser.Move(ctx, local.TrashFolder, "Inbox", "", nil); !errors.Is(err, files.ErrNotFound) {
		t.Fatalf("trash is movable: %v", err)
	}
	items, err := browser.ListTrash(ctx)
	if err != nil || len(items) != 2 {
		t.Fatalf("ListTrash = %+v, %v", items, err)
	}

	// Something new has taken the old place: restoring never replaces it.
	writeTree(t, root, "Inbox/report.pdf")
	if _, err := browser.Restore(ctx, item.ID, ""); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("restore over an item: %v, want conflict", err)
	}
	entry, err := browser.Restore(ctx, item.ID, "report (restored).pdf")
	if err != nil || entry.Path != "Inbox/report (restored).pdf" || readText(t, root, entry.Path) != "content of Inbox/report.pdf" {
		t.Fatalf("restore with a name = %+v, %v", entry, err)
	}

	// The folder it came from has gone: restoring makes it again.
	if err := os.RemoveAll(filepath.Join(root, "Inbox")); err != nil {
		t.Fatal(err)
	}
	entry, err = browser.Restore(ctx, folder.ID, "")
	if err != nil || entry.Path != "Inbox/Album" || readText(t, root, "Inbox/Album/one.jpg") != "content of Inbox/Album/one.jpg" {
		t.Fatalf("restore into a missing folder = %+v, %v", entry, err)
	}
	if items, _ := browser.ListTrash(ctx); len(items) != 0 {
		t.Fatalf("restored items still listed: %+v", items)
	}
	if _, err := browser.Restore(ctx, item.ID, ""); !errors.Is(err, files.ErrTrashNotFound) {
		t.Fatalf("restoring twice: %v", err)
	}
}

func TestDeleteForever(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "Album/one.jpg", "Album/two.jpg")
	browser := openBrowser(t, root)
	ctx := context.Background()
	item, err := browser.Trash(ctx, "Album")
	if err != nil {
		t.Fatal(err)
	}
	if err := browser.DeleteForever(ctx, item.ID); err != nil {
		t.Fatal(err)
	}
	if items, _ := browser.ListTrash(ctx); len(items) != 0 {
		t.Fatalf("deleted item still listed: %+v", items)
	}
	left, _ := os.ReadDir(filepath.Join(root, local.TrashFolder))
	if len(left) != 0 {
		t.Fatalf("trash still holds %v", left)
	}
	for _, id := range []string{"../Album", "x", item.ID} {
		if err := browser.DeleteForever(ctx, id); !errors.Is(err, files.ErrTrashNotFound) {
			t.Errorf("DeleteForever(%q) = %v", id, err)
		}
	}
}

// The trash lives in the source, so anyone with the share can edit it. A
// record pointing elsewhere must not move anything out of place.
func TestTrashRecordIsNotTrusted(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt")
	browser := openBrowser(t, root)
	ctx := context.Background()
	item, err := browser.Trash(ctx, "a.txt")
	if err != nil {
		t.Fatal(err)
	}
	record := filepath.Join(root, local.TrashFolder, item.ID+".json")
	for _, path := range []string{"../escaped.txt", "/etc/escaped", ".filecanvas-trash/x", "."} {
		if err := os.WriteFile(record, []byte(`{"path":"`+path+`","kind":"file"}`), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := browser.Restore(ctx, item.ID, ""); !errors.Is(err, files.ErrTrashNotFound) {
			t.Errorf("record path %q: %v, want refused", path, err)
		}
	}
}

func TestTrashFolderSymlinkIsRefused(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	writeTree(t, root, "a.txt")
	if err := os.Symlink(outside, filepath.Join(root, local.TrashFolder)); err != nil {
		t.Fatal(err)
	}
	if _, err := openBrowser(t, root).Trash(context.Background(), "a.txt"); err == nil {
		t.Fatal("trashed through a symlinked trash folder")
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatal("trashing wrote outside the source")
	}
}
