package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
)

// DerivedGeneration separates rebuildable data across source rebindings and ID reuse.
func (s *Service) DerivedGeneration(ctx context.Context) (string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,generation FROM source_bindings WHERE present=1 ORDER BY id`)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	hash := sha256.New()
	for rows.Next() {
		var id, generation string
		if err := rows.Scan(&id, &generation); err != nil {
			return "", err
		}
		hash.Write([]byte(id + "\x00" + generation + "\x00"))
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}
