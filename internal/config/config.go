// Package config loads and validates the operator's server configuration.
// Validation happens before anything is opened, so a mistake is reported as a
// clear message instead of a partially started server.
package config

import (
	"bytes"
	"errors"
	"filecanvas/internal/transport"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"go.yaml.in/yaml/v3"
)

const (
	DefaultListen  = "127.0.0.1:8080"
	DefaultDataDir = ".filecanvas-data"
	// MountMarker must exist at a requireMount source's root. It stops an empty
	// mountpoint from being served in place of the intended share.
	MountMarker = ".filecanvas-source"

	maxFileBytes = 1 << 20

	// DefaultIndexInterval is how often the background worker walks every
	// source looking for changes.
	DefaultIndexInterval = time.Hour
	minIndexInterval     = time.Minute
)

var DefaultAllowedHosts = []string{"localhost", "127.0.0.1", "::1"}

var sourceIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

type Config struct {
	Listen       string
	DataDir      string // absolute
	AllowedHosts []string
	Transport    transport.Config
	AuthKeyFile  string
	Sources      []Source
	Index        Index
}

// Index configures the background worker that keeps pictures and details of
// every source's files ready and notices changes.
type Index struct {
	Enabled  bool
	Interval time.Duration
}

type Source struct {
	ID           string
	Name         string
	Path         string // absolute
	ReadOnly     bool
	RequireMount bool
	// Disabled keeps a source in the config, so boards can say what happened
	// to it, without opening or serving it.
	Disabled bool
}

// file mirrors the YAML document. ReadOnly is a pointer so its default of true
// applies only when the key is absent.
type file struct {
	Listen       string           `yaml:"listen"`
	DataDir      string           `yaml:"dataDir"`
	AllowedHosts []string         `yaml:"allowedHosts"`
	Transport    transport.Config `yaml:"transport"`
	AuthKeyFile  string           `yaml:"authKeyFile"`
	Sources      []sourceFile     `yaml:"sources"`
	Index        indexFile        `yaml:"index"`
}

type indexFile struct {
	Enabled  *bool  `yaml:"enabled"`
	Interval string `yaml:"interval"`
}

type sourceFile struct {
	ID           string `yaml:"id"`
	Name         string `yaml:"name"`
	Path         string `yaml:"path"`
	ReadOnly     *bool  `yaml:"readOnly"`
	RequireMount bool   `yaml:"requireMount"`
	Disabled     bool   `yaml:"disabled"`
}

// Load reads a YAML config file. Relative paths inside it resolve against the
// directory containing the file, so the result does not depend on the
// working directory the server was started from.
func Load(path string) (Config, error) {
	f, err := os.Open(path)
	if err != nil {
		return Config{}, fmt.Errorf("open config: %w", err)
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxFileBytes+1))
	if err != nil {
		return Config{}, fmt.Errorf("read config: %w", err)
	}
	if len(data) > maxFileBytes {
		return Config{}, errors.New("config file is larger than 1 MiB")
	}
	base, err := filepath.Abs(filepath.Dir(path))
	if err != nil {
		return Config{}, fmt.Errorf("resolve config directory: %w", err)
	}
	return Parse(data, base)
}

// Parse decodes and validates a config document. base resolves relative paths.
func Parse(data []byte, base string) (Config, error) {
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	var raw file
	if err := decoder.Decode(&raw); err != nil {
		if errors.Is(err, io.EOF) {
			return Config{}, errors.New("config file is empty")
		}
		return Config{}, fmt.Errorf("config: %w", err)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return Config{}, errors.New("config: expected a single YAML document")
	}
	cfg := Config{
		Listen:       raw.Listen,
		DataDir:      raw.DataDir,
		AllowedHosts: raw.AllowedHosts,
		Transport:    raw.Transport,
		AuthKeyFile:  raw.AuthKeyFile,
		Index:        Index{Enabled: raw.Index.Enabled == nil || *raw.Index.Enabled},
	}
	if raw.Index.Interval != "" {
		interval, err := time.ParseDuration(raw.Index.Interval)
		if err != nil {
			return Config{}, fmt.Errorf("config: index interval %q must be a duration such as 30m or 2h", raw.Index.Interval)
		}
		cfg.Index.Interval = interval
	}
	for _, s := range raw.Sources {
		readOnly := true
		if s.ReadOnly != nil {
			readOnly = *s.ReadOnly
		}
		cfg.Sources = append(cfg.Sources, Source{
			ID: s.ID, Name: s.Name, Path: s.Path,
			ReadOnly: readOnly, RequireMount: s.RequireMount, Disabled: s.Disabled,
		})
	}
	return finish(cfg, base)
}

// ForRoot builds the shortcut configuration used by --root: one read-only
// source with id "files" and default server settings.
func ForRoot(root, workingDirectory string) (Config, error) {
	return finish(Config{
		Sources: []Source{{ID: "files", Name: "Files", Path: root, ReadOnly: true}},
		Index:   Index{Enabled: true},
	}, workingDirectory)
}

func finish(cfg Config, base string) (Config, error) {
	if cfg.Listen == "" {
		cfg.Listen = DefaultListen
	}
	if cfg.DataDir == "" {
		cfg.DataDir = DefaultDataDir
	}
	if cfg.AllowedHosts == nil {
		cfg.AllowedHosts = slices.Clone(DefaultAllowedHosts)
	}
	if cfg.Index.Interval == 0 {
		cfg.Index.Interval = DefaultIndexInterval
	}
	cfg.DataDir = absolute(base, cfg.DataDir)
	if cfg.AuthKeyFile == "" {
		cfg.AuthKeyFile = filepath.Join(cfg.DataDir, "auth.key")
	} else {
		cfg.AuthKeyFile = absolute(base, cfg.AuthKeyFile)
	}
	if cfg.Transport.Certificate != "" {
		cfg.Transport.Certificate = absolute(base, cfg.Transport.Certificate)
	}
	if cfg.Transport.Key != "" {
		cfg.Transport.Key = absolute(base, cfg.Transport.Key)
	}
	for i := range cfg.Sources {
		if cfg.Sources[i].Path != "" {
			cfg.Sources[i].Path = absolute(base, cfg.Sources[i].Path)
		}
	}
	if err := validate(&cfg); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func validate(cfg *Config) error {
	if err := cfg.Transport.Validate(cfg.Listen); err != nil {
		return err
	}
	if len(cfg.AllowedHosts) == 0 {
		return errors.New("config: allowedHosts must list at least one hostname")
	}
	for i, host := range cfg.AllowedHosts {
		host = strings.ToLower(strings.TrimSpace(host))
		if host == "" || strings.ContainsAny(host, " /") || (strings.Contains(host, ":") && net.ParseIP(host) == nil) {
			return fmt.Errorf("config: allowedHosts[%d] %q must be a bare hostname or IP address without a port", i, cfg.AllowedHosts[i])
		}
		cfg.AllowedHosts[i] = host
	}
	if len(cfg.Sources) == 0 {
		return errors.New("config: sources must list at least one source")
	}
	if cfg.Index.Interval < minIndexInterval {
		return fmt.Errorf("config: index interval must be at least %s", minIndexInterval)
	}
	seen := make(map[string]bool)
	for i, s := range cfg.Sources {
		label := fmt.Sprintf("sources[%d]", i)
		if !sourceIDPattern.MatchString(s.ID) {
			return fmt.Errorf("config: %s id %q must match [a-z0-9][a-z0-9-]{0,63}", label, s.ID)
		}
		label = fmt.Sprintf("source %q", s.ID)
		if seen[s.ID] {
			return fmt.Errorf("config: %s is defined more than once", label)
		}
		seen[s.ID] = true
		if name := strings.TrimSpace(s.Name); name == "" || utf8.RuneCountInString(name) > 80 {
			return fmt.Errorf("config: %s name must be 1 to 80 characters", label)
		}
		if s.Path == "" {
			return fmt.Errorf("config: %s path is required", label)
		}
		if within(realPath(cfg.DataDir), realPath(s.Path)) || within(realPath(s.Path), realPath(cfg.DataDir)) {
			return fmt.Errorf("config: dataDir and %s path must not contain one another; keep app state outside sources", label)
		}
		for _, key := range []string{cfg.AuthKeyFile, cfg.Transport.Key} {
			if key != "" && within(realPath(key), realPath(s.Path)) {
				return fmt.Errorf("config: secret key files must be outside source %q", s.ID)
			}
		}
		for j := 0; j < i; j++ {
			other := cfg.Sources[j]
			if (!s.ReadOnly || !other.ReadOnly) && (within(realPath(s.Path), realPath(other.Path)) || within(realPath(other.Path), realPath(s.Path))) {
				return fmt.Errorf("config: writable sources %q and %q must not overlap", s.ID, other.ID)
			}
		}
	}
	return nil
}

func absolute(base, path string) string {
	if !filepath.IsAbs(path) {
		path = filepath.Join(base, path)
	}
	return filepath.Clean(path)
}

// realPath resolves symlinks in the longest existing prefix of path, so a
// not-yet-created data directory is still compared by where it would land.
func realPath(path string) string {
	rest := ""
	for current := path; ; current = filepath.Dir(current) {
		if resolved, err := filepath.EvalSymlinks(current); err == nil {
			return filepath.Join(resolved, rest)
		}
		if parent := filepath.Dir(current); parent == current {
			return path
		}
		rest = filepath.Join(filepath.Base(current), rest)
	}
}

func within(child, parent string) bool {
	relative, err := filepath.Rel(parent, child)
	return err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

func ValidateSecretPath(cfg Config, path string) error {
	resolved, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	for _, source := range cfg.Sources {
		if within(realPath(resolved), realPath(source.Path)) {
			return errors.New("secret output must be outside every source")
		}
	}
	return nil
}
