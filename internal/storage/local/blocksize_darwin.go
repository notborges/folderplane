package local

import "syscall"

func blockSize(stat *syscall.Statfs_t) uint64 { return uint64(stat.Bsize) }
