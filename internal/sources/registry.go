// Package sources owns the configured sources: one rooted local browser per
// source. A source that cannot be opened is reported as unavailable while the
// other sources keep working, and is tried again when next asked for, so a
// share mounted after startup comes online without a restart.
package sources

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"filecanvas/internal/config"
	"filecanvas/internal/files"
	"filecanvas/internal/storage/local"
)

// DefaultRetryInterval spaces out attempts to open an unavailable source, so
// a dead network mount cannot stall every request.
const DefaultRetryInterval = 10 * time.Second

type Registry struct {
	// RetryInterval is the least time between attempts to open an
	// unavailable source.
	RetryInterval time.Duration

	logger  *slog.Logger
	sources []*source
	byID    map[string]*source
}

type source struct {
	config config.Source

	mu          sync.Mutex
	browser     *local.Browser // nil while unavailable
	lastAttempt time.Time
}

// Open never fails as a whole: a missing path, an unmounted share or a missing
// mount marker marks only that source unavailable. Reasons are logged with
// the source id, not returned to clients.
func Open(configured []config.Source, logger *slog.Logger) *Registry {
	r := &Registry{RetryInterval: DefaultRetryInterval, logger: logger, byID: make(map[string]*source)}
	for _, c := range configured {
		s := &source{config: c}
		if !c.Disabled {
			s.browser = r.open(c)
			s.lastAttempt = time.Now()
		}
		r.sources = append(r.sources, s)
		r.byID[c.ID] = s
	}
	return r
}

func (r *Registry) open(c config.Source) *local.Browser {
	browser, err := local.Open(c.Path)
	switch {
	case err != nil:
		r.logger.Warn("source unavailable", "source", c.ID, "reason", "cannot open path")
		return nil
	case c.RequireMount && !browser.HasMarker(config.MountMarker):
		browser.Close()
		r.logger.Warn("source unavailable", "source", c.ID, "reason", "mount marker "+config.MountMarker+" missing")
		return nil
	}
	return browser
}

// current returns the source's browser, first trying to open it again if it
// is unavailable and the retry interval has passed.
func (r *Registry) current(s *source) *local.Browser {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.browser == nil && !s.config.Disabled && time.Since(s.lastAttempt) >= r.RetryInterval {
		s.lastAttempt = time.Now()
		if s.browser = r.open(s.config); s.browser != nil {
			r.logger.Info("source available", "source", s.config.ID)
		}
	}
	return s.browser
}

func (r *Registry) Close() {
	for _, s := range r.sources {
		s.mu.Lock()
		if s.browser != nil {
			s.browser.Close()
			s.browser = nil
		}
		s.mu.Unlock()
	}
}

// Sources lists every configured source in config order with its status and,
// when the filesystem reports it, free and total space.
func (r *Registry) Sources(ctx context.Context) []files.Source {
	result := make([]files.Source, 0, len(r.sources))
	for _, s := range r.sources {
		item := files.Source{ID: s.config.ID, Name: s.config.Name, ReadOnly: s.config.ReadOnly, Status: files.SourceUnavailable}
		if s.config.Disabled {
			item.Status = files.SourceDisabled
		} else if browser := r.current(s); browser != nil {
			item.Status = files.SourceOK
			if free, total, err := browser.Usage(); err == nil {
				item.FreeBytes, item.TotalBytes = &free, &total
			}
		}
		result = append(result, item)
	}
	return result
}

func (r *Registry) ReadDirectory(ctx context.Context, sourceID, path, cursor string, limit int) (files.Directory, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return files.Directory{}, err
	}
	return browser.ReadDirectory(ctx, path, cursor, limit)
}

func (r *Registry) OpenFile(ctx context.Context, sourceID, path string) (files.File, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return files.File{}, err
	}
	return browser.OpenFile(ctx, path)
}

func (r *Registry) browser(id string) (*local.Browser, error) {
	s, ok := r.byID[id]
	if !ok {
		return nil, files.ErrSourceNotFound
	}
	if s.config.Disabled {
		return nil, files.ErrSourceDisabled
	}
	browser := r.current(s)
	if browser == nil {
		return nil, files.ErrSourceUnavailable
	}
	return browser, nil
}

// writable returns the source's browser for a change, refusing a source the
// configuration keeps read-only.
func (r *Registry) writable(id string) (*local.Browser, error) {
	if s, ok := r.byID[id]; ok && s.config.ReadOnly && !s.config.Disabled {
		return nil, files.ErrReadOnly
	}
	return r.browser(id)
}

func (r *Registry) CreateFolder(ctx context.Context, sourceID, dir, name string) (files.Entry, error) {
	browser, err := r.writable(sourceID)
	if err != nil {
		return files.Entry{}, err
	}
	return browser.CreateFolder(ctx, dir, name)
}

func (r *Registry) Move(ctx context.Context, sourceID, from, toDir, name string, expect *files.Expect) (files.Entry, error) {
	browser, err := r.writable(sourceID)
	if err != nil {
		return files.Entry{}, err
	}
	return browser.Move(ctx, from, toDir, name, expect)
}

func (r *Registry) Trash(ctx context.Context, sourceID, path string) (files.TrashItem, error) {
	browser, err := r.writable(sourceID)
	if err != nil {
		return files.TrashItem{}, err
	}
	return browser.Trash(ctx, path)
}

func (r *Registry) ListTrash(ctx context.Context, sourceID string) ([]files.TrashItem, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return nil, err
	}
	return browser.ListTrash(ctx)
}

func (r *Registry) Restore(ctx context.Context, sourceID, id, name string) (files.Entry, error) {
	browser, err := r.writable(sourceID)
	if err != nil {
		return files.Entry{}, err
	}
	return browser.Restore(ctx, id, name)
}

func (r *Registry) DeleteForever(ctx context.Context, sourceID, id string) error {
	browser, err := r.writable(sourceID)
	if err != nil {
		return err
	}
	return browser.DeleteForever(ctx, id)
}

// Writable reports whether changes to the source are allowed and possible now.
func (r *Registry) Writable(ctx context.Context, sourceID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	_, err := r.writable(sourceID)
	return err
}

// PlanCopy measures an item for copying. Read-only sources can be copied from.
func (r *Registry) PlanCopy(ctx context.Context, sourceID, path string) (files.CopyPlan, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return files.CopyPlan{}, err
	}
	return browser.PlanCopy(ctx, path)
}

// Unchanged reports whether a planned item still matches its plan.
func (r *Registry) Unchanged(ctx context.Context, sourceID string, plan files.CopyPlan) (bool, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return false, err
	}
	return browser.Unchanged(ctx, plan)
}

// StageCopy copies a planned item from one source into a hidden stage on another, or the same one.
func (r *Registry) StageCopy(ctx context.Context, fromSource string, plan files.CopyPlan, toSource string, progress func(int64)) (files.Stage, error) {
	src, err := r.browser(fromSource)
	if err != nil {
		return files.Stage{}, err
	}
	dst, err := r.writable(toSource)
	if err != nil {
		return files.Stage{}, err
	}
	return local.StageCopy(ctx, src, plan, dst, progress)
}

func (r *Registry) PublishStage(ctx context.Context, sourceID string, stage files.Stage, dir, name string) (files.Entry, error) {
	browser, err := r.writable(sourceID)
	if err != nil {
		return files.Entry{}, err
	}
	return browser.PublishStage(ctx, stage, dir, name)
}

func (r *Registry) DiscardStage(sourceID string, stage files.Stage) {
	if browser, err := r.browser(sourceID); err == nil {
		browser.DiscardStage(stage)
	}
}

// CleanStages removes copies interrupted by a restart from every writable source.
func (r *Registry) CleanStages() {
	for _, s := range r.sources {
		if s.config.ReadOnly || s.config.Disabled {
			continue
		}
		if browser := r.current(s); browser != nil {
			if err := browser.CleanStages(); err != nil {
				r.logger.Warn("could not clean interrupted copies", "source", s.config.ID)
			}
		}
	}
}

func (r *Registry) Lookup(ctx context.Context, sourceID, dir, name string) (*files.Entry, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return nil, err
	}
	return browser.Lookup(ctx, dir, name)
}

func (r *Registry) Names(ctx context.Context, sourceID, dir string) ([]string, error) {
	browser, err := r.browser(sourceID)
	if err != nil {
		return nil, err
	}
	return browser.Names(ctx, dir)
}

// Free reports the bytes available on the filesystem holding the source.
func (r *Registry) Free(ctx context.Context, sourceID string) (uint64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	browser, err := r.browser(sourceID)
	if err != nil {
		return 0, err
	}
	free, _, err := browser.Usage()
	return free, err
}
