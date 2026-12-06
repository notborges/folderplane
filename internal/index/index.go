// Package index records what the worker knows about source files: which
// files exist and whether they are prepared, the details readers found in
// them, and which cached pictures were made from each. It lives in its own
// database, which can be deleted; the worker fills it again.
package index

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type Index struct {
	db  *sql.DB
	now func() time.Time
}

func New(db *sql.DB) *Index { return &Index{db: db, now: time.Now} }

// Details returns what was recorded for the file at this size and time: the
// JSON body, or the failure that says it can't be read.
func (x *Index) Details(ctx context.Context, sourceID, path, kind string, size int64, modified time.Time) (body []byte, failure string, ok bool, err error) {
	var stored, failed sql.NullString
	err = x.db.QueryRowContext(ctx, `SELECT body, error FROM details
		WHERE source_id = ? AND path = ? AND kind = ? AND size = ? AND modified_ns = ?`,
		sourceID, path, kind, size, modified.UnixNano()).Scan(&stored, &failed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", false, nil
	}
	if err != nil {
		return nil, "", false, err
	}
	if stored.Valid {
		body = []byte(stored.String)
	}
	return body, failed.String, true, nil
}

func (x *Index) PutDetails(ctx context.Context, sourceID, path, kind string, size int64, modified time.Time, body []byte, failure string) error {
	var stored, failed any
	if body != nil {
		stored = string(body)
	}
	if failure != "" {
		failed = failure
	}
	_, err := x.db.ExecContext(ctx, `INSERT INTO details (source_id, path, kind, size, modified_ns, body, error)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (source_id, path, kind) DO UPDATE SET
			size = excluded.size, modified_ns = excluded.modified_ns, body = excluded.body, error = excluded.error`,
		sourceID, path, kind, size, modified.UnixNano(), stored, failed)
	return err
}

// RecordPicture notes that a cached picture was made from a source file by
// the given preparation version.
func (x *Index) RecordPicture(ctx context.Context, cachePath, version, sourceID, path string, bytes int) error {
	_, err := x.db.ExecContext(ctx, `INSERT INTO pictures (cache_path, version, source_id, path, bytes) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (cache_path) DO UPDATE SET version = excluded.version, bytes = excluded.bytes`,
		cachePath, version, sourceID, path, bytes)
	return err
}

// CachePaths returns every recorded picture.
func (x *Index) CachePaths(ctx context.Context) (map[string]bool, error) {
	rows, err := x.db.QueryContext(ctx, `SELECT cache_path FROM pictures`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	paths := map[string]bool{}
	for rows.Next() {
		var path string
		if err := rows.Scan(&path); err != nil {
			return nil, err
		}
		paths[path] = true
	}
	return paths, rows.Err()
}

// StartWalk begins a new walk of a source and returns its number.
func (x *Index) StartWalk(ctx context.Context, sourceID string) (int64, error) {
	var walk int64
	err := x.db.QueryRowContext(ctx, `INSERT INTO walks (source_id, walk, started_at) VALUES (?, 1, ?)
		ON CONFLICT (source_id) DO UPDATE SET walk = walk + 1, started_at = excluded.started_at, finished_at = NULL, error = NULL
		RETURNING walk`, sourceID, x.timestamp()).Scan(&walk)
	return walk, err
}

// Found is a file a walk came across. Ready is the preparation version to
// record for a file that needs no preparing, or empty when it does.
type Found struct {
	Path     string
	Size     int64
	Modified time.Time
	Ready    string
}

// See records files a walk found in one folder. A new or changed file is
// marked to be prepared again, and its details and pictures are dropped:
// the returned cache paths are pictures to delete.
func (x *Index) See(ctx context.Context, sourceID string, walk int64, found []Found) (stale []string, err error) {
	tx, err := x.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, f := range found {
		var size, modified int64
		err := tx.QueryRowContext(ctx, `SELECT size, modified_ns FROM files WHERE source_id = ? AND path = ?`,
			sourceID, f.Path).Scan(&size, &modified)
		switch {
		case err == nil && size == f.Size && modified == f.Modified.UnixNano():
			_, err = tx.ExecContext(ctx, `UPDATE files SET walk = ? WHERE source_id = ? AND path = ?`, walk, sourceID, f.Path)
			if err != nil {
				return nil, err
			}
			continue
		case err == nil:
			pictures, err := forgetDerived(ctx, tx, sourceID, f.Path)
			if err != nil {
				return nil, err
			}
			stale = append(stale, pictures...)
		case !errors.Is(err, sql.ErrNoRows):
			return nil, err
		}
		var ready any
		if f.Ready != "" {
			ready = f.Ready
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO files (source_id, path, size, modified_ns, walk, prepared, failure)
			VALUES (?, ?, ?, ?, ?, ?, NULL)
			ON CONFLICT (source_id, path) DO UPDATE SET size = excluded.size, modified_ns = excluded.modified_ns,
				walk = excluded.walk, prepared = excluded.prepared, failure = NULL`,
			sourceID, f.Path, f.Size, f.Modified.UnixNano(), walk, ready); err != nil {
			return nil, err
		}
	}
	return stale, tx.Commit()
}

// forgetDerived drops the details and pictures recorded for a file,
// returning the pictures' cache paths.
func forgetDerived(ctx context.Context, tx *sql.Tx, sourceID, path string) ([]string, error) {
	pictures, err := column(tx.QueryContext(ctx, `DELETE FROM pictures WHERE source_id = ? AND path = ? RETURNING cache_path`, sourceID, path))
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM details WHERE source_id = ? AND path = ?`, sourceID, path); err != nil {
		return nil, err
	}
	return pictures, nil
}

// FinishWalk records the end of a walk. A complete walk removes the files it
// didn't find, and pictures of files it never listed, returning the cache
// paths to delete. A walk that failed part way removes nothing, since the
// files it missed may still be there.
func (x *Index) FinishWalk(ctx context.Context, sourceID string, walk int64, walkErr error) ([]string, error) {
	tx, err := x.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var failure any
	if walkErr != nil {
		failure = walkErr.Error()
	}
	if _, err := tx.ExecContext(ctx, `UPDATE walks SET finished_at = ?, error = ? WHERE source_id = ? AND walk = ?`,
		x.timestamp(), failure, sourceID, walk); err != nil {
		return nil, err
	}
	if walkErr != nil {
		return nil, tx.Commit()
	}
	removed, err := column(tx.QueryContext(ctx, `DELETE FROM pictures WHERE source_id = ?1 AND path NOT IN
		(SELECT path FROM files WHERE source_id = ?1 AND walk = ?2) RETURNING cache_path`, sourceID, walk))
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM details WHERE source_id = ?1 AND path NOT IN
		(SELECT path FROM files WHERE source_id = ?1 AND walk = ?2)`, sourceID, walk); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM files WHERE source_id = ? AND walk <> ?`, sourceID, walk); err != nil {
		return nil, err
	}
	return removed, tx.Commit()
}

// ForgetSourcesExcept removes everything about sources no longer configured
// and returns their pictures' cache paths.
func (x *Index) ForgetSourcesExcept(ctx context.Context, keep []string) ([]string, error) {
	tx, err := x.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(keep)), ",")
	args := make([]any, len(keep))
	for i, id := range keep {
		args[i] = id
	}
	condition := "1"
	if len(keep) > 0 {
		condition = "source_id NOT IN (" + placeholders + ")"
	}
	removed, err := column(tx.QueryContext(ctx, `DELETE FROM pictures WHERE `+condition+` RETURNING cache_path`, args...))
	if err != nil {
		return nil, err
	}
	for _, table := range []string{"details", "files", "walks"} {
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+table+` WHERE `+condition, args...); err != nil {
			return nil, err
		}
	}
	return removed, tx.Commit()
}

// Pending returns, in path order after `after`, files not yet prepared for
// version. Paging by path lets a pass move on from a file that couldn't be
// prepared this time without seeing it again.
func (x *Index) Pending(ctx context.Context, sourceID, version, after string, limit int) ([]string, error) {
	return column(x.db.QueryContext(ctx, `SELECT path FROM files
		WHERE source_id = ? AND path > ? AND (prepared IS NULL OR prepared <> ?)
		ORDER BY path LIMIT ?`, sourceID, after, version, limit))
}

// MarkPrepared records that a file is done for version, or that preparing it
// failed for a reason that won't change until the file does. Its pictures
// from older versions are dropped, and their cache paths returned.
func (x *Index) MarkPrepared(ctx context.Context, sourceID, path, version, failure string) ([]string, error) {
	var failed any
	if failure != "" {
		failed = failure
	}
	tx, err := x.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE files SET prepared = ?, failure = ? WHERE source_id = ? AND path = ?`,
		version, failed, sourceID, path); err != nil {
		return nil, err
	}
	stale, err := column(tx.QueryContext(ctx, `DELETE FROM pictures WHERE source_id = ? AND path = ? AND version <> ?
		RETURNING cache_path`, sourceID, path, version))
	if err != nil {
		return nil, err
	}
	return stale, tx.Commit()
}

type SourceStatus struct {
	SourceID string `json:"sourceId"`
	Files    int64  `json:"files"`
	Pending  int64  `json:"pending"`
	Failed   int64  `json:"failed"`
	// Pictures and PictureBytes count what is cached for the source.
	Pictures       int64      `json:"pictures"`
	PictureBytes   int64      `json:"pictureBytes"`
	WalkStartedAt  *time.Time `json:"walkStartedAt"`
	WalkFinishedAt *time.Time `json:"walkFinishedAt"`
	WalkError      string     `json:"walkError,omitempty"`
}

// Status counts each source's files against the current version.
func (x *Index) Status(ctx context.Context, version string) ([]SourceStatus, error) {
	rows, err := x.db.QueryContext(ctx, `
		WITH counts AS (
			SELECT source_id, count(*) AS files,
				sum(prepared IS NULL OR prepared <> ?1) AS pending,
				sum(failure IS NOT NULL AND prepared = ?1) AS failed
			FROM files GROUP BY source_id),
		cached AS (SELECT source_id, count(*) AS pictures, sum(bytes) AS bytes FROM pictures GROUP BY source_id)
		SELECT w.source_id, coalesce(c.files, 0), coalesce(c.pending, 0), coalesce(c.failed, 0),
			coalesce(p.pictures, 0), coalesce(p.bytes, 0), w.started_at, w.finished_at, w.error
		FROM walks w LEFT JOIN counts c USING (source_id) LEFT JOIN cached p USING (source_id)
		ORDER BY w.source_id`, version)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var statuses []SourceStatus
	for rows.Next() {
		var s SourceStatus
		var started string
		var finished, walkErr sql.NullString
		if err := rows.Scan(&s.SourceID, &s.Files, &s.Pending, &s.Failed, &s.Pictures, &s.PictureBytes, &started, &finished, &walkErr); err != nil {
			return nil, err
		}
		s.WalkStartedAt = parseTime(started)
		s.WalkFinishedAt = parseTime(finished.String)
		s.WalkError = walkErr.String
		statuses = append(statuses, s)
	}
	return statuses, rows.Err()
}

func (x *Index) timestamp() string { return x.now().UTC().Format(time.RFC3339Nano) }

func parseTime(value string) *time.Time {
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return nil
	}
	return &t
}

// column reads a single text column from every row.
func column(rows *sql.Rows, err error) ([]string, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var values []string
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, rows.Err()
}
