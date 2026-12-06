// Package auth owns account verification, sessions, source grants, and their revocation boundary.
package auth

import (
	"context"
	"errors"
	"time"
)

var (
	ErrCredentials  = errors.New("the credentials could not be verified")
	ErrUnauthorized = errors.New("sign in to continue")
	ErrForbidden    = errors.New("this action is not permitted")
	ErrNotFound     = errors.New("not found")
	ErrThrottled    = errors.New("too many attempts; try again later")
	ErrPassword     = errors.New("use a unique password of 15 to 128 characters")
	ErrFresh        = errors.New("verify your password and any enrolled second factor to continue")
	ErrLastAdmin    = errors.New("keep at least one active administrator")
	ErrConflict     = errors.New("the account or setting conflicts with existing state")
)

type User struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
	Status   string `json:"status"`
	MFA      bool   `json:"mfa"`
}

type Identity struct {
	User      User      `json:"user"`
	SessionID string    `json:"sessionId"`
	ExpiresAt time.Time `json:"expiresAt"`
	FreshAt   time.Time `json:"freshAt"`
}

type Session struct {
	Identity
	Kind  string `json:"kind"`
	CSRF  string `json:"csrf"`
	Token string `json:"-"`
}

type Event struct {
	ID     int64     `json:"id"`
	At     time.Time `json:"at"`
	Actor  string    `json:"actorId"`
	Target string    `json:"targetId"`
	Kind   string    `json:"kind"`
}

type actorKey struct{}

func FromContext(ctx context.Context) (Identity, bool) {
	id, ok := ctx.Value(actorKey{}).(Identity)
	return id, ok
}

func WithIdentity(ctx context.Context, id Identity) context.Context {
	return context.WithValue(ctx, actorKey{}, id)
}
