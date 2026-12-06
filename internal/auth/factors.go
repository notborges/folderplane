package auth

import (
	"context"
	"crypto/rand"
	"database/sql"
	"time"
)

func (s *Service) identitySession(ctx context.Context, q queryer) (Session, error) {
	id, ok := FromContext(ctx)
	if !ok {
		return Session{}, ErrUnauthorized
	}
	session, err := loadSession(ctx, q, "s.id = ?", id.SessionID, "")
	if err != nil {
		if err == sql.ErrNoRows || err == ErrUnauthorized {
			return Session{}, ErrUnauthorized
		}
		return Session{}, err
	}
	return session, nil
}

func factorAccess(session Session) error {
	if session.Kind == "enroll" && !session.User.MFA {
		return nil
	}
	if session.Kind != "full" {
		return ErrUnauthorized
	}
	if time.Since(session.FreshAt) > 5*time.Minute {
		return ErrFresh
	}
	return nil
}

func (s *Service) StartFactor(ctx context.Context) (string, string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback()
	session, err := s.identitySession(ctx, tx)
	if err != nil {
		return "", "", err
	}
	if err = factorAccess(session); err != nil {
		return "", "", err
	}
	var existing []byte
	var expiry int64
	if err = tx.QueryRowContext(ctx, `SELECT pending_factor,pending_expires_at FROM sessions WHERE id=?`, session.SessionID).Scan(&existing, &expiry); err != nil {
		return "", "", err
	}
	if existing != nil && expiry > time.Now().Unix() {
		seed, err := s.unseal(session.User.ID, existing)
		if err != nil {
			return "", "", err
		}
		secret, uri := factorURI(session.User.Username, seed)
		return secret, uri, tx.Commit()
	}
	seed := make([]byte, 32)
	if _, err = rand.Read(seed); err != nil {
		return "", "", err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE sessions SET pending_factor=?,pending_expires_at=?,attempts=0 WHERE id=?`, s.seal(session.User.ID, seed), time.Now().Add(5*time.Minute).Unix(), session.SessionID); err != nil {
		return "", "", err
	}
	secret, uri := factorURI(session.User.Username, seed)
	return secret, uri, tx.Commit()
}

func failure(tx *sql.Tx) error {
	if err := tx.Commit(); err != nil {
		return err
	}
	return ErrCredentials
}

func nextAttempt(ctx context.Context, tx *sql.Tx, session Session) error {
	if err := consumeLimit(ctx, tx, "otp:"+session.User.ID, 10, 15*time.Minute); err != nil {
		return err
	}
	var attempts int
	if err := tx.QueryRowContext(ctx, `UPDATE sessions SET attempts=attempts+1 WHERE id=? RETURNING attempts`, session.SessionID).Scan(&attempts); err != nil {
		return err
	}
	if attempts > 5 {
		return ErrThrottled
	}
	return nil
}

func (s *Service) ConfirmFactor(ctx context.Context, code, origin string) (Session, []string, error) {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, nil, err
	}
	defer tx.Rollback()
	current, err := s.identitySession(ctx, tx)
	if err != nil {
		return Session{}, nil, err
	}
	if err = factorAccess(current); err != nil {
		return Session{}, nil, err
	}
	if err = nextAttempt(ctx, tx, current); err != nil {
		if e := tx.Commit(); e != nil {
			return Session{}, nil, e
		}
		return Session{}, nil, err
	}
	var sealed []byte
	var expiry int64
	if err = tx.QueryRowContext(ctx, `SELECT pending_factor,pending_expires_at FROM sessions WHERE id=?`, current.SessionID).Scan(&sealed, &expiry); err != nil {
		return Session{}, nil, err
	}
	seed, err := s.unseal(current.User.ID, sealed)
	if err != nil || expiry <= time.Now().Unix() {
		return Session{}, nil, failure(tx)
	}
	counter, ok := matchOTP(seed, code, time.Now(), -1)
	if !ok {
		return Session{}, nil, failure(tx)
	}
	if _, err = tx.ExecContext(ctx, `UPDATE users SET factor=?,force_mfa=0,last_counter=? WHERE id=?`, sealed, counter, current.User.ID); err != nil {
		return Session{}, nil, err
	}
	codes, err := recoveryCodes(ctx, tx, current.User.ID)
	if err != nil {
		return Session{}, nil, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, current.User.ID); err != nil {
		return Session{}, nil, err
	}
	session, err := newSession(ctx, tx, current.User.ID, "full", origin, true)
	if err == nil {
		err = audit(ctx, tx, current.User.ID, current.User.ID, "factor_enrolled")
	}
	if err != nil {
		return Session{}, nil, err
	}
	if err = tx.Commit(); err != nil {
		return Session{}, nil, err
	}
	s.invalidateUser(current.User.ID)
	return session, codes, nil
}

func recoveryCodes(ctx context.Context, tx *sql.Tx, user string) ([]string, error) {
	if _, err := tx.ExecContext(ctx, `DELETE FROM recovery_codes WHERE user_id=?`, user); err != nil {
		return nil, err
	}
	codes := make([]string, 8)
	for i := range codes {
		codes[i] = secret()
		if _, err := tx.ExecContext(ctx, `INSERT INTO recovery_codes(user_id,digest) VALUES(?,?)`, user, digest("recovery:"+user, codes[i])); err != nil {
			return nil, err
		}
	}
	return codes, nil
}

func (s *Service) CompleteMFA(ctx context.Context, code, origin string) (Session, error) {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	current, err := s.identitySession(ctx, tx)
	if err != nil || current.Kind != "mfa" {
		return Session{}, ErrUnauthorized
	}
	if err = nextAttempt(ctx, tx, current); err != nil {
		if e := tx.Commit(); e != nil {
			return Session{}, e
		}
		return Session{}, err
	}
	kind := "full"
	if len(code) == 43 {
		result, err := tx.ExecContext(ctx, `DELETE FROM recovery_codes WHERE user_id=? AND digest=?`, current.User.ID, digest("recovery:"+current.User.ID, code))
		if err != nil {
			return Session{}, err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return Session{}, failure(tx)
		}
		if _, err = tx.ExecContext(ctx, `UPDATE users SET factor=NULL,force_mfa=1,last_counter=-1 WHERE id=?`, current.User.ID); err != nil {
			return Session{}, err
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=? AND id!=?`, current.User.ID, current.SessionID); err != nil {
			return Session{}, err
		}
		kind = "enroll"
	} else if err = s.verifyFactor(ctx, tx, current.User.ID, code); err != nil {
		if err == ErrCredentials {
			return Session{}, failure(tx)
		}
		return Session{}, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE id=?`, current.SessionID); err != nil {
		return Session{}, err
	}
	session, err := newSession(ctx, tx, current.User.ID, kind, origin, kind == "full")
	if err == nil {
		err = audit(ctx, tx, current.User.ID, current.User.ID, "login_second_factor_verified")
	}
	if err != nil {
		return Session{}, err
	}
	if err = tx.Commit(); err != nil {
		return Session{}, err
	}
	if kind == "enroll" {
		s.invalidateUser(current.User.ID)
	}
	return session, nil
}

func (s *Service) verifyFactor(ctx context.Context, tx *sql.Tx, user, code string) error {
	var sealed []byte
	var last int64
	if err := tx.QueryRowContext(ctx, `SELECT factor,last_counter FROM users WHERE id=?`, user).Scan(&sealed, &last); err != nil {
		return err
	}
	seed, err := s.unseal(user, sealed)
	if err != nil {
		return err
	}
	counter, ok := matchOTP(seed, code, time.Now(), last)
	if !ok {
		return ErrCredentials
	}
	_, err = tx.ExecContext(ctx, `UPDATE users SET last_counter=? WHERE id=?`, counter, user)
	return err
}

func (s *Service) Reauthenticate(ctx context.Context, password, code string) (Session, error) {
	current, err := s.Current(ctx)
	if err != nil {
		return Session{}, err
	}
	var hash string
	if err = s.db.QueryRowContext(ctx, `SELECT password_hash FROM users WHERE id=?`, current.User.ID).Scan(&hash); err != nil {
		return Session{}, err
	}
	verified, err := verifyPassword(ctx, hash, password)
	if err != nil {
		return Session{}, err
	}
	if !verified {
		return Session{}, ErrCredentials
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	current, err = s.current(ctx, tx)
	if err != nil {
		return Session{}, err
	}
	var unchanged int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE id=? AND password_hash=?`, current.User.ID, hash).Scan(&unchanged); err != nil || unchanged != 1 {
		return Session{}, ErrCredentials
	}
	if current.User.MFA {
		if err = consumeLimit(ctx, tx, "otp:"+current.User.ID, 10, 15*time.Minute); err != nil {
			if e := tx.Commit(); e != nil {
				return Session{}, e
			}
			return Session{}, err
		}
		if err = s.verifyFactor(ctx, tx, current.User.ID, code); err != nil {
			if err == ErrCredentials {
				return Session{}, failure(tx)
			}
			return Session{}, err
		}
	}
	current.Token, current.CSRF, current.FreshAt = secret(), secret(), time.Now()
	current.ExpiresAt = current.FreshAt.Add(sessionLifetime)
	_, err = tx.ExecContext(ctx, `UPDATE sessions SET digest=?,csrf=?,fresh_at=?,active_at=?,expires_at=?,rolling=1 WHERE id=?`,
		digest("session", current.Token), current.CSRF, current.FreshAt.Unix(), current.FreshAt.Unix(), current.ExpiresAt.Unix(), current.SessionID)
	if err == nil {
		err = audit(ctx, tx, current.User.ID, current.User.ID, "session_reauthenticated")
	}
	if err != nil {
		return Session{}, err
	}
	return current, tx.Commit()
}

func (s *Service) RemoveFactor(ctx context.Context) error {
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
	if time.Since(current.FreshAt) > 5*time.Minute {
		return ErrFresh
	}
	var policy string
	if err = tx.QueryRowContext(ctx, `SELECT mfa_policy FROM auth_settings`).Scan(&policy); err != nil {
		return err
	}
	if required(policy, current.User.Role) {
		return ErrForbidden
	}
	if _, err = tx.ExecContext(ctx, `UPDATE users SET factor=NULL,last_counter=-1 WHERE id=?`, current.User.ID); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM recovery_codes WHERE user_id=?`, current.User.ID); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, current.User.ID); err != nil {
		return err
	}
	if err = audit(ctx, tx, current.User.ID, current.User.ID, "factor_removed"); err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(current.User.ID)
	}
	return err
}

func (s *Service) RecoveryCodes(ctx context.Context) ([]string, error) {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	current, err := s.current(ctx, tx)
	if err != nil {
		return nil, err
	}
	if time.Since(current.FreshAt) > 5*time.Minute {
		return nil, ErrFresh
	}
	if !current.User.MFA {
		return nil, ErrForbidden
	}
	codes, err := recoveryCodes(ctx, tx, current.User.ID)
	if err == nil {
		err = audit(ctx, tx, current.User.ID, current.User.ID, "recovery_codes_regenerated")
	}
	if err != nil {
		return nil, err
	}
	return codes, tx.Commit()
}
