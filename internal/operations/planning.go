package operations

import (
	"strings"

	"filecanvas/internal/files"
)

// plan measures every item and checks the destinations have room before
// anything is copied. It reports whether the job should go on.
func (m *Manager) plan(j *job) bool {
	j.plans = make([]files.CopyPlan, len(j.snap.Items))
	need := map[string]uint64{}
	var total int64
	for i, item := range j.snap.Items {
		plan, err := m.storage.PlanCopy(j.ctx, item.From.SourceID, item.From.Path)
		if err == nil && plan.Kind == files.DirectoryKind && item.From.SourceID == item.To.SourceID &&
			(item.To.Path == plan.Path || strings.HasPrefix(item.To.Path+"/", plan.Path+"/")) {
			err = files.ErrIntoItself
		}
		if j.ctx.Err() != nil {
			m.mu.Lock()
			m.finish(j, Cancelled)
			m.mu.Unlock()
			return false
		}
		m.update(j, func(s *Snapshot) {
			if err != nil {
				s.Items[i].Status, s.Items[i].Err = ItemFailed, err
				return
			}
			s.Items[i].Kind, s.Items[i].Bytes = plan.Kind, plan.Bytes
		})
		if err != nil {
			continue
		}
		j.plans[i] = plan
		if !m.renames(j, i) {
			need[item.To.SourceID] += uint64(plan.Bytes)
			total += plan.Bytes
		}
	}
	for sourceID, bytes := range need {
		if free, err := m.storage.Free(j.ctx, sourceID); err == nil && free < bytes {
			m.mu.Lock()
			j.snap.Space = &Space{SourceID: sourceID, Need: bytes, Avail: free}
			j.snap.Err = files.ErrNoSpace
			m.finish(j, Failed)
			m.mu.Unlock()
			j.cancel()
			return false
		}
	}
	m.update(j, func(s *Snapshot) { s.BytesTotal = total })
	return true
}

// renames reports whether an item moves within its own source, which is a
// rename rather than a copy.
func (m *Manager) renames(j *job, i int) bool {
	item := j.snap.Items[i]
	return j.request.Action == Move && item.From.SourceID == item.To.SourceID
}
