package operations

import (
	"path"
	"strings"

	"filecanvas/internal/files"
)

// replaceExisting moves whatever has the name to the destination's trash, so
// replacing can be undone.
func (m *Manager) replaceExisting(j *job, i int, name string) error {
	item := j.snap.Items[i]
	trashed, err := m.storage.Trash(j.ctx, item.To.SourceID, path.Join(item.To.Path, name))
	if err != nil {
		return err
	}
	m.update(j, func(s *Snapshot) { s.Items[i].ReplacedTrash = trashed.ID })
	return nil
}

// resolve settles a taken name, by the job's standing policy or by waiting
// for the user. It returns the decision and the name to use.
func (m *Manager) resolve(j *job, i int, existing files.Entry, name string) (Decision, string, error) {
	item := j.snap.Items[i]
	plan := j.plans[i]
	// Replacing the item with itself, or with something inside it, would destroy it.
	self := item.From.SourceID == item.To.SourceID &&
		(path.Join(item.To.Path, name) == plan.Path || strings.HasPrefix(plan.Path+"/", path.Join(item.To.Path, name)+"/"))
	canReplace := !self && existing.Kind == plan.Kind

	choice := j.policy
	if choice == Replace && !canReplace {
		choice = ""
	}
	if choice == "" {
		conflict := &Conflict{ID: randomID(), Item: i, Existing: existing, Kind: plan.Kind, Size: plan.Bytes, CanReplace: canReplace,
			Remaining: len(j.snap.Items) - i - 1}
		if len(plan.Entries) > 0 {
			conflict.ModifiedAt = plan.Entries[0].ModifiedAt
		}
		m.update(j, func(s *Snapshot) { s.State, s.Conflict = Waiting, conflict })
		select {
		case <-j.ctx.Done():
			return Stop, name, files.ErrCancelled
		case d := <-j.decisions:
			choice = d.choice
			if d.applyToAll {
				j.policy = d.choice
			}
		}
	}
	if choice != KeepBoth {
		return choice, name, nil
	}
	taken, err := m.storage.Names(j.ctx, item.To.SourceID, item.To.Path)
	if err != nil {
		return Stop, name, err
	}
	return KeepBoth, files.UniqueName(name, taken, plan.Kind == files.DirectoryKind), nil
}
