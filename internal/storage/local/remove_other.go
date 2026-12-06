//go:build !darwin && !linux

package local

import (
	"context"
	"os"
)

func removeTree(context.Context, *os.Root, string) error { return errUnsupportedPlatform }
