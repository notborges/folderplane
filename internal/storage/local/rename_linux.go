package local

import (
	"errors"
	"os"
	"path"
	"syscall"
	"unsafe"
)

const renameNoReplaceFlag = 0x1 // RENAME_NOREPLACE

// renameNoReplace renames without ever replacing what's at to. Both parent
// folders are opened through the root, so neither path can leave it, and the
// kernel's renameat2 refuses an existing target in the same step. Filesystems
// without the flag fall back to checking first, which can lose a race with
// another writer creating the same name in between.
func renameNoReplace(root *os.Root, from, to string) error {
	fromDir, err := openDirectory(root, path.Dir(from))
	if err != nil {
		return err
	}
	defer fromDir.Close()
	toDir, err := openDirectory(root, path.Dir(to))
	if err != nil {
		return err
	}
	defer toDir.Close()
	err = renameat2(int(fromDir.Fd()), path.Base(from), int(toDir.Fd()), path.Base(to), renameNoReplaceFlag)
	if errors.Is(err, syscall.ENOSYS) || errors.Is(err, syscall.EINVAL) {
		// EINVAL is also what moving a folder into itself returns; the plain
		// rename below gives that answer again if so.
		return renameChecked(root, from, to)
	}
	if err != nil {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
	}
	return nil
}

func renameat2(fromDir int, from string, toDir int, to string, flags uint) error {
	fromPtr, err := syscall.BytePtrFromString(from)
	if err != nil {
		return err
	}
	toPtr, err := syscall.BytePtrFromString(to)
	if err != nil {
		return err
	}
	_, _, errno := syscall.Syscall6(sysRenameat2, uintptr(fromDir), uintptr(unsafe.Pointer(fromPtr)),
		uintptr(toDir), uintptr(unsafe.Pointer(toPtr)), uintptr(flags), 0)
	if errno != 0 {
		return errno
	}
	return nil
}
