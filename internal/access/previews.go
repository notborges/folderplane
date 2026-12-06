package access

import (
	"context"

	"filecanvas/internal/auth"
	"filecanvas/internal/preview"
)

type Previews struct {
	base *preview.Service
	auth *auth.Service
}

func NewPreviews(base *preview.Service, accounts *auth.Service) *Previews {
	return &Previews{base: base, auth: accounts}
}

func readPreview[T any](ctx context.Context, accounts *auth.Service, source string, read func() (T, error)) (T, error) {
	var zero T
	if err := accounts.Check(ctx, source, false); err != nil {
		return zero, err
	}
	value, err := read()
	if err == nil {
		err = accounts.Check(ctx, source, false)
	}
	if err != nil {
		return zero, err
	}
	return value, nil
}

func (p *Previews) Text(ctx context.Context, source, path string, offset int64, limit int) (preview.Text, error) {
	return readPreview(ctx, p.auth, source, func() (preview.Text, error) { return p.base.Text(ctx, source, path, offset, limit) })
}
func (p *Previews) ImageDetails(ctx context.Context, source, path string) (preview.ImageDetails, error) {
	return readPreview(ctx, p.auth, source, func() (preview.ImageDetails, error) { return p.base.ImageDetails(ctx, source, path) })
}
func (p *Previews) Thumbnail(ctx context.Context, source, path string, size int) (preview.Thumbnail, error) {
	return readPreview(ctx, p.auth, source, func() (preview.Thumbnail, error) { return p.base.Thumbnail(ctx, source, path, size) })
}
func (p *Previews) Audio(ctx context.Context, source, path string) (preview.AudioMetadata, error) {
	return readPreview(ctx, p.auth, source, func() (preview.AudioMetadata, error) { return p.base.Audio(ctx, source, path) })
}
func (p *Previews) Artwork(ctx context.Context, source, path string, size int) (preview.Thumbnail, error) {
	return readPreview(ctx, p.auth, source, func() (preview.Thumbnail, error) { return p.base.Artwork(ctx, source, path, size) })
}
func (p *Previews) Video(ctx context.Context, source, path string) (preview.VideoInfo, error) {
	return readPreview(ctx, p.auth, source, func() (preview.VideoInfo, error) { return p.base.Video(ctx, source, path) })
}
func (p *Previews) Storyboard(ctx context.Context, source, path string, size int) (preview.Thumbnail, error) {
	return readPreview(ctx, p.auth, source, func() (preview.Thumbnail, error) { return p.base.Storyboard(ctx, source, path, size) })
}
func (p *Previews) SeekPreview(ctx context.Context, source, path string, size, part int) (preview.Thumbnail, error) {
	return readPreview(ctx, p.auth, source, func() (preview.Thumbnail, error) { return p.base.SeekPreview(ctx, source, path, size, part) })
}
