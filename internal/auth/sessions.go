package auth

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

const sessionLifetime = 7 * 24 * time.Hour

// Rows created by an older binary after rollback retain its idle limit until
// genuine activity upgrades them; expired sessions must never be revived.
const legacySessionIdle = 30 * time.Minute

// The predicate is selected by this package, never built from request input.
func loadSession(ctx context.Context, q queryer, predicate string, value any, origin string) (Session, error) {
	var session Session
	var created, active, expires, fresh int64
	var storedOrigin, policy string
	var forceMFA bool
	var rolling bool
	err := q.QueryRowContext(ctx, `SELECT s.id, s.kind, s.csrf, s.origin, s.created_at, s.active_at, s.expires_at, s.fresh_at,
 coalesce(u.id,''), coalesce(u.username,''), coalesce(u.role,''), coalesce(u.status,''), u.factor IS NOT NULL, a.mfa_policy,coalesce(u.force_mfa,0),s.rolling
 FROM sessions s LEFT JOIN users u ON u.id=s.user_id CROSS JOIN auth_settings a WHERE `+predicate, value).
		Scan(&session.SessionID, &session.Kind, &session.CSRF, &storedOrigin, &created, &active, &expires, &fresh,
			&session.User.ID, &session.User.Username, &session.User.Role, &session.User.Status, &session.User.MFA, &policy, &forceMFA, &rolling)
	if err != nil {
		return Session{}, err
	}
	now := time.Now().Unix()
	if (origin != "" && origin != storedOrigin) || now >= expires || (session.Kind == "full" && !rolling && now-active >= int64(legacySessionIdle/time.Second)) || (session.User.ID != "" && session.User.Status != "active") {
		return Session{}, ErrUnauthorized
	}
	if session.Kind == "full" && (forceMFA || (required(policy, session.User.Role) && !session.User.MFA)) {
		return Session{}, ErrUnauthorized
	}
	session.ExpiresAt, session.FreshAt = time.Unix(expires, 0), time.Unix(fresh, 0)
	return session, nil
}

func newSession(ctx context.Context, tx *sql.Tx, user, kind, origin string, fresh bool) (Session, error) {
	now := time.Now()
	ttl := 5 * time.Minute
	if kind == "full" {
		ttl = sessionLifetime
	}
	session := Session{Identity: Identity{SessionID: secret(), ExpiresAt: now.Add(ttl)}, Kind: kind, CSRF: secret(), Token: secret()}
	var userID any
	if user != "" {
		userID = user
	}
	var freshAt int64
	if fresh {
		freshAt = now.Unix()
		session.FreshAt = now
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO sessions(id,digest,user_id,kind,origin,csrf,created_at,active_at,expires_at,fresh_at,rolling) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
		session.SessionID, digest("session", session.Token), userID, kind, origin, session.CSRF, now.Unix(), now.Unix(), session.ExpiresAt.Unix(), freshAt, kind == "full")
	if err != nil {
		return Session{}, err
	}
	if user != "" {
		session.User, err = userRow(tx.QueryRowContext(ctx, `SELECT id,username,role,status,factor IS NOT NULL FROM users WHERE id=?`, user))
	}
	return session, err
}

func (s *Service) Session(ctx context.Context, token, origin string) (Session, error) {
	if len(token) != 43 {
		return Session{}, ErrUnauthorized
	}
	session, err := loadSession(ctx, s.db, "s.digest = ?", digest("session", token), origin)
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, ErrUnauthorized
	}
	if err != nil {
		return Session{}, err
	}
	return session, err
}

func (s *Service) Touch(ctx context.Context, id string) error {
	now := time.Now()
	_, err := s.db.ExecContext(ctx, `UPDATE sessions SET active_at=?,expires_at=?,rolling=1
 WHERE id=? AND kind='full' AND expires_at>?
 AND (rolling=1 OR active_at>?) AND (rolling=0 OR active_at<?)`,
		now.Unix(), now.Add(sessionLifetime).Unix(), id, now.Unix(), now.Add(-legacySessionIdle).Unix(), now.Add(-time.Minute).Unix())
	return err
}

func (s *Service) Preauth(ctx context.Context, origin, client string) (Session, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	if err := consumeLimit(ctx, tx, "preauth:"+client, 20, time.Minute); err != nil {
		if e := tx.Commit(); e != nil {
			return Session{}, e
		}
		return Session{}, err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at<=?`, time.Now().Unix())
	if err != nil {
		return Session{}, err
	}
	var count int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM sessions WHERE kind!='full'`).Scan(&count); err != nil {
		return Session{}, err
	}
	if count >= 1000 {
		return Session{}, ErrThrottled
	}
	session, err := newSession(ctx, tx, "", "preauth", origin, false)
	if err != nil {
		return Session{}, err
	}
	return session, tx.Commit()
}

func (s *Service) Logout(ctx context.Context) error {
	id, ok := FromContext(ctx)
	if !ok {
		return ErrUnauthorized
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE id=?`, id.SessionID)
	if err == nil {
		s.invalidateSession(id.SessionID)
	}
	return err
}

func consumeLimit(ctx context.Context, tx *sql.Tx, bucket string, limit int, period time.Duration) error {
	now := time.Now().Unix()
	if _, err := tx.ExecContext(ctx, `DELETE FROM auth_limits WHERE window_start<?`, now-int64((15*time.Minute)/time.Second)); err != nil {
		return err
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM auth_limits`).Scan(&count); err != nil {
		return err
	}
	if count >= 10000 {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM auth_limits WHERE bucket=?`, bucket).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			return ErrThrottled
		}
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO auth_limits(bucket,window_start,attempts) VALUES(?,?,1)
 ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,
 window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END`, bucket, now, now-int64(period/time.Second), now-int64(period/time.Second))
	if err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, `SELECT attempts FROM auth_limits WHERE bucket=?`, bucket).Scan(&count); err != nil {
		return err
	}
	if count > limit {
		return ErrThrottled
	}
	return nil
}

func (s *Service) Limit(ctx context.Context, client, account string) error {
	account = strings.ToLower(account)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, entry := range []struct {
		key    string
		max    int
		period time.Duration
	}{
		{"client:" + client, 20, time.Minute}, {"account:" + string(digest("throttle", account)), 10, 15 * time.Minute},
	} {
		if err := consumeLimit(ctx, tx, entry.key, entry.max, entry.period); err != nil {
			if errors.Is(err, ErrThrottled) {
				if e := tx.Commit(); e != nil {
					return e
				}
			}
			return err
		}
	}
	return tx.Commit()
}
