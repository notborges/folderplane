package operations

import (
	"errors"

	"filecanvas/internal/files"
)

func (m *Manager) run(j *job) {
	m.mu.Lock()
	if j.snap.State != Queued {
		m.mu.Unlock()
		return
	}
	j.snap.State = Running
	m.mu.Unlock()

	if !m.plan(j) {
		return
	}
	for i := range j.snap.Items {
		if j.ctx.Err() != nil {
			break
		}
		m.mu.Lock()
		skip := j.snap.Items[i].Status != ItemPending
		if !skip {
			j.snap.Current = i
			j.snap.Items[i].Status = ItemCopying
		}
		m.mu.Unlock()
		if skip {
			continue
		}
		status, err := m.runItem(j, i)
		m.update(j, func(s *Snapshot) {
			s.Items[i].Status = status
			s.Items[i].Err = err
		})
		if status == ItemCancelled {
			break
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if j.ctx.Err() != nil {
		m.finish(j, Cancelled)
	} else {
		m.finish(j, Done)
	}
	j.cancel()
}

func (m *Manager) runItem(j *job, i int) (ItemStatus, error) {
	item := j.snap.Items[i]
	plan := j.plans[i]
	name := item.Name
	replace := false

	// A taken name is settled before copying, so nothing is copied only to be skipped.
	if existing, err := m.storage.Lookup(j.ctx, item.To.SourceID, item.To.Path, name); err != nil {
		return ItemFailed, err
	} else if existing != nil {
		choice, newName, err := m.resolve(j, i, *existing, name)
		if err != nil || choice == Stop {
			return ItemCancelled, nil
		}
		if choice == Skip {
			return ItemSkipped, nil
		}
		name, replace = newName, choice == Replace
	}

	if m.renames(j, i) {
		if replace {
			if err := m.replaceExisting(j, i, name); err != nil {
				return ItemFailed, err
			}
		}
		entry, err := m.storage.Move(j.ctx, item.From.SourceID, item.From.Path, item.To.Path, name, nil)
		if err != nil {
			return ItemFailed, err
		}
		m.update(j, func(s *Snapshot) { s.Items[i].Entry, s.Items[i].Name = &entry, name })
		return ItemDone, nil
	}

	stage, err := m.storage.StageCopy(j.ctx, item.From.SourceID, plan, item.To.SourceID, func(n int64) { m.progress(j, i, n) })
	if errors.Is(err, files.ErrCancelled) || j.ctx.Err() != nil {
		return ItemCancelled, nil
	}
	if err != nil {
		m.unprogress(j, i)
		return ItemFailed, err
	}
	keepOriginal := false
	if j.request.Action == Move {
		same, err := m.storage.Unchanged(j.ctx, item.From.SourceID, plan)
		keepOriginal = err != nil || !same
	}

	for {
		if j.ctx.Err() != nil {
			m.storage.DiscardStage(item.To.SourceID, stage)
			return ItemCancelled, nil
		}
		if replace {
			if err := m.replaceExisting(j, i, name); err != nil {
				m.storage.DiscardStage(item.To.SourceID, stage)
				return ItemFailed, err
			}
		}
		entry, err := m.storage.PublishStage(j.ctx, item.To.SourceID, stage, item.To.Path, name)
		if errors.Is(err, files.ErrConflict) {
			// Something took the name while copying: ask again.
			existing, lookupErr := m.storage.Lookup(j.ctx, item.To.SourceID, item.To.Path, name)
			if lookupErr != nil {
				m.storage.DiscardStage(item.To.SourceID, stage)
				if j.ctx.Err() != nil || errors.Is(lookupErr, files.ErrCancelled) {
					return ItemCancelled, nil
				}
				return ItemFailed, lookupErr
			}
			if existing == nil {
				continue
			}
			choice, newName, resolveErr := m.resolve(j, i, *existing, name)
			if resolveErr != nil || choice == Stop || choice == Skip {
				m.storage.DiscardStage(item.To.SourceID, stage)
				if choice == Skip {
					return ItemSkipped, nil
				}
				return ItemCancelled, nil
			}
			name, replace = newName, choice == Replace
			continue
		}
		if err != nil {
			m.storage.DiscardStage(item.To.SourceID, stage)
			if errors.Is(err, files.ErrCancelled) {
				return ItemCancelled, nil
			}
			return ItemFailed, err
		}
		m.update(j, func(s *Snapshot) { s.Items[i].Entry, s.Items[i].Name = &entry, name })
		break
	}

	if j.request.Action != Move {
		return ItemDone, nil
	}
	if keepOriginal {
		return ItemKept, files.ErrChanged
	}
	trashed, err := m.storage.Trash(j.ctx, item.From.SourceID, item.From.Path)
	if err != nil {
		return ItemKept, err
	}
	m.update(j, func(s *Snapshot) { s.Items[i].SourceTrash = trashed.ID })
	return ItemDone, nil
}
