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

func stage(t *testing.T, src *local.Browser, item string, dst *local.Browser) (files.CopyPlan, files.Stage) {
	t.Helper()
	plan, err := src.PlanCopy(context.Background(), item)
	if err != nil {
		t.Fatalf("plan %s: %v", item, err)
	}
	staged, err := local.StageCopy(context.Background(), src, plan, dst, func(int64) {})
	if err != nil {
		t.Fatalf("stage %s: %v", item, err)
	}
	return plan, staged
}

func TestStagedCopiesAreHidden(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt")
	browser := openBrowser(t, root)
	stage(t, browser, "a.txt", browser)
	listing, err := browser.ReadDirectory(t.Context(), ".", "", 100)
	if err != nil || len(listing.Entries) != 1 || listing.Entries[0].Name != "a.txt" {
		t.Fatalf("a staged copy appeared in the listing: %+v %v", listing, err)
	}
	if _, err := browser.ReadDirectory(t.Context(), local.StageFolder, "", 100); !errors.Is(err, files.ErrNotFound) {
		t.Fatalf("the internal stage was browsable: %v", err)
	}
}

func TestPublishNeverReplaces(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt", "Inbox/a.txt")
	browser := openBrowser(t, root)
	_, staged := stage(t, browser, "a.txt", browser)
	if _, err := browser.PublishStage(context.Background(), staged, "Inbox", "a.txt"); !errors.Is(err, files.ErrConflict) {
		t.Fatalf("publish over an existing file: %v, want ErrConflict", err)
	}
	if got := readText(t, root, "Inbox/a.txt"); got != "content of Inbox/a.txt" {
		t.Fatal("the existing file was replaced")
	}
	// The stage survives a refusal, so the copy can land under another name.
	entry, err := browser.PublishStage(context.Background(), staged, "Inbox", "a 2.txt")
	if err != nil || readText(t, root, "Inbox/a 2.txt") != "content of a.txt" {
		t.Fatalf("publish under a new name = %+v, %v", entry, err)
	}
	if leftovers, _ := os.ReadDir(filepath.Join(root, local.StageFolder)); len(leftovers) != 0 {
		t.Fatalf("a published stage still holds data: %v", leftovers)
	}
}

func TestPlanRefusesLinksAndReservedNames(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "Folder/real.txt")
	if err := os.Symlink("real.txt", filepath.Join(root, "Folder/link")); err != nil {
		t.Fatal(err)
	}
	browser := openBrowser(t, root)
	var copyErr *files.CopyError
	if _, err := browser.PlanCopy(context.Background(), "Folder"); !errors.As(err, &copyErr) || copyErr.Path != "Folder/link" {
		t.Fatalf("plan with a symlink inside: %v", err)
	}
	if _, err := browser.PlanCopy(context.Background(), "."); !errors.Is(err, files.ErrRootOperation) {
		t.Fatalf("plan of the source root: %v", err)
	}
	_, staged := stage(t, browser, "Folder/real.txt", browser)
	if _, err := browser.PublishStage(context.Background(), staged, ".", local.TrashFolder); err == nil {
		t.Fatal("published under a reserved name")
	}
}

func TestUnchangedNoticesEdits(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "Folder/a.txt")
	browser := openBrowser(t, root)
	plan, err := browser.PlanCopy(context.Background(), "Folder")
	if err != nil {
		t.Fatal(err)
	}
	if same, err := browser.Unchanged(context.Background(), plan); !same || err != nil {
		t.Fatalf("unchanged right away = %v, %v", same, err)
	}
	writeTree(t, root, "Folder/b.txt")
	if same, _ := browser.Unchanged(context.Background(), plan); same {
		t.Fatal("a new file inside went unnoticed")
	}
}

func TestCancelledCopyLeavesNothing(t *testing.T) {
	for _, duringCopy := range []bool{false, true} {
		name := "before start"
		if duringCopy {
			name = "during copy"
		}
		t.Run(name, func(t *testing.T) {
			from, to := t.TempDir(), t.TempDir()
			writeTree(t, from, "a.txt")
			// A sparse fixture crosses a copy chunk without allocating its contents.
			if err := os.Truncate(filepath.Join(from, "a.txt"), 16<<20); err != nil {
				t.Fatal(err)
			}
			src, dst := openBrowser(t, from), openBrowser(t, to)
			plan, err := src.PlanCopy(context.Background(), "a.txt")
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if !duringCopy {
				cancel()
			}
			var copied int64
			_, err = local.StageCopy(ctx, src, plan, dst, func(n int64) {
				copied += n
				cancel()
			})
			if !errors.Is(err, files.ErrCancelled) {
				t.Fatalf("cancelled copy: %v", err)
			}
			if duringCopy && (copied == 0 || copied >= plan.Bytes) {
				t.Fatalf("cancellation did not interrupt a partial copy: %d of %d", copied, plan.Bytes)
			}
			if leftovers, _ := os.ReadDir(filepath.Join(to, local.StageFolder)); len(leftovers) != 0 {
				t.Fatalf("cancelled copy left %v", leftovers)
			}
			info, err := os.Stat(filepath.Join(from, "a.txt"))
			if err != nil || info.Size() != plan.Bytes {
				t.Fatal("cancellation changed the original")
			}
		})
	}
}

func TestCleanStagesRemovesInterruptedCopies(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, "a.txt")
	browser := openBrowser(t, root)
	stage(t, browser, "a.txt", browser)
	if err := browser.CleanStages(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, local.StageFolder)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stage folder still there: %v", err)
	}
	// A stage folder replaced by a symlink is refused, not followed.
	outside := t.TempDir()
	writeTree(t, outside, "keep.txt")
	if err := os.Symlink(outside, filepath.Join(root, local.StageFolder)); err != nil {
		t.Fatal(err)
	}
	if err := browser.CleanStages(); err == nil {
		t.Fatal("cleaned through a symlink")
	}
	if got := readText(t, outside, "keep.txt"); got != "content of keep.txt" {
		t.Fatal("a file outside the source was touched")
	}
}
