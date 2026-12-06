package preview

import (
	"context"
	"image"
	"io"
	"path"
	"strings"

	"filecanvas/internal/files"
)

// ImageDetails describes a picture for its info panel. Width and height are
// as displayed, after EXIF rotation.
type ImageDetails struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Format string `json:"format"`
	Exif
}

func (s *Service) ImageDetails(ctx context.Context, sourceID, filePath string) (ImageDetails, error) {
	if !thumbnailExtensions[strings.ToLower(path.Ext(filePath))] {
		return ImageDetails{}, ErrUnsupportedType
	}
	file, err := s.files.OpenFile(ctx, sourceID, filePath)
	if err != nil {
		return ImageDetails{}, err
	}
	defer file.Content.Close()
	return cachedDetails(ctx, s, "image", sourceID, filePath, file, func() (ImageDetails, error) {
		return readImageDetails(file)
	})
}

func readImageDetails(file files.File) (ImageDetails, error) {
	config, format, err := image.DecodeConfig(file.Content)
	if err != nil {
		return ImageDetails{}, ErrInvalidImage
	}
	details := ImageDetails{Width: config.Width, Height: config.Height, Format: strings.ToUpper(format)}
	if format != "jpeg" {
		return details, nil
	}
	if _, err := file.Content.Seek(0, io.SeekStart); err != nil {
		return ImageDetails{}, err
	}
	if tiff := jpegExif(file.Content); tiff != nil {
		details.Exif = parseExif(tiff)
	}
	// Orientations 5–8 turn the picture a quarter, swapping its sides.
	if details.Orientation >= 5 {
		details.Width, details.Height = details.Height, details.Width
	}
	return details, nil
}
