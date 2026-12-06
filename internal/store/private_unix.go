//go:build darwin || linux

package store

import (
	"errors"
	"os"
	"syscall"
)

func prepareDatabase(path string) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("app database must be a regular file")
	}
	return file.Chmod(0o600)
}
