//go:build darwin || linux

package local

import (
	"context"
	"errors"
	"io"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

func removeTree(ctx context.Context, root *os.Root, name string) error {
	directory, err := root.OpenFile(name, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err == nil {
		err = removeChildren(ctx, directory)
		directory.Close()
		if err != nil {
			return err
		}
	} else if !errors.Is(err, syscall.ENOTDIR) && !errors.Is(err, syscall.ELOOP) {
		return err
	}
	return mutate(ctx, func() error { return root.Remove(name) })
}

func removeChildren(ctx context.Context, directory *os.File) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		names, err := directory.Readdirnames(128)
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		for _, name := range names {
			if err := ctx.Err(); err != nil {
				return err
			}
			fd, openErr := unix.Openat(int(directory.Fd()), name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
			flags := 0
			if openErr == nil {
				child := os.NewFile(uintptr(fd), name)
				err := removeChildren(ctx, child)
				child.Close()
				if err != nil {
					return err
				}
				flags = unix.AT_REMOVEDIR
			} else if !errors.Is(openErr, unix.ENOTDIR) && !errors.Is(openErr, unix.ELOOP) && !errors.Is(openErr, unix.ENOENT) {
				return openErr
			}
			if err := mutate(ctx, func() error { return unix.Unlinkat(int(directory.Fd()), name, flags) }); err != nil && !errors.Is(err, unix.ENOENT) {
				return err
			}
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
	}
}
