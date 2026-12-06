//go:build darwin || linux

package local

import (
	"os"
	"syscall"
)

func openDirectory(root *os.Root, name string) (*os.File, error) {
	// Preserve os.Root confinement while requiring a directory at open time.
	return root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_DIRECTORY, 0)
}

// O_NONBLOCK keeps a FIFO swapped in after Stat from blocking the open; it has
// no effect on reads from regular files.
func openForReading(root *os.Root, name string) (*os.File, error) {
	return root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
}

// Usage reports available and total bytes of the filesystem holding the root.
func (b *Browser) Usage() (free, total uint64, err error) {
	directory, err := openDirectory(b.root, ".")
	if err != nil {
		return 0, 0, err
	}
	defer directory.Close()
	var stat syscall.Statfs_t
	if err := syscall.Fstatfs(int(directory.Fd()), &stat); err != nil {
		return 0, 0, err
	}
	size := blockSize(&stat)
	return stat.Bavail * size, stat.Blocks * size, nil
}
