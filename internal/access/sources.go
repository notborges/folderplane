// Package access applies account authority to the source and preview services used by requests and jobs.
package access

import (
	"context"
	"io"

	"filecanvas/internal/auth"
	"filecanvas/internal/files"
	"filecanvas/internal/sources"
)

type Sources struct {
	base *sources.Registry
	auth *auth.Service
}

func NewSources(base *sources.Registry, accounts *auth.Service) *Sources {
	return &Sources{base: base, auth: accounts}
}

func (s *Sources) Sources(ctx context.Context) []files.Source {
	current, err := s.auth.Current(ctx)
	if err != nil {
		return []files.Source{}
	}
	grants, err := s.auth.Grants(ctx, current.User.ID)
	if err != nil {
		return []files.Source{}
	}
	visible := []files.Source{}
	for _, source := range s.base.Sources(ctx) {
		if permission, ok := grants[source.ID]; ok {
			source.ReadOnly = source.ReadOnly || permission != "write"
			visible = append(visible, source)
		}
	}
	return visible
}

func (s *Sources) ReadDirectory(ctx context.Context, source, path, cursor string, limit int) (files.Directory, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return files.Directory{}, err
	}
	value, err := s.base.ReadDirectory(ctx, source, path, cursor, limit)
	if err == nil {
		err = s.auth.Check(ctx, source, false)
	}
	return value, err
}

type content struct {
	io.ReadSeekCloser
	ctx  context.Context
	stop func() bool
}

func (c *content) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.ReadSeekCloser.Read(p)
}
func (c *content) Seek(offset int64, whence int) (int64, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.ReadSeekCloser.Seek(offset, whence)
}
func (c *content) Close() error { c.stop(); return c.ReadSeekCloser.Close() }

func (s *Sources) OpenFile(ctx context.Context, source, path string) (files.File, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return files.File{}, err
	}
	file, err := s.base.OpenFile(ctx, source, path)
	if err != nil {
		return files.File{}, err
	}
	if err = s.auth.Check(ctx, source, false); err != nil {
		file.Content.Close()
		return files.File{}, err
	}
	base := file.Content
	file.Content = &content{ReadSeekCloser: base, ctx: ctx, stop: context.AfterFunc(ctx, func() { base.Close() })}
	return file, nil
}

func (s *Sources) Writable(ctx context.Context, source string) error {
	if err := s.auth.Check(ctx, source, true); err != nil {
		return err
	}
	return s.base.Writable(ctx, source)
}

func (s *Sources) CreateFolder(ctx context.Context, source, dir, name string) (files.Entry, error) {
	release, err := s.auth.Guard(ctx, source, true)
	if err != nil {
		return files.Entry{}, err
	}
	defer release()
	return s.base.CreateFolder(ctx, source, dir, name)
}

func (s *Sources) Move(ctx context.Context, source, from, dir, name string, expect *files.Expect) (files.Entry, error) {
	release, err := s.auth.Guard(ctx, source, true)
	if err != nil {
		return files.Entry{}, err
	}
	defer release()
	return s.base.Move(ctx, source, from, dir, name, expect)
}

func (s *Sources) Trash(ctx context.Context, source, path string) (files.TrashItem, error) {
	release, err := s.auth.Guard(ctx, source, true)
	if err != nil {
		return files.TrashItem{}, err
	}
	defer release()
	return s.base.Trash(ctx, source, path)
}

func (s *Sources) ListTrash(ctx context.Context, source string) ([]files.TrashItem, error) {
	if err := s.auth.Check(ctx, source, true); err != nil {
		return nil, err
	}
	return s.base.ListTrash(ctx, source)
}

func (s *Sources) Restore(ctx context.Context, source, id, name string) (files.Entry, error) {
	release, err := s.auth.Guard(ctx, source, true)
	if err != nil {
		return files.Entry{}, err
	}
	defer release()
	return s.base.Restore(ctx, source, id, name)
}

func (s *Sources) DeleteForever(ctx context.Context, source, id string) error {
	if err := s.auth.RequireFresh(ctx); err != nil {
		return err
	}
	if err := s.auth.Check(ctx, source, true); err != nil {
		return err
	}
	guarded := files.WithMutationGuard(ctx, func(step context.Context) (func(), error) { return s.auth.Guard(step, source, true) })
	return s.base.DeleteForever(guarded, source, id)
}

func (s *Sources) PlanCopy(ctx context.Context, source, path string) (files.CopyPlan, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return files.CopyPlan{}, err
	}
	return s.base.PlanCopy(ctx, source, path)
}

func (s *Sources) Unchanged(ctx context.Context, source string, plan files.CopyPlan) (bool, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return false, err
	}
	return s.base.Unchanged(ctx, source, plan)
}

func (s *Sources) StageCopy(ctx context.Context, from string, plan files.CopyPlan, to string, progress func(int64)) (files.Stage, error) {
	if err := s.auth.Check(ctx, from, false); err != nil {
		return files.Stage{}, err
	}
	if err := s.auth.Check(ctx, to, true); err != nil {
		return files.Stage{}, err
	}
	return s.base.StageCopy(ctx, from, plan, to, progress)
}

func (s *Sources) PublishStage(ctx context.Context, source string, stage files.Stage, dir, name string) (files.Entry, error) {
	release, err := s.auth.Guard(ctx, source, true)
	if err != nil {
		return files.Entry{}, err
	}
	defer release()
	return s.base.PublishStage(ctx, source, stage, dir, name)
}

// Only server-created stage handles reach this recovery path; user IDs and paths cannot select one.
func (s *Sources) DiscardStage(source string, stage files.Stage) { s.base.DiscardStage(source, stage) }

func (s *Sources) Lookup(ctx context.Context, source, dir, name string) (*files.Entry, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return nil, err
	}
	return s.base.Lookup(ctx, source, dir, name)
}

func (s *Sources) Names(ctx context.Context, source, dir string) ([]string, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return nil, err
	}
	return s.base.Names(ctx, source, dir)
}

func (s *Sources) Free(ctx context.Context, source string) (uint64, error) {
	if err := s.auth.Check(ctx, source, false); err != nil {
		return 0, err
	}
	return s.base.Free(ctx, source)
}
