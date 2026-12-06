package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"time"
)

type SourceBinding struct {
	ID       string
	Root     string
	ReadOnly bool
}

func (s *Service) SyncSources(ctx context.Context, sources []SourceBinding) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	previousBindings, err := tx.QueryContext(ctx, `SELECT id,root_digest,present,generation FROM source_bindings`)
	if err != nil {
		return err
	}
	type binding struct {
		root       []byte
		present    bool
		generation string
	}
	previous := map[string]binding{}
	for previousBindings.Next() {
		var id string
		var value binding
		if err = previousBindings.Scan(&id, &value.root, &value.present, &value.generation); err != nil {
			previousBindings.Close()
			return err
		}
		previous[id] = value
	}
	err = previousBindings.Err()
	previousBindings.Close()
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE source_bindings SET present=0`); err != nil {
		return err
	}
	for _, source := range sources {
		root := digest("source-root", source.Root)
		old, exists := previous[source.ID]
		generation := old.generation
		changed := !exists || !old.present || subtle.ConstantTimeCompare(root, old.root) != 1
		if changed {
			generation = secret()
		}
		if exists && changed {
			if _, err = tx.ExecContext(ctx, `DELETE FROM source_grants WHERE source_id=?`, source.ID); err != nil {
				return err
			}
			if err = audit(ctx, tx, "operator", source.ID, "source_rebound_grants_cleared"); err != nil {
				return err
			}
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO source_bindings(id,root_digest,generation,read_only,present) VALUES(?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET root_digest=excluded.root_digest,generation=excluded.generation,read_only=excluded.read_only,present=1`, source.ID, root, generation, source.ReadOnly); err != nil {
			return err
		}
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM source_grants WHERE source_id IN (SELECT id FROM source_bindings WHERE present=0)`); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) Users(ctx context.Context) ([]User, error) {
	if err := s.RequireAdmin(ctx); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,username,role,status,factor IS NOT NULL FROM users ORDER BY username LIMIT 1000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := []User{}
	for rows.Next() {
		var user User
		if err := rows.Scan(&user.ID, &user.Username, &user.Role, &user.Status, &user.MFA); err != nil {
			return nil, err
		}
		users = append(users, user)
	}
	return users, rows.Err()
}

func (s *Service) Grants(ctx context.Context, user string) (map[string]string, error) {
	current, err := s.Current(ctx)
	if err != nil {
		return nil, err
	}
	if current.User.ID != user && current.User.Role != "admin" {
		return nil, ErrNotFound
	}
	var role string
	if err = s.db.QueryRowContext(ctx, `SELECT role FROM users WHERE id=?`, user).Scan(&role); errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	// Administrators can grant themselves anything, so they hold every source
	// outright; configured read-only restrictions still apply. Grants stored
	// for them take effect again only if they become a user.
	query := `SELECT g.source_id,CASE WHEN b.read_only=1 THEN 'read' ELSE g.permission END FROM source_grants g JOIN source_bindings b ON b.id=g.source_id WHERE g.user_id=? AND b.present=1`
	args := []any{user}
	if role == "admin" {
		query, args = `SELECT id,CASE WHEN read_only=1 THEN 'read' ELSE 'write' END FROM source_bindings WHERE present=1`, nil
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	grants := map[string]string{}
	for rows.Next() {
		var id, permission string
		if err := rows.Scan(&id, &permission); err != nil {
			return nil, err
		}
		grants[id] = permission
	}
	return grants, rows.Err()
}

func (s *Service) SetGrant(ctx context.Context, user, source, permission string) error {
	if permission != "none" && permission != "read" && permission != "write" {
		return ErrConflict
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return err
	}
	var readOnly bool
	if err = tx.QueryRowContext(ctx, `SELECT b.read_only FROM source_bindings b JOIN users u ON u.id=? WHERE b.id=? AND b.present=1`, user, source).Scan(&readOnly); errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	if permission == "write" && readOnly {
		return ErrForbidden
	}
	if permission == "none" {
		_, err = tx.ExecContext(ctx, `DELETE FROM source_grants WHERE user_id=? AND source_id=?`, user, source)
	} else {
		_, err = tx.ExecContext(ctx, `INSERT INTO source_grants(user_id,source_id,permission) VALUES(?,?,?) ON CONFLICT(user_id,source_id) DO UPDATE SET permission=excluded.permission`, user, source, permission)
	}
	if err == nil {
		err = audit(ctx, tx, admin.User.ID, user, "source_grant_"+permission+":"+source)
	}
	if err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(user)
	}
	return err
}

func ensureAdmin(ctx context.Context, tx *sql.Tx) error {
	var count int
	err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users u CROSS JOIN auth_settings a WHERE u.role='admin' AND u.status='active' AND u.password_hash!='' AND u.force_mfa=0 AND (a.mfa_policy='optional' OR u.factor IS NOT NULL)`).Scan(&count)
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrLastAdmin
	}
	return nil
}

func (s *Service) UpdateAccount(ctx context.Context, user, role string, disabled bool) error {
	if role != "user" && role != "admin" {
		return ErrConflict
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `UPDATE users SET role=?,status=CASE WHEN ? THEN 'disabled' WHEN password_hash='' THEN 'pending' ELSE 'active' END WHERE id=?`, role, disabled, user)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return ErrNotFound
	}
	if err = ensureAdmin(ctx, tx); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, user); err != nil {
		return err
	}
	if disabled {
		if _, err = tx.ExecContext(ctx, `DELETE FROM activations WHERE user_id=?`, user); err != nil {
			return err
		}
	}
	if err = audit(ctx, tx, admin.User.ID, user, "account_updated"); err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(user)
	}
	return err
}

func (s *Service) ResetAccount(ctx context.Context, user string) (string, error) {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return "", err
	}
	if admin.User.ID == user {
		return "", ErrForbidden
	}
	var exists int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE id=?`, user).Scan(&exists); err != nil {
		return "", err
	}
	if exists == 0 {
		return "", ErrNotFound
	}
	if err = resetAccount(ctx, tx, user); err != nil {
		return "", err
	}
	if err = ensureAdmin(ctx, tx); err != nil {
		return "", err
	}
	token, err := issueActivation(ctx, tx, user)
	if err == nil {
		err = audit(ctx, tx, admin.User.ID, user, "account_reset")
	}
	if err != nil {
		return "", err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(user)
	}
	return token, err
}

func (s *Service) Policy(ctx context.Context) (string, error) {
	var policy string
	err := s.db.QueryRowContext(ctx, `SELECT mfa_policy FROM auth_settings`).Scan(&policy)
	return policy, err
}

func (s *Service) SetPolicy(ctx context.Context, policy string) error {
	if policy != "optional" && policy != "admins" && policy != "all" {
		return ErrConflict
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return err
	}
	var previous string
	if err = tx.QueryRowContext(ctx, `SELECT mfa_policy FROM auth_settings`).Scan(&previous); err != nil {
		return err
	}
	if policy == previous {
		return nil
	}
	if !admin.User.MFA {
		return ErrForbidden
	}
	if _, err = tx.ExecContext(ctx, `UPDATE auth_settings SET mfa_policy=?`, policy); err != nil {
		return err
	}
	if err = ensureAdmin(ctx, tx); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions`); err != nil {
		return err
	}
	if err = audit(ctx, tx, admin.User.ID, "", "mfa_policy_"+policy); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.leasesMu.Lock()
	for id, l := range s.leases {
		l.cancel()
		delete(s.leases, id)
	}
	s.leasesMu.Unlock()
	return nil
}

func (s *Service) Events(ctx context.Context, before int64) ([]Event, error) {
	if err := s.RequireAdmin(ctx); err != nil {
		return nil, err
	}
	if before == 0 {
		before = 1<<63 - 1
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,created_at,actor_id,target_id,event FROM security_events WHERE id<? ORDER BY id DESC LIMIT 100`, before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := []Event{}
	for rows.Next() {
		var event Event
		var at int64
		if err := rows.Scan(&event.ID, &at, &event.Actor, &event.Target, &event.Kind); err != nil {
			return nil, err
		}
		event.At = time.Unix(at, 0)
		events = append(events, event)
	}
	return events, rows.Err()
}

type SessionInfo struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"createdAt"`
	ActiveAt  time.Time `json:"activeAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func (s *Service) Sessions(ctx context.Context) ([]SessionInfo, error) {
	current, err := s.Current(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	rows, err := s.db.QueryContext(ctx, `SELECT id,created_at,active_at,
 CASE WHEN rolling=0 THEN min(expires_at,active_at+?) ELSE expires_at END
 FROM sessions WHERE user_id=? AND kind='full' AND expires_at>?
 AND (rolling=1 OR active_at>?) ORDER BY created_at DESC LIMIT 10`,
		int64(legacySessionIdle/time.Second), current.User.ID, now.Unix(), now.Add(-legacySessionIdle).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sessions := []SessionInfo{}
	for rows.Next() {
		var info SessionInfo
		var created, active, expires int64
		if err := rows.Scan(&info.ID, &created, &active, &expires); err != nil {
			return nil, err
		}
		info.CreatedAt, info.ActiveAt, info.ExpiresAt = time.Unix(created, 0), time.Unix(active, 0), time.Unix(expires, 0)
		sessions = append(sessions, info)
	}
	return sessions, rows.Err()
}

func (s *Service) RevokeSession(ctx context.Context, id string) error {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	current, err := s.current(ctx, tx)
	if err != nil {
		return err
	}
	if id != current.SessionID && time.Since(current.FreshAt) > 5*time.Minute {
		return ErrFresh
	}
	result, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE id=? AND user_id=?`, id, current.User.ID)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return ErrNotFound
	}
	if err = audit(ctx, tx, current.User.ID, current.User.ID, "session_revoked"); err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateSession(id)
	}
	return err
}

func (s *Service) RevokeUser(ctx context.Context, user string) error {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, user); err != nil {
		return err
	}
	if err = audit(ctx, tx, admin.User.ID, user, "account_sessions_revoked"); err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(user)
	}
	return err
}
