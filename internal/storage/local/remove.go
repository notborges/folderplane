package local

import (
	"context"
	"filecanvas/internal/files"
)

func mutate(ctx context.Context, change func() error) error {
	release, err := files.BeginMutation(ctx)
	if err != nil {
		return err
	}
	defer release()
	return change()
}
