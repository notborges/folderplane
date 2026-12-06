package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
	"golang.org/x/text/unicode/norm"
)

const passwordMemory = 64 * 1024

var passwordSlots = make(chan struct{}, 2)

func normalizePassword(password string) (string, error) {
	if len(password) > 1024 || !utf8.ValidString(password) {
		return "", ErrPassword
	}
	password = norm.NFC.String(password)
	if n := utf8.RuneCountInString(password); n < 15 || n > 128 {
		return "", ErrPassword
	}
	return password, nil
}

func hashPassword(ctx context.Context, password, username string) (string, error) {
	password, err := normalizePassword(password)
	if err != nil {
		return "", err
	}
	// These common patterns are supplemental checks, not a comprehensive breach list.
	lower := strings.ToLower(password)
	for _, common := range []string{
		"passwordpassword", "password123456789", "password1234567890", "123456789012345", "1234567890123456",
		"12345678901234567890", "qwertyuiopasdfgh", "qwertyuiopasdfghjkl", "letmeinletmeinletmein",
		"correcthorsebatterystaple", "correct horse battery staple", "thisisapassword", "thisismypassword",
		"iloveyouiloveyou", "changemechangeme", "adminadminadmin", "folderplanefolderplane", "folderplane123456",
		username, username + "123", "123" + username, strings.Repeat(username, 3),
	} {
		if lower == common {
			return "", ErrPassword
		}
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := derivePassword(ctx, password, salt)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=3,p=1$%s$%s", base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(key)), nil
}

func verifyPassword(ctx context.Context, encoded, password string) (bool, error) {
	password, err := normalizePassword(password)
	if err != nil {
		return false, nil
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" || parts[2] != "v=19" || parts[3] != "m=65536,t=3,p=1" {
		return false, nil
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) != 16 {
		return false, nil
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(want) != 32 {
		return false, nil
	}
	key, err := derivePassword(ctx, password, salt)
	if err != nil {
		return false, err
	}
	return subtle.ConstantTimeCompare(key, want) == 1, nil
}

func derivePassword(ctx context.Context, password string, salt []byte) ([]byte, error) {
	// No unbounded queue of memory-hard hashes: callers retry after throttling.
	select {
	case passwordSlots <- struct{}{}:
		defer func() { <-passwordSlots }()
	default:
		return nil, ErrThrottled
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return argon2.IDKey([]byte(password), salt, 3, passwordMemory, 1, 32), nil
}
