// Package state owns operator-only state locking and credential key files.
package state

import (
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

func ReadKey(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, errors.New("authentication key is missing; initialize accounts with the users bootstrap command or restore the existing key")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() != 32 || info.Mode().Perm()&0o077 != 0 {
		return nil, errors.New("authentication key must be a private regular file containing exactly 32 bytes")
	}
	key := make([]byte, 32)
	if _, err := file.ReadAt(key, 0); err != nil {
		return nil, err
	}
	return key, nil
}

func InitializeKey(path string) error {
	if _, err := os.Lstat(path); err == nil {
		_, err := ReadKey(path)
		return err
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return err
	}
	return WritePrivate(path, key[:])
}

func WritePrivate(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create private output file: %w", err)
	}
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	return closeErr
}
