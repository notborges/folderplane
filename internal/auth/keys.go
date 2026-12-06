package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/subtle"
	"database/sql"
	"errors"
)

type factorKey struct {
	cipher cipher.AEAD
	id     []byte
}

func newFactorKey(key []byte) (factorKey, error) {
	if len(key) != 32 {
		return factorKey{}, errors.New("authentication key must contain exactly 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return factorKey{}, err
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return factorKey{}, err
	}
	return factorKey{cipher: aead, id: digest("factor-key", string(key))}, nil
}

func (k factorKey) seal(user string, seed []byte) []byte {
	header := append([]byte{1}, k.id...)
	aad := append([]byte("folderplane:factor:"+user+":"), header...)
	return k.cipher.Seal(header, nil, seed, aad)
}

func (k factorKey) unseal(user string, data []byte) ([]byte, error) {
	if len(data) < 33 || data[0] != 1 || subtle.ConstantTimeCompare(data[1:33], k.id) != 1 {
		return nil, errors.New("unsupported factor record or incorrect authentication key")
	}
	aad := append([]byte("folderplane:factor:"+user+":"), data[:33]...)
	return k.cipher.Open(nil, nil, data[33:], aad)
}

func (k factorKey) validate(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id []byte
	if err = tx.QueryRowContext(ctx, `SELECT factor_key_digest FROM auth_settings`).Scan(&id); err != nil {
		return err
	}
	if id != nil && subtle.ConstantTimeCompare(id, k.id) != 1 {
		return errors.New("authentication key does not match app state; restore the matching key before starting the server")
	}
	if id == nil {
		if _, err = tx.ExecContext(ctx, `UPDATE auth_settings SET factor_key_digest=?`, k.id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func ValidateKey(ctx context.Context, db *sql.DB, key []byte) error {
	k, err := newFactorKey(key)
	if err != nil {
		return err
	}
	return k.validate(ctx, db)
}

// RotateKey rewraps factors atomically. The operator retains both files until old backups expire.
func RotateKey(ctx context.Context, db *sql.DB, previous, next []byte) error {
	oldKey, err := newFactorKey(previous)
	if err != nil {
		return err
	}
	if err = oldKey.validate(ctx, db); err != nil {
		return err
	}
	newKey, err := newFactorKey(next)
	if err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id,factor FROM users WHERE factor IS NOT NULL`)
	if err != nil {
		return err
	}
	type record struct {
		user string
		seed []byte
	}
	var records []record
	for rows.Next() {
		var user string
		var data []byte
		if err = rows.Scan(&user, &data); err != nil {
			rows.Close()
			return err
		}
		seed, err := oldKey.unseal(user, data)
		if err != nil {
			rows.Close()
			return err
		}
		records = append(records, record{user: user, seed: seed})
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	for _, record := range records {
		if _, err = tx.ExecContext(ctx, `UPDATE users SET factor=? WHERE id=?`, newKey.seal(record.user, record.seed), record.user); err != nil {
			return err
		}
	}
	if _, err = tx.ExecContext(ctx, `UPDATE auth_settings SET factor_key_digest=?`, newKey.id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions`); err != nil {
		return err
	}
	if err = audit(ctx, tx, "operator", "", "factor_key_rotated"); err != nil {
		return err
	}
	return tx.Commit()
}

func clearRestoredCredentials(ctx context.Context, tx *sql.Tx) error {
	for _, table := range []string{"sessions", "activations", "recovery_codes", "auth_limits"} {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table); err != nil {
			return err
		}
	}
	return nil
}

// ResetLostKey is an explicit operator recovery: existing factors require replacement.
func ResetLostKey(ctx context.Context, db *sql.DB, next []byte) error {
	key, err := newFactorKey(next)
	if err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `UPDATE users SET force_mfa=CASE WHEN factor IS NOT NULL THEN 1 ELSE force_mfa END,factor=NULL,last_counter=-1`); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE auth_settings SET factor_key_digest=?`, key.id); err != nil {
		return err
	}
	if err = clearRestoredCredentials(ctx, tx); err != nil {
		return err
	}
	if err = audit(ctx, tx, "operator", "", "lost_factor_key_recovered"); err != nil {
		return err
	}
	return tx.Commit()
}

func InvalidateRestoredState(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = clearRestoredCredentials(ctx, tx); err != nil {
		return err
	}
	if err = audit(ctx, tx, "operator", "", "restored_credentials_invalidated"); err != nil {
		return err
	}
	return tx.Commit()
}
