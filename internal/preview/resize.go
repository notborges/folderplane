package preview

import (
	"context"
	"image"
	"image/color"
)

// fitWithin returns dimensions no larger than size×size that keep the aspect
// ratio. Images are never enlarged.
func fitWithin(width, height, size int) (int, int) {
	if width <= size && height <= size {
		return width, height
	}
	if width >= height {
		return size, max(1, (height*size+width/2)/width)
	}
	return max(1, (width*size+height/2)/height), size
}

// shrink downscales src to width×height (each no larger than the source) by
// averaging every source pixel that falls in a destination pixel's box.
// Transparent areas are composited onto white because JPEG has no alpha.
func shrink(ctx context.Context, src image.Image, width, height int) (*image.RGBA, error) {
	bounds := src.Bounds()
	srcWidth, srcHeight := bounds.Dx(), bounds.Dy()
	read := pixelReader(src)
	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	columnEdges := make([]int, width+1)
	for i := range columnEdges {
		columnEdges[i] = i * srcWidth / width
	}
	sums := make([]uint64, width*4)
	for dy := range height {
		top, bottom := dy*srcHeight/height, (dy+1)*srcHeight/height
		clear(sums)
		for y := top; y < bottom; y++ {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			for dx := range width {
				sum := sums[dx*4 : dx*4+4]
				for x := columnEdges[dx]; x < columnEdges[dx+1]; x++ {
					r, g, b, a := read(bounds.Min.X+x, bounds.Min.Y+y)
					sum[0] += uint64(r)
					sum[1] += uint64(g)
					sum[2] += uint64(b)
					sum[3] += uint64(a)
				}
			}
		}
		for dx := range width {
			count := uint64((bottom - top) * (columnEdges[dx+1] - columnEdges[dx]))
			sum := sums[dx*4 : dx*4+4]
			// Premultiplied color plus white weighted by the missing coverage.
			white := 0xffff - sum[3]/count
			offset := dst.PixOffset(dx, dy)
			for channel := range 3 {
				dst.Pix[offset+channel] = uint8((sum[channel]/count + white) >> 8)
			}
			dst.Pix[offset+3] = 0xff
		}
	}
	return dst, nil
}

// pixelReader returns premultiplied 16-bit RGBA for a pixel. The decoders'
// concrete image types get direct access; image.At allocates per call, which
// is too slow for tens of megapixels.
func pixelReader(src image.Image) func(x, y int) (r, g, b, a uint32) {
	switch m := src.(type) {
	case *image.YCbCr:
		return func(x, y int) (uint32, uint32, uint32, uint32) {
			yi, ci := m.YOffset(x, y), m.COffset(x, y)
			r, g, b := color.YCbCrToRGB(m.Y[yi], m.Cb[ci], m.Cr[ci])
			return uint32(r) * 0x101, uint32(g) * 0x101, uint32(b) * 0x101, 0xffff
		}
	case *image.RGBA:
		return func(x, y int) (uint32, uint32, uint32, uint32) {
			p := m.Pix[m.PixOffset(x, y):]
			return uint32(p[0]) * 0x101, uint32(p[1]) * 0x101, uint32(p[2]) * 0x101, uint32(p[3]) * 0x101
		}
	case *image.NRGBA:
		return func(x, y int) (uint32, uint32, uint32, uint32) {
			p := m.Pix[m.PixOffset(x, y):]
			a := uint32(p[3])
			return uint32(p[0]) * a * 0x101 / 0xff, uint32(p[1]) * a * 0x101 / 0xff, uint32(p[2]) * a * 0x101 / 0xff, a * 0x101
		}
	case *image.Gray:
		return func(x, y int) (uint32, uint32, uint32, uint32) {
			v := uint32(m.Pix[m.PixOffset(x, y)]) * 0x101
			return v, v, v, 0xffff
		}
	case *image.Paletted:
		palette := make([][4]uint32, len(m.Palette))
		for i, c := range m.Palette {
			r, g, b, a := c.RGBA()
			palette[i] = [4]uint32{r, g, b, a}
		}
		return func(x, y int) (uint32, uint32, uint32, uint32) {
			index := int(m.Pix[m.PixOffset(x, y)])
			if index >= len(palette) {
				return 0, 0, 0, 0
			}
			c := palette[index]
			return c[0], c[1], c[2], c[3]
		}
	}
	return func(x, y int) (uint32, uint32, uint32, uint32) { return src.At(x, y).RGBA() }
}

// orient applies an EXIF orientation to src. Orientations 5–8 swap width and
// height.
func orient(src *image.RGBA, orientation int) *image.RGBA {
	if orientation < 2 || orientation > 8 {
		return src
	}
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	outWidth, outHeight := w, h
	if orientation >= 5 {
		outWidth, outHeight = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, outWidth, outHeight))
	for dy := range outHeight {
		for dx := range outWidth {
			var sx, sy int
			switch orientation {
			case 2: // mirrored horizontally
				sx, sy = w-1-dx, dy
			case 3: // rotated 180°
				sx, sy = w-1-dx, h-1-dy
			case 4: // mirrored vertically
				sx, sy = dx, h-1-dy
			case 5: // transposed
				sx, sy = dy, dx
			case 6: // needs 90° clockwise rotation
				sx, sy = dy, h-1-dx
			case 7: // transversed
				sx, sy = w-1-dy, h-1-dx
			case 8: // needs 90° counter-clockwise rotation
				sx, sy = w-1-dy, dx
			}
			copy(dst.Pix[dst.PixOffset(dx, dy):][:4], src.Pix[src.PixOffset(sx, sy):][:4])
		}
	}
	return dst
}
