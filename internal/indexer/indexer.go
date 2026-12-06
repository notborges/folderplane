// Package indexer is the background worker. It walks every source on a
// schedule, records new, changed and removed files in the index, deletes the
// pictures of files that changed or went away, and prepares the rest (video
// posters and storyboards, photo thumbnails, details and covers) so they are
// ready before anyone opens the folder.
//
// Network shares don't report changes made by other machines, so the walk
// is the only reliable way to notice them. It reads folder listings only;
// files are opened just to prepare the new or changed ones.
package indexer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"filecanvas/internal/files"
	"filecanvas/internal/index"
)

type Library interface {
	Sources(ctx context.Context) []files.Source
	ReadDirectory(ctx context.Context, sourceID, path, cursor string, limit int) (files.Directory, error)
}

type Previews interface {
	Wants(path string) bool
	PrepareCover(ctx context.Context, sourceID, path string) error
	Prepare(ctx context.Context, sourceID, path string) error
	// LastingFailure names an error that comes from the file itself, or
	// returns "" for one that may pass.
	LastingFailure(err error) string
	PrepareVersion() string
	Forget(cachePaths []string)
	PruneCache(ctx context.Context, known map[string]bool) (int, error)
}

type Indexer struct {
	library  Library
	previews Previews
	index    *index.Index
	interval time.Duration
	logger   *slog.Logger

	mu       sync.Mutex
	activity Activity
}

// Activity is what the worker is doing right now.
type Activity struct {
	Walking   string `json:"walking,omitempty"` // a source id
	Preparing []Item `json:"preparing,omitempty"`
}

type Item struct {
	SourceID string `json:"sourceId"`
	Path     string `json:"path"`
}

const (
	// The first walk waits a little, so startup and the first page load
	// don't compete with it.
	startDelay = 10 * time.Second
	pageSize   = 1000
	batchSize  = 64
)

func New(library Library, previews Previews, idx *index.Index, interval time.Duration, logger *slog.Logger) *Indexer {
	return &Indexer{library: library, previews: previews, index: idx, interval: interval, logger: logger}
}

// Run works until ctx is cancelled: walk every source, then prepare what is
// pending until the next walk is due, then wait for it.
func (w *Indexer) Run(ctx context.Context) {
	w.forgetRemovedSources(ctx)
	if !sleep(ctx, startDelay) {
		return
	}
	for {
		next := time.Now().Add(w.interval)
		w.walkAll(ctx)
		w.pruneCache(ctx)
		w.prepareAll(ctx, next)
		w.setActivity(Activity{})
		if !sleep(ctx, time.Until(next)) {
			return
		}
	}
}

func sleep(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(max(d, 0))
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}

func (w *Indexer) forgetRemovedSources(ctx context.Context) {
	var configured []string
	for _, source := range w.library.Sources(ctx) {
		configured = append(configured, source.ID)
	}
	removed, err := w.index.ForgetSourcesExcept(ctx, configured)
	if err != nil {
		w.logger.Warn("index cleanup failed", "error", err)
		return
	}
	w.previews.Forget(removed)
}

func (w *Indexer) walkAll(ctx context.Context) {
	for _, source := range w.library.Sources(ctx) {
		if source.Status != files.SourceOK || ctx.Err() != nil {
			continue
		}
		w.setActivity(Activity{Walking: source.ID})
		started := time.Now()
		if err := w.walkSource(ctx, source.ID); err != nil {
			w.logger.Warn("index walk incomplete", "source", source.ID, "error", err)
			continue
		}
		w.logger.Info("index walk finished", "source", source.ID, "duration", time.Since(started).Round(time.Millisecond))
	}
}

// walkSource records every file in a source. Only a complete walk removes
// files it didn't find.
func (w *Indexer) walkSource(ctx context.Context, sourceID string) error {
	walk, err := w.index.StartWalk(ctx, sourceID)
	if err != nil {
		return err
	}
	walkErr := w.walkFolders(ctx, sourceID, walk)
	removed, err := w.index.FinishWalk(context.WithoutCancel(ctx), sourceID, walk, walkErr)
	w.previews.Forget(removed)
	return errors.Join(walkErr, err)
}

func (w *Indexer) walkFolders(ctx context.Context, sourceID string, walk int64) error {
	ready := w.previews.PrepareVersion()
	folders := []string{""}
	for len(folders) > 0 {
		folder := folders[len(folders)-1]
		folders = folders[:len(folders)-1]
		cursor := ""
		for {
			listing, err := w.library.ReadDirectory(ctx, sourceID, folder, cursor, pageSize)
			if err != nil {
				if folder != "" && skippable(err) {
					w.logger.Debug("index skipped a folder", "source", sourceID, "error", err)
					break
				}
				return fmt.Errorf("list %q: %w", folder, err)
			}
			var found []index.Found
			for _, entry := range listing.Entries {
				switch {
				case ignored(entry.Name):
				case entry.Kind == files.DirectoryKind:
					folders = append(folders, entry.Path)
				case entry.Kind == files.FileKind:
					f := index.Found{Path: entry.Path, Size: entry.Size, Modified: entry.ModifiedAt}
					if !w.previews.Wants(entry.Path) {
						f.Ready = ready
					}
					found = append(found, f)
				}
			}
			stale, err := w.index.See(ctx, sourceID, walk, found)
			if err != nil {
				return err
			}
			w.previews.Forget(stale)
			if listing.NextCursor == nil {
				break
			}
			cursor = *listing.NextCursor
		}
	}
	return nil
}

// skippable folder errors leave the rest of the walk valid: a folder removed
// during the walk, one the server may not read, or one too large to list.
func skippable(err error) bool {
	return errors.Is(err, files.ErrNotFound) || errors.Is(err, files.ErrAccessDenied) ||
		errors.Is(err, files.ErrTooManyEntries) || errors.Is(err, files.ErrNotDirectory)
}

// ignored names are hidden files and the housekeeping folders NAS systems
// keep beside real content (Synology thumbnails, recycle bins, snapshots).
func ignored(name string) bool {
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch name {
	case "@eaDir", "#recycle", "#snapshot", "$RECYCLE.BIN", "System Volume Information", "lost+found":
		return true
	}
	return false
}

func (w *Indexer) pruneCache(ctx context.Context) {
	known, err := w.index.CachePaths(ctx)
	if err != nil {
		w.logger.Warn("thumbnail cache prune failed", "error", err)
		return
	}
	removed, err := w.previews.PruneCache(ctx, known)
	if err != nil && ctx.Err() == nil {
		w.logger.Warn("thumbnail cache prune failed", "error", err)
	}
	if removed > 0 {
		w.logger.Info("thumbnail cache pruned", "removed", removed)
	}
}

// prepareAll works through each source's pending files until the deadline.
func (w *Indexer) prepareAll(ctx context.Context, deadline time.Time) {
	version := w.previews.PrepareVersion()
	for _, source := range w.library.Sources(ctx) {
		if source.Status != files.SourceOK {
			continue
		}
		if !w.prepareSource(ctx, source.ID, version, deadline) {
			return
		}
	}
}

// preparers is how many files are prepared at once. Preparing a video is
// as much waiting on the share as decoding, so two keep both busy; more
// would only queue for the CPU.
const preparers = 2

// prepareSource returns false when time ran out or work was cancelled. It
// goes through the pending files twice: first giving each tile its picture,
// which is quick, then doing the rest, such as storyboards, which only
// matter on hover and are made on demand meanwhile.
func (w *Indexer) prepareSource(ctx context.Context, sourceID, version string, deadline time.Time) bool {
	covers := w.forEachPending(ctx, sourceID, version, deadline, func(filePath string) bool {
		item := Item{SourceID: sourceID, Path: filePath}
		w.startPreparing(item)
		defer w.stopPreparing(item)
		// Failures are recorded by the full pass, which meets them again.
		return w.previews.PrepareCover(ctx, sourceID, filePath) == nil
	})
	if covers > 0 {
		w.logger.Info("index prepared covers", "source", sourceID, "count", covers)
	}
	prepared := w.forEachPending(ctx, sourceID, version, deadline, func(filePath string) bool {
		return w.prepareFile(ctx, sourceID, filePath, version)
	})
	if prepared > 0 {
		w.logger.Info("index prepared files", "source", sourceID, "count", prepared)
	}
	return ctx.Err() == nil && time.Now().Before(deadline)
}

// forEachPending runs work on each pending file, a few at a time, and
// counts the files it succeeded on.
func (w *Indexer) forEachPending(ctx context.Context, sourceID, version string, deadline time.Time, work func(filePath string) bool) int64 {
	paths := make(chan string)
	var done atomic.Int64
	var group sync.WaitGroup
	for range preparers {
		group.Go(func() {
			for filePath := range paths {
				if work(filePath) {
					done.Add(1)
				}
			}
		})
	}
	w.feed(ctx, sourceID, version, deadline, paths)
	close(paths)
	group.Wait()
	return done.Load()
}

// feed hands out pending files in path order until there are none, time
// runs out or ctx is cancelled, and reports whether it ran out of files.
func (w *Indexer) feed(ctx context.Context, sourceID, version string, deadline time.Time, paths chan<- string) bool {
	after := ""
	for {
		pending, err := w.index.Pending(ctx, sourceID, version, after, batchSize)
		if err != nil {
			if ctx.Err() == nil {
				w.logger.Warn("index read failed", "error", err)
			}
			return false
		}
		if len(pending) == 0 {
			return true
		}
		for _, filePath := range pending {
			if time.Now().After(deadline) {
				return false
			}
			select {
			case paths <- filePath:
				after = filePath
			case <-ctx.Done():
				return false
			}
		}
	}
}

// prepareFile reports whether the file is now done, prepared or failed for
// good; a file that might work later stays pending.
func (w *Indexer) prepareFile(ctx context.Context, sourceID, filePath, version string) bool {
	item := Item{SourceID: sourceID, Path: filePath}
	w.startPreparing(item)
	defer w.stopPreparing(item)
	err := w.previews.Prepare(ctx, sourceID, filePath)
	failure := ""
	if err != nil {
		if ctx.Err() != nil {
			return false
		}
		failure = w.previews.LastingFailure(err)
		if failure == "" {
			w.logger.Debug("index could not prepare a file", "source", sourceID, "file", path.Base(filePath), "error", err)
			return false
		}
	}
	stale, err := w.index.MarkPrepared(ctx, sourceID, filePath, version, failure)
	if err != nil {
		w.logger.Warn("index write failed", "error", err)
		return false
	}
	w.previews.Forget(stale)
	return true
}

// Status is the worker's progress, for the API.
type Status struct {
	Interval string               `json:"interval"`
	Activity Activity             `json:"activity"`
	Sources  []index.SourceStatus `json:"sources"`
}

func (w *Indexer) Status(ctx context.Context) (Status, error) {
	sources, err := w.index.Status(ctx, w.previews.PrepareVersion())
	if err != nil {
		return Status{}, err
	}
	w.mu.Lock()
	activity := Activity{Walking: w.activity.Walking, Preparing: slices.Clone(w.activity.Preparing)}
	w.mu.Unlock()
	return Status{Interval: w.interval.String(), Activity: activity, Sources: sources}, nil
}

func (w *Indexer) setActivity(activity Activity) {
	w.mu.Lock()
	w.activity = activity
	w.mu.Unlock()
}

func (w *Indexer) startPreparing(item Item) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.activity.Walking = ""
	w.activity.Preparing = append(w.activity.Preparing, item)
}

func (w *Indexer) stopPreparing(item Item) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.activity.Preparing = slices.DeleteFunc(slices.Clone(w.activity.Preparing), func(i Item) bool { return i == item })
}
