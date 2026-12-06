package operations

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"path"
	"slices"
	"sync"
	"time"

	"filecanvas/internal/files"
)

const (
	maxQueued   = 64
	maxRetained = 100
	retainFor   = 24 * time.Hour
)

type Manager struct {
	storage Storage
	queue   chan *job
	ctx     context.Context
	stop    context.CancelFunc
	wg      sync.WaitGroup

	mu    sync.Mutex
	jobs  map[string]*job
	order []string // oldest first
}

type job struct {
	snap      Snapshot
	request   Request
	plans     []files.CopyPlan
	ctx       context.Context
	cancel    context.CancelFunc
	policy    Decision // applies to every later conflict when set
	decisions chan decision
	samples   []sample
}

type decision struct {
	conflictID string
	choice     Decision
	applyToAll bool
}

// New starts a manager with one worker. Sources often share one disk or
// share, so running copies side by side would only slow each one down.
func New(storage Storage) *Manager {
	ctx, stop := context.WithCancel(context.Background())
	m := &Manager{storage: storage, queue: make(chan *job, maxQueued), ctx: ctx, stop: stop, jobs: make(map[string]*job)}
	m.wg.Add(1)
	go m.work()
	return m
}

// Close cancels every job and waits for the worker to clean up.
func (m *Manager) Close() {
	m.stop()
	m.mu.Lock()
	for _, j := range m.jobs {
		j.cancel()
	}
	m.mu.Unlock()
	m.wg.Wait()
}

func (m *Manager) work() {
	defer m.wg.Done()
	for {
		select {
		case <-m.ctx.Done():
			return
		case j := <-m.queue:
			m.run(j)
		}
	}
}

// Submit validates a request and queues it.
func (m *Manager) Submit(request Request) (Snapshot, error) {
	base := request.Context
	if base == nil {
		base = m.ctx
	}
	if request.Action != Copy && request.Action != Move {
		return Snapshot{}, errors.New("unknown action")
	}
	items := make([]Item, len(request.Items))
	for i, r := range request.Items {
		name := r.Name
		if name == "" {
			name = path.Base(r.From.Path)
		} else if err := files.CheckName(name); err != nil {
			return Snapshot{}, err
		}
		if err := m.storage.Writable(base, r.To.SourceID); err != nil {
			return Snapshot{}, err
		}
		if request.Action == Move {
			if err := m.storage.Writable(base, r.From.SourceID); err != nil {
				return Snapshot{}, err
			}
		}
		items[i] = Item{From: r.From, To: r.To, Name: name, Status: ItemPending}
	}
	ctx, cancel := context.WithCancel(base)
	stop := context.AfterFunc(m.ctx, cancel)
	j := &job{
		snap:      Snapshot{ID: "op_" + randomID(), OwnerID: request.OwnerID, SessionID: request.SessionID, Action: request.Action, State: Queued, CreatedAt: time.Now().UTC(), Items: items, Current: -1},
		request:   request,
		ctx:       ctx,
		cancel:    func() { stop(); cancel() },
		decisions: make(chan decision, 1),
	}
	if request.KeepBoth {
		j.policy = KeepBoth
	}
	m.mu.Lock()
	m.prune()
	select {
	case m.queue <- j:
	default:
		m.mu.Unlock()
		cancel()
		return Snapshot{}, ErrQueueFull
	}
	m.jobs[j.snap.ID] = j
	m.order = append(m.order, j.snap.ID)
	snap := m.snapshot(j)
	m.mu.Unlock()
	return snap, nil
}

// List returns every retained job, newest first.
func (m *Manager) List() []Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	result := make([]Snapshot, 0, len(m.order))
	for i := len(m.order) - 1; i >= 0; i-- {
		result = append(result, m.snapshot(m.jobs[m.order[i]]))
	}
	return result
}

func (m *Manager) Get(id string) (Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return Snapshot{}, ErrNotFound
	}
	return m.snapshot(j), nil
}

// Cancel stops a job. Items already finished stay finished.
func (m *Manager) Cancel(id string) (Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return Snapshot{}, ErrNotFound
	}
	j.cancel()
	if j.snap.State == Queued {
		m.finish(j, Cancelled)
	}
	return m.snapshot(j), nil
}

// Decide answers the conflict a job is waiting on.
func (m *Manager) Decide(id, conflictID string, choice Decision, applyToAll bool) (Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return Snapshot{}, ErrNotFound
	}
	c := j.snap.Conflict
	if j.snap.State != Waiting || c == nil || c.ID != conflictID {
		return Snapshot{}, ErrNotWaiting
	}
	if !slices.Contains([]Decision{KeepBoth, Skip, Replace, Stop}, choice) || (choice == Replace && !c.CanReplace) {
		return Snapshot{}, ErrNotWaiting
	}
	select {
	case j.decisions <- decision{conflictID: conflictID, choice: choice, applyToAll: applyToAll}:
	default:
		return Snapshot{}, ErrNotWaiting
	}
	j.snap.Conflict = nil
	j.snap.State = Running
	return m.snapshot(j), nil
}

// Dismiss forgets a finished job.
func (m *Manager) Dismiss(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return ErrNotFound
	}
	if !j.snap.State.Finished() {
		return ErrNotFinished
	}
	m.forget(id)
	return nil
}

func (m *Manager) forget(id string) {
	delete(m.jobs, id)
	m.order = slices.DeleteFunc(m.order, func(other string) bool { return other == id })
}

// prune drops the oldest finished jobs beyond the retention limits. Callers hold mu.
func (m *Manager) prune() {
	cutoff := time.Now().Add(-retainFor)
	for _, id := range slices.Clone(m.order) {
		j := m.jobs[id]
		if j.snap.State.Finished() && (len(m.order) >= maxRetained || j.snap.FinishedAt.Before(cutoff)) {
			m.forget(id)
		}
	}
}

// snapshot copies a job's state for callers outside the worker. Callers hold mu.
func (m *Manager) snapshot(j *job) Snapshot {
	snap := j.snap
	snap.Items = slices.Clone(j.snap.Items)
	if j.snap.Conflict != nil {
		conflict := *j.snap.Conflict
		snap.Conflict = &conflict
	}
	snap.Rate = rate(j.samples)
	return snap
}

func randomID() string {
	buffer := make([]byte, 8)
	_, _ = rand.Read(buffer)
	return hex.EncodeToString(buffer)
}
