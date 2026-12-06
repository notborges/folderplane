// Package subtitles finds the subtitle files that go with a video: files
// beside it that share its name ("Film.srt", "Film.en.forced.srt"), any in
// a folder that holds only that one video, and those in a "Subs" folder
// laid out the way releases ship them.
package subtitles

import (
	"context"
	"errors"
	"path"
	"slices"
	"strings"

	"filecanvas/internal/files"
)

// Lister reads folders; the files library is one.
type Lister interface {
	ReadDirectory(ctx context.Context, sourceID, path, cursor string, limit int) (files.Directory, error)
}

// Subtitle is one subtitle file for a video.
type Subtitle struct {
	Path string `json:"path"`
	Name string `json:"name"`
	// Tags are what the name adds to the video's, such as "en" or
	// "pt-BR.forced"; for a file named otherwise, its name without the
	// extension.
	Tags   string `json:"tags"`
	Format string `json:"format"` // srt or vtt
}

var formats = map[string]string{".srt": "srt", ".vtt": "vtt"}

var videoExtensions = map[string]bool{
	".mp4": true, ".m4v": true, ".mov": true, ".mkv": true, ".webm": true,
	".avi": true, ".wmv": true, ".mpg": true, ".mpeg": true,
}

const (
	pageSize = 1000
	// A folder this large is not a film's folder; stop rather than list it all.
	maxListed = 20_000
	maxFound  = 50
)

// ErrNotVideo means subtitles were asked for a file that isn't a video.
var ErrNotVideo = errors.New("not a video")

// Find returns the subtitle files for the video at videoPath, sorted by tags.
func Find(ctx context.Context, lister Lister, sourceID, videoPath string) ([]Subtitle, error) {
	if !videoExtensions[strings.ToLower(path.Ext(videoPath))] {
		return nil, ErrNotVideo
	}
	folder := path.Dir(videoPath)
	if folder == "." {
		folder = ""
	}
	entries, err := list(ctx, lister, sourceID, folder)
	if err != nil {
		return nil, err
	}
	base := strings.TrimSuffix(path.Base(videoPath), path.Ext(videoPath))
	videos := 0
	var subsFolder string
	for _, entry := range entries {
		switch {
		case entry.Kind == files.FileKind && videoExtensions[strings.ToLower(path.Ext(entry.Name))]:
			videos++
		case entry.Kind == files.DirectoryKind && (strings.EqualFold(entry.Name, "subs") || strings.EqualFold(entry.Name, "subtitles")):
			subsFolder = entry.Path
		}
	}
	onlyVideo := videos == 1

	var found []Subtitle
	add := func(entry files.Entry, anyName bool) {
		format, ok := formats[strings.ToLower(path.Ext(entry.Name))]
		if !ok || entry.Kind != files.FileKind || len(found) >= maxFound {
			return
		}
		stem := strings.TrimSuffix(entry.Name, path.Ext(entry.Name))
		tags, matches := tagsAfter(stem, base)
		if !matches {
			if !anyName {
				return
			}
			tags = stem
		}
		found = append(found, Subtitle{Path: entry.Path, Name: entry.Name, Tags: tags, Format: format})
	}
	for _, entry := range entries {
		add(entry, onlyVideo)
	}

	if subsFolder != "" {
		inside, err := list(ctx, lister, sourceID, subsFolder)
		if err != nil && !skippable(err) {
			return nil, err
		}
		var episodeFolder string
		for _, entry := range inside {
			add(entry, onlyVideo)
			if entry.Kind == files.DirectoryKind && strings.EqualFold(entry.Name, base) {
				episodeFolder = entry.Path
			}
		}
		// A series release keeps each episode's subtitles in Subs/<episode>/.
		if episodeFolder != "" {
			episode, err := list(ctx, lister, sourceID, episodeFolder)
			if err != nil && !skippable(err) {
				return nil, err
			}
			for _, entry := range episode {
				add(entry, true)
			}
		}
	}
	slices.SortStableFunc(found, func(a, b Subtitle) int { return strings.Compare(strings.ToLower(a.Tags), strings.ToLower(b.Tags)) })
	return found, nil
}

// tagsAfter reports whether stem is the video's name, alone or followed by
// tags after a dot, ignoring case.
func tagsAfter(stem, base string) (string, bool) {
	if strings.EqualFold(stem, base) {
		return "", true
	}
	if len(stem) > len(base)+1 && strings.EqualFold(stem[:len(base)], base) && stem[len(base)] == '.' {
		return stem[len(base)+1:], true
	}
	return "", false
}

func list(ctx context.Context, lister Lister, sourceID, folder string) ([]files.Entry, error) {
	var entries []files.Entry
	cursor := ""
	for len(entries) < maxListed {
		page, err := lister.ReadDirectory(ctx, sourceID, folder, cursor, pageSize)
		if err != nil {
			return entries, err
		}
		entries = append(entries, page.Entries...)
		if page.NextCursor == nil {
			break
		}
		cursor = *page.NextCursor
	}
	return entries, nil
}

// skippable errors from a Subs folder leave what was found beside the video.
func skippable(err error) bool {
	return errors.Is(err, files.ErrNotFound) || errors.Is(err, files.ErrAccessDenied) ||
		errors.Is(err, files.ErrNotDirectory) || errors.Is(err, files.ErrTooManyEntries)
}
