package operations

import "time"

type sample struct {
	at    time.Time
	bytes int64
}

func rate(samples []sample) float64 {
	if len(samples) < 2 {
		return 0
	}
	first, last := samples[0], samples[len(samples)-1]
	seconds := last.at.Sub(first.at).Seconds()
	if seconds <= 0 || time.Since(last.at) > 5*time.Second {
		return 0
	}
	return float64(last.bytes-first.bytes) / seconds
}

func (m *Manager) finish(j *job, state State) {
	now := time.Now().UTC()
	j.snap.State = state
	j.snap.FinishedAt = &now
	j.snap.Current = -1
	j.snap.Conflict = nil
	for i := range j.snap.Items {
		if item := &j.snap.Items[i]; item.Status == ItemPending || item.Status == ItemCopying {
			item.Status = ItemCancelled
		}
	}
}

// update applies a change to the job's state under the lock.
func (m *Manager) update(j *job, change func(*Snapshot)) {
	m.mu.Lock()
	change(&j.snap)
	m.mu.Unlock()
}

func (m *Manager) progress(j *job, i int, n int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j.snap.Items[i].Done += n
	j.snap.BytesDone += n
	now := time.Now()
	j.samples = append(j.samples, sample{at: now, bytes: j.snap.BytesDone})
	// Keep about five seconds of samples for the rate.
	for len(j.samples) > 2 && now.Sub(j.samples[0].at) > 5*time.Second {
		j.samples = j.samples[1:]
	}
}

// unprogress takes back the bytes counted for an item that failed.
func (m *Manager) unprogress(j *job, i int) {
	m.update(j, func(s *Snapshot) {
		s.BytesDone -= s.Items[i].Done
		s.Items[i].Done = 0
	})
}
