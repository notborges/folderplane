package access

import (
	"context"

	"filecanvas/internal/auth"
	"filecanvas/internal/operations"
)

type Jobs struct {
	base *operations.Manager
	auth *auth.Service
}

func NewJobs(base *operations.Manager, accounts *auth.Service) *Jobs {
	return &Jobs{base: base, auth: accounts}
}

func (j *Jobs) Submit(ctx context.Context, request operations.Request) (operations.Snapshot, error) {
	current, err := j.auth.Current(ctx)
	if err != nil {
		return operations.Snapshot{}, err
	}
	for _, item := range request.Items {
		if err := j.auth.Check(ctx, item.From.SourceID, request.Action == operations.Move); err != nil {
			return operations.Snapshot{}, err
		}
		if err := j.auth.Check(ctx, item.To.SourceID, true); err != nil {
			return operations.Snapshot{}, err
		}
	}
	request.Context, request.OwnerID, request.SessionID = auth.Detached(ctx), current.User.ID, current.SessionID
	return j.base.Submit(request)
}

func (j *Jobs) visible(ctx context.Context, snap operations.Snapshot) bool {
	id, ok := auth.FromContext(ctx)
	if !ok || snap.OwnerID != id.User.ID {
		return false
	}
	for _, item := range snap.Items {
		if j.auth.Check(ctx, item.From.SourceID, false) != nil || j.auth.Check(ctx, item.To.SourceID, false) != nil {
			return false
		}
	}
	return true
}

func (j *Jobs) List(ctx context.Context) ([]operations.Snapshot, error) {
	if _, err := j.auth.Current(ctx); err != nil {
		return nil, err
	}
	result := []operations.Snapshot{}
	for _, snap := range j.base.List() {
		if j.visible(ctx, snap) {
			result = append(result, snap)
		}
	}
	return result, nil
}

func (j *Jobs) Get(ctx context.Context, id string) (operations.Snapshot, error) {
	snap, err := j.base.Get(id)
	if err != nil {
		return operations.Snapshot{}, err
	}
	if !j.visible(ctx, snap) {
		return operations.Snapshot{}, operations.ErrNotFound
	}
	return snap, nil
}

func (j *Jobs) Cancel(ctx context.Context, id string) (operations.Snapshot, error) {
	if _, err := j.Get(ctx, id); err != nil {
		return operations.Snapshot{}, err
	}
	return j.base.Cancel(id)
}

func (j *Jobs) Decide(ctx context.Context, id, conflict string, choice operations.Decision, all bool) (operations.Snapshot, error) {
	if _, err := j.Get(ctx, id); err != nil {
		return operations.Snapshot{}, err
	}
	return j.base.Decide(id, conflict, choice, all)
}

func (j *Jobs) Dismiss(ctx context.Context, id string) error {
	if _, err := j.Get(ctx, id); err != nil {
		return err
	}
	return j.base.Dismiss(id)
}
