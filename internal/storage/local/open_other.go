//go:build !darwin && !linux

package local

import (
	"errors"
	"os"
)

var errUnsupportedPlatform = errors.New("the local backend currently supports Linux and macOS")

func openDirectory(root *os.Root, name string) (*os.File, error) { return nil, errUnsupportedPlatform }

func openForReading(root *os.Root, name string) (*os.File, error) { return nil, errUnsupportedPlatform }

func (b *Browser) Usage() (free, total uint64, err error) { return 0, 0, errUnsupportedPlatform }
