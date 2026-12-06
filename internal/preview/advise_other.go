//go:build !(linux && (amd64 || arm64))

package preview

import "os"

func adviseRandom(*os.File) {}
