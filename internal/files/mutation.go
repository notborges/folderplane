package files

import "context"

type mutationKey struct{}

// WithMutationGuard supplies the authority boundary for a multi-step destructive operation.
// Storage calls it immediately around each unlink, rather than holding permission for an entire tree.
func WithMutationGuard(ctx context.Context, guard func(context.Context) (func(), error)) context.Context {
	return context.WithValue(ctx, mutationKey{}, guard)
}

func BeginMutation(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if guard, ok := ctx.Value(mutationKey{}).(func(context.Context) (func(), error)); ok {
		return guard(ctx)
	}
	return func() {}, nil
}
