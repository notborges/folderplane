package preview

import (
	"bytes"
	"context"
	"fmt"

	"filecanvas/internal/files"
	"filecanvas/internal/preview/audio"
)

type AudioMetadata = audio.Metadata

func (s *Service) Audio(ctx context.Context, sourceID, filePath string) (AudioMetadata, error) {
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return AudioMetadata{}, err
	}
	defer file.Content.Close()
	return cachedDetails(ctx, s, "audio", sourceID, filePath, file, func() (AudioMetadata, error) {
		slots := s.slots
		if isBackground(ctx) {
			slots = s.backgroundSlots
		}
		if err := acquire(ctx, slots); err != nil {
			return AudioMetadata{}, err
		}
		defer release(slots)
		metadata, _, err := readAudio(ctx, file)
		return metadata, err
	})
}

func (s *Service) Artwork(ctx context.Context, sourceID, filePath string, size int) (Thumbnail, error) {
	if size != 256 && size != 512 {
		return Thumbnail{}, fmt.Errorf("unsupported artwork size %d", size)
	}
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return Thumbnail{}, err
	}
	defer file.Content.Close()
	key := cacheKey(sourceID, filePath, size, file, variant+"-artwork-"+s.format.name)
	return s.cachedImage(ctx, key, sourceID, filePath, file.ModTime, s.slots, func() ([]byte, error) {
		_, cover, err := readAudio(ctx, file)
		if err != nil {
			return nil, err
		}
		if cover == nil {
			return nil, ErrNoArtwork
		}
		return s.render(ctx, bytes.NewReader(cover), size)
	})
}

func readAudio(ctx context.Context, file files.File) (AudioMetadata, []byte, error) {
	metadata, cover, err := audio.Read(ctx, file.Content, file.Size)
	switch err {
	case audio.ErrUnsupported:
		err = ErrUnsupportedType
	case audio.ErrInvalid:
		err = ErrInvalidAudio
	case audio.ErrTooLarge:
		err = ErrTooLarge
	}
	return metadata, cover, err
}
