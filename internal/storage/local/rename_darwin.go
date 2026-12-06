package local

import "os"

// renameNoReplace checks for an existing target before renaming. macOS has an
// exclusive rename, but not one the standard library can reach; the Mac is
// only a development host, so the race with another writer is accepted here.
func renameNoReplace(root *os.Root, from, to string) error {
	return renameChecked(root, from, to)
}
