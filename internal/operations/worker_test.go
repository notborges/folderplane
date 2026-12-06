package operations

import (
	"context"
	"errors"
	"testing"
	"time"

	"filecanvas/internal/files"
)

var errConflictLookup = errors.New("destination unavailable after publication conflict")

type publicationFailureStorage struct {
	Storage
	cancelled bool
	published chan struct{}
	discarded chan struct{}
	started   bool
	repeated  bool
}

func (*publicationFailureStorage) Writable(context.Context, string) error { return nil }

func (*publicationFailureStorage) PlanCopy(context.Context, string, string) (files.CopyPlan, error) {
	return files.CopyPlan{Path: "original.txt", Kind: files.FileKind, Bytes: 1}, nil
}

func (*publicationFailureStorage) Free(context.Context, string) (uint64, error) { return 1, nil }

func (*publicationFailureStorage) StageCopy(context.Context, string, files.CopyPlan, string, func(int64)) (files.Stage, error) {
	return files.Stage{ID: "staged-copy", Kind: files.FileKind}, nil
}

func (s *publicationFailureStorage) PublishStage(ctx context.Context, _ string, _ files.Stage, _, _ string) (files.Entry, error) {
	if s.started {
		s.repeated = true
		return files.Entry{}, files.ErrCancelled
	}
	s.started = true
	close(s.published)
	if s.cancelled {
		<-ctx.Done()
	}
	return files.Entry{}, files.ErrConflict
}

func (s *publicationFailureStorage) Lookup(ctx context.Context, _, _, _ string) (*files.Entry, error) {
	if s.started && !s.cancelled {
		if ctx.Err() != nil {
			return &files.Entry{Kind: files.FileKind, Name: "original.txt"}, nil
		}
		return nil, errConflictLookup
	}
	return nil, nil
}

func (s *publicationFailureStorage) DiscardStage(string, files.Stage) { close(s.discarded) }

func TestPublicationFailureReleasesTheStageAndWorker(t *testing.T) {
	for _, cancelled := range []bool{false, true} {
		name := "lookup failure"
		if cancelled {
			name = "cancelled publication"
		}
		t.Run(name, func(t *testing.T) {
			storage := &publicationFailureStorage{
				cancelled: cancelled,
				published: make(chan struct{}),
				discarded: make(chan struct{}),
			}
			manager := New(storage)
			defer manager.Close()
			snap, err := manager.Submit(Request{Action: Copy, Items: []RequestItem{{
				From: Location{SourceID: "inbox", Path: "original.txt"}, To: Location{SourceID: "library", Path: "."},
			}}})
			if err != nil {
				t.Fatal(err)
			}
			select {
			case <-storage.published:
			case <-time.After(time.Second):
				t.Fatal("worker never reached publication")
			}
			if cancelled {
				if _, err := manager.Cancel(snap.ID); err != nil {
					t.Fatal(err)
				}
			}
			select {
			case <-storage.discarded:
			case <-time.After(time.Second):
				t.Fatal("failed publication left its stage and worker stuck")
			}
			manager.Close()
			done, err := manager.Get(snap.ID)
			if err != nil {
				t.Fatal(err)
			}
			want := ItemFailed
			if cancelled {
				want = ItemCancelled
			}
			result := done.Items[0]
			if result.Status != want || result.Entry != nil {
				t.Fatalf("publication result = %+v", result)
			}
			if !cancelled && !errors.Is(result.Err, errConflictLookup) {
				t.Fatalf("lookup error was lost: %v", result.Err)
			}
			if storage.repeated {
				t.Fatal("worker retried publication after failure or cancellation")
			}
		})
	}
}
