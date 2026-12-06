package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"sync"
	"time"
)

type Service struct {
	db    *sql.DB
	key   factorKey
	dummy string
	// Changes to authority wait for short mutation sections, not whole copies.
	policy   sync.RWMutex
	leasesMu sync.Mutex
	leases   map[string]lease
	ctx      context.Context
	stop     context.CancelFunc
	done     chan struct{}
}

type lease struct {
	user   string
	ctx    context.Context
	cancel context.CancelFunc
}

type leaseKey struct{}

func New(ctx context.Context, db *sql.DB, key []byte) (*Service, error) {
	factorKey, err := newFactorKey(key)
	if err != nil {
		return nil, err
	}
	dummy, err := hashPassword(ctx, "unusable dummy verification secret", "")
	if err != nil {
		return nil, err
	}
	background, stop := context.WithCancel(ctx)
	s := &Service{db: db, key: factorKey, dummy: dummy, leases: make(map[string]lease), ctx: background, stop: stop, done: make(chan struct{})}
	if err := factorKey.validate(ctx, db); err != nil {
		stop()
		return nil, err
	}
	go s.expireLeases()
	return s, nil
}

func (s *Service) Close() { s.stop(); <-s.done }

func secret() string {
	var data [32]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(data[:])
}

func digest(purpose, value string) []byte {
	sum := sha256.Sum256([]byte("folderplane:" + purpose + ":" + value))
	return sum[:]
}

func (s *Service) seal(user string, seed []byte) []byte {
	return s.key.seal(user, seed)
}

func (s *Service) unseal(user string, data []byte) ([]byte, error) {
	return s.key.unseal(user, data)
}

type queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func audit(ctx context.Context, tx *sql.Tx, actor, target, event string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO security_events(created_at, actor_id, target_id, event) VALUES(?,?,?,?)`, time.Now().Unix(), actor, target, event)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM security_events WHERE created_at < ? OR id <= (SELECT coalesce(max(id),0)-10000 FROM security_events)`, time.Now().Add(-90*24*time.Hour).Unix())
	return err
}

func userRow(row *sql.Row) (User, error) {
	var user User
	err := row.Scan(&user.ID, &user.Username, &user.Role, &user.Status, &user.MFA)
	return user, err
}

func required(policy, role string) bool {
	return policy == "all" || (policy == "admins" && role == "admin")
}

func (s *Service) current(ctx context.Context, q queryer) (Session, error) {
	id, ok := FromContext(ctx)
	if !ok {
		return Session{}, ErrUnauthorized
	}
	session, err := loadSession(ctx, q, "s.id = ?", id.SessionID, "")
	if err != nil && !errors.Is(err, sql.ErrNoRows) && !errors.Is(err, ErrUnauthorized) {
		return Session{}, err
	}
	if err != nil || session.Kind != "full" {
		return Session{}, ErrUnauthorized
	}
	return session, nil
}

func (s *Service) Current(ctx context.Context) (Session, error) { return s.current(ctx, s.db) }

func (s *Service) admin(ctx context.Context, q queryer, fresh bool) (Session, error) {
	session, err := s.current(ctx, q)
	if err != nil {
		return Session{}, err
	}
	if session.User.Role != "admin" {
		return Session{}, ErrForbidden
	}
	if fresh && time.Since(session.FreshAt) > 5*time.Minute {
		return Session{}, ErrFresh
	}
	return session, nil
}

func (s *Service) RequireAdmin(ctx context.Context) error {
	_, err := s.admin(ctx, s.db, false)
	return err
}

func (s *Service) RequireFresh(ctx context.Context) error {
	session, err := s.Current(ctx)
	if err == nil && time.Since(session.FreshAt) > 5*time.Minute {
		return ErrFresh
	}
	return err
}

// Guard checks current authority and holds the policy boundary until release.
// Long, unpublished staging work uses Check and a revocable context instead.
func (s *Service) Guard(ctx context.Context, source string, write bool) (func(), error) {
	s.policy.RLock()
	err := s.Check(ctx, source, write)
	if err != nil {
		s.policy.RUnlock()
		return nil, err
	}
	return s.policy.RUnlock, nil
}

func (s *Service) Check(ctx context.Context, source string, write bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	session, err := s.Current(ctx)
	if err != nil {
		return err
	}
	var permission string
	if session.User.Role == "admin" {
		err = s.db.QueryRowContext(ctx, `SELECT CASE WHEN read_only=1 THEN 'read' ELSE 'write' END FROM source_bindings WHERE id=? AND present=1`, source).Scan(&permission)
	} else {
		err = s.db.QueryRowContext(ctx, `SELECT CASE WHEN b.read_only=1 THEN 'read' ELSE g.permission END FROM source_grants g JOIN source_bindings b ON b.id=g.source_id WHERE g.user_id=? AND g.source_id=? AND b.present=1`, session.User.ID, source).Scan(&permission)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if write && permission != "write" {
		return ErrForbidden
	}
	return nil
}

func (s *Service) Bind(ctx context.Context, session Session) (context.Context, func()) {
	s.leasesMu.Lock()
	l, ok := s.leases[session.SessionID]
	if !ok {
		base, cancel := context.WithCancel(s.ctx)
		l = lease{user: session.User.ID, ctx: base, cancel: cancel}
		s.leases[session.SessionID] = l
	}
	s.leasesMu.Unlock()
	bound, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(l.ctx, cancel)
	bound = context.WithValue(WithIdentity(bound, session.Identity), leaseKey{}, l.ctx)
	return bound, func() { stop(); cancel() }
}

// Detached keeps the authority lifetime while letting a job outlive its request.
func Detached(ctx context.Context) context.Context {
	base, ok := ctx.Value(leaseKey{}).(context.Context)
	if !ok {
		return ctx
	}
	id, _ := FromContext(ctx)
	return WithIdentity(base, id)
}

func (s *Service) invalidateUser(user string) {
	s.leasesMu.Lock()
	defer s.leasesMu.Unlock()
	for id, l := range s.leases {
		if l.user == user {
			l.cancel()
			delete(s.leases, id)
		}
	}
}

func (s *Service) invalidateSession(id string) {
	s.leasesMu.Lock()
	defer s.leasesMu.Unlock()
	if l, ok := s.leases[id]; ok {
		l.cancel()
		delete(s.leases, id)
	}
}

func (s *Service) expireLeases() {
	defer close(s.done)
	timer := time.NewTicker(time.Second)
	defer timer.Stop()
	for {
		select {
		case <-s.ctx.Done():
			s.leasesMu.Lock()
			for _, l := range s.leases {
				l.cancel()
			}
			s.leasesMu.Unlock()
			return
		case <-timer.C:
			s.leasesMu.Lock()
			ids := make([]string, 0, len(s.leases))
			for id := range s.leases {
				ids = append(ids, id)
			}
			s.leasesMu.Unlock()
			for _, id := range ids {
				if session, err := loadSession(s.ctx, s.db, "s.id = ?", id, ""); err != nil || session.Kind != "full" {
					s.invalidateSession(id)
				}
			}
		}
	}
}
