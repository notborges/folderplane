package auth

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"time"
)

var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{2,63}$`)

func createAccount(ctx context.Context, tx *sql.Tx, username, role, actor string) (User, string, error) {
	username = strings.ToLower(username)
	if !usernamePattern.MatchString(username) || (role != "admin" && role != "user") {
		return User{}, "", ErrConflict
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE username=?`, username).Scan(&count); err != nil {
		return User{}, "", err
	}
	if count != 0 {
		return User{}, "", ErrConflict
	}
	user := User{ID: secret(), Username: username, Role: role, Status: "pending"}
	_, err := tx.ExecContext(ctx, `INSERT INTO users(id,username,role,status,created_at) VALUES(?,?,?,'pending',?)`, user.ID, username, role, time.Now().Unix())
	if err != nil {
		return User{}, "", err
	}
	token, err := issueActivation(ctx, tx, user.ID)
	if err == nil {
		err = audit(ctx, tx, actor, user.ID, "account_created")
	}
	return user, token, err
}

func issueActivation(ctx context.Context, tx *sql.Tx, user string) (string, error) {
	token := secret()
	_, err := tx.ExecContext(ctx, `INSERT INTO activations(digest,user_id,expires_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at`, digest("activation", token), user, time.Now().Add(30*time.Minute).Unix())
	return token, err
}

func Bootstrap(ctx context.Context, db *sql.DB, username string) (string, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&count); err != nil {
		return "", err
	}
	if count != 0 {
		return "", ErrConflict
	}
	_, token, err := createAccount(ctx, tx, username, "admin", "operator")
	if err != nil {
		return "", err
	}
	return token, tx.Commit()
}

// Recover is a local operator action; callers must hold the exclusive state lock.
func Recover(ctx context.Context, db *sql.DB, username string) (string, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var id string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM users WHERE username=?`, strings.ToLower(username)).Scan(&id); err != nil {
		return "", ErrNotFound
	}
	if err := resetAccount(ctx, tx, id); err != nil {
		return "", err
	}
	token, err := issueActivation(ctx, tx, id)
	if err == nil {
		err = audit(ctx, tx, "operator", id, "operator_recovery")
	}
	if err != nil {
		return "", err
	}
	return token, tx.Commit()
}

func resetAccount(ctx context.Context, tx *sql.Tx, user string) error {
	for _, query := range []string{`DELETE FROM sessions WHERE user_id=?`, `DELETE FROM recovery_codes WHERE user_id=?`, `UPDATE users SET status='pending',password_hash='',factor=NULL,force_mfa=0,last_counter=-1 WHERE id=?`} {
		if _, err := tx.ExecContext(ctx, query, user); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) CreateAccount(ctx context.Context, username, role string) (User, string, error) {
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return User{}, "", err
	}
	defer tx.Rollback()
	admin, err := s.admin(ctx, tx, true)
	if err != nil {
		return User{}, "", err
	}
	user, token, err := createAccount(ctx, tx, username, role, admin.User.ID)
	if err != nil {
		return User{}, "", err
	}
	return user, token, tx.Commit()
}

func (s *Service) Activate(ctx context.Context, token, password, origin string) (Session, error) {
	var id, username string
	err := s.db.QueryRowContext(ctx, `SELECT u.id,u.username FROM activations a JOIN users u ON u.id=a.user_id WHERE a.digest=? AND a.expires_at>? AND u.status='pending'`, digest("activation", token), time.Now().Unix()).Scan(&id, &username)
	if err != nil {
		return Session{}, ErrCredentials
	}
	hash, err := hashPassword(ctx, password, username)
	if err != nil {
		return Session{}, err
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `DELETE FROM activations WHERE digest=? AND expires_at>?`, digest("activation", token), time.Now().Unix())
	if err != nil {
		return Session{}, err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return Session{}, ErrCredentials
	}
	if _, err = tx.ExecContext(ctx, `UPDATE users SET password_hash=?,status='active' WHERE id=? AND status='pending'`, hash, id); err != nil {
		return Session{}, err
	}
	session, err := loginSession(ctx, tx, id, origin)
	if err == nil {
		err = audit(ctx, tx, id, id, "account_activated")
	}
	if err != nil {
		return Session{}, err
	}
	return session, tx.Commit()
}

func loginSession(ctx context.Context, tx *sql.Tx, user, origin string) (Session, error) {
	var policy, role string
	var mfa bool
	var forceMFA bool
	if err := tx.QueryRowContext(ctx, `SELECT a.mfa_policy,u.role,u.factor IS NOT NULL,u.force_mfa FROM users u CROSS JOIN auth_settings a WHERE u.id=?`, user).Scan(&policy, &role, &mfa, &forceMFA); err != nil {
		return Session{}, err
	}
	kind := "full"
	if mfa {
		kind = "mfa"
	} else if forceMFA || required(policy, role) {
		kind = "enroll"
	}
	// Retain a bounded number of sessions per account, including limited challenges.
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=? AND id NOT IN (SELECT id FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 9)`, user, user); err != nil {
		return Session{}, err
	}
	return newSession(ctx, tx, user, kind, origin, kind == "full")
}

func (s *Service) Login(ctx context.Context, username, password, origin string) (Session, error) {
	username = strings.ToLower(username)
	var id, hash, status string
	err := s.db.QueryRowContext(ctx, `SELECT id,password_hash,status FROM users WHERE username=?`, username).Scan(&id, &hash, &status)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Session{}, err
	}
	if hash == "" {
		hash = s.dummy
	}
	verified, err := verifyPassword(ctx, hash, password)
	if err != nil {
		return Session{}, err
	}
	if !verified || id == "" || status != "active" {
		return Session{}, ErrCredentials
	}
	s.policy.RLock()
	defer s.policy.RUnlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Session{}, err
	}
	defer tx.Rollback()
	var unchanged int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE id=? AND status='active' AND password_hash=?`, id, hash).Scan(&unchanged); err != nil {
		return Session{}, err
	}
	if unchanged != 1 {
		return Session{}, ErrCredentials
	}
	session, err := loginSession(ctx, tx, id, origin)
	if err == nil {
		err = audit(ctx, tx, id, id, "login_password_verified")
	}
	if err != nil {
		return Session{}, err
	}
	return session, tx.Commit()
}

func (s *Service) ChangePassword(ctx context.Context, password string) error {
	if err := s.RequireFresh(ctx); err != nil {
		return err
	}
	current, err := s.Current(ctx)
	if err != nil {
		return err
	}
	hash, err := hashPassword(ctx, password, current.User.Username)
	if err != nil {
		return err
	}
	s.policy.Lock()
	defer s.policy.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	current, err = s.current(ctx, tx)
	if err != nil {
		return err
	}
	if time.Since(current.FreshAt) > 5*time.Minute {
		return ErrFresh
	}
	if _, err = tx.ExecContext(ctx, `UPDATE users SET password_hash=? WHERE id=?`, hash, current.User.ID); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, current.User.ID); err != nil {
		return err
	}
	if err = audit(ctx, tx, current.User.ID, current.User.ID, "password_changed"); err != nil {
		return err
	}
	if err = tx.Commit(); err == nil {
		s.invalidateUser(current.User.ID)
	}
	return err
}
