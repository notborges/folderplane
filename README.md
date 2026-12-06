<img src="web/src/assets/folderplane.png" width="96" height="96" alt="">

# Folderplane

Folderplane is a self-hosted file manager. Arrange folders, documents, and media on a board, then return to the same layout. Keep your files in their existing folders and use them with other applications.

**AI assistance:** This project uses AI tools for code, design, tests, and documentation.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/workspace-dark.png">
  <img src="docs/screenshots/workspace-light.png" alt="Folderplane workspace with folder thumbnails, image previews, a Markdown checklist, and a note arranged on a board." width="1536">
</picture>

## Features

- **Boards:** movable folder and file frames, notes, groups, pan and zoom, a minimap, and autosaved layouts.
- **Browsing:** multiple sources, list and thumbnail views, filtering, sorting, keyboard navigation, and large folders.
- **Viewers:** images, PDF, text, code, Markdown, audio, and video with sidecar subtitles. Quick Look opens files without adding a frame.
- **File operations:** new folders, rename, copy, paste, duplicate, move, Trash, restore, and undo. Copies and moves between sources run on the server with progress, cancellation, and conflict decisions.
- **Previews:** image thumbnails, audio artwork and metadata, video posters, hover storyboards, and seek previews. A background worker prepares them ahead of time.
- **Accounts:** private boards and transfer jobs, source-level read/write grants, optional authenticator MFA, recovery codes, session controls, and user administration.

**Early alpha.** Start with disposable data; sources default to read-only. Uploads, sharing, and global search are planned. See [security and known limits](docs/security.md).

Select a file and press **Space** to preview it with Quick Look.

![Quick Look displaying a photo with file details and a thumbnail strip.](docs/screenshots/quick-look.png)

Sample imagery: NASA and NASA/Goddard Space Flight Center. See [image credits](THIRD_PARTY_NOTICES.md#screenshot-imagery).

## Run locally

Use Linux or macOS with **Go 1.27.4 or later** and **Bun 1.4.5**. Check [go.mod](go.mod) and [web/package.json](web/package.json) for the build versions. Install FFmpeg 8 or later and a matching ffprobe for video previews and WebP thumbnails. Without them, image thumbnails use JPEG. Your browser determines which video codecs you can play.

The binary, configuration files, and environment variables use the names `filecanvas` and `FILECANVAS_*`.

From the repository root, download the pinned dependencies:

```sh
GOTOOLCHAIN=local go mod download
cd web
bun install --frozen-lockfile --ignore-scripts
cd ..
```

Build the binary and create the first administrator against the sample library:

```sh
make build
./bin/filecanvas users bootstrap --root ./examples/library --username owner --token-file ./.filecanvas-data/activation.txt
```

The command creates the authentication key and writes a single-use activation code to `.filecanvas-data/activation.txt`. The code expires after 30 minutes. Keep it private and out of Git. Stop the server before running account commands.

Start the API against the included sample library:

```sh
make dev
```

In another terminal, start the interface:

```sh
make web-dev
```

Open <http://localhost:5173>, choose **Activate account**, and submit the code with a new password. Vite forwards API requests to `127.0.0.1:8080`. Both servers listen on loopback. `make dev` uses `examples/library` read-only. Admins can open the configured sources within their read-only and availability restrictions. To give a regular user access, open account settings, choose **Users** under **Administration**, and select the user.

For one process serving the built interface and API:

```sh
make build web-build
./bin/filecanvas --root ./examples/library
```

Open <http://localhost:8080>. Run the binary from the repository root so it finds `web/dist`, or pass `--web-dir`.

## Configure sources

Create a gitignored `filecanvas.local.yaml` with a minimal configuration:

```yaml
listen: 127.0.0.1:8080
dataDir: ./.filecanvas-data
sources:
  - id: library
    name: Library
    path: ./examples/library
    readOnly: true
```

Write relative paths from the configuration file's directory. Keep `dataDir` outside your sources. See [filecanvas.example.yaml](filecanvas.example.yaml) for mount markers, disabled sources, and index intervals; replace its example paths before use.

For fresh app state, bootstrap using the same configuration before starting it:

```sh
./bin/filecanvas users bootstrap --config ./filecanvas.local.yaml --username owner --token-file ./.filecanvas-data/activation.txt
./bin/filecanvas --config ./filecanvas.local.yaml
```

You can set the config path with `FILECANVAS_CONFIG`. For one read-only source named `files`, use `--root` or `FILECANVAS_ROOT` instead. Set `FILECANVAS_WEB_DIR` to change the built interface directory.

Use a disposable source to develop file operations with `readOnly: false`. Folderplane stores Trash and staged copies inside writable sources, and app state in `dataDir`. Run one Folderplane instance per writable source: startup removes interrupted copies from its staging directory. Read the [filesystem and recovery limits](docs/security.md#data-changes) before using real data.

You can use HTTP on localhost. LAN HTTP requires `transport.mode: http` and an exact HTTP `origin`; traffic is unencrypted. For HTTPS, use native TLS or a trusted reverse proxy. Native TLS requires TLS 1.3 with hybrid ML-KEM key exchange; see the [browser compatibility limits](docs/security.md#network). If you opt into an HTTP proxy backend, that hop remains unencrypted. See [deployment and account recovery](docs/development.md#accounts-and-recovery).

## Docker

[compose.yaml](compose.yaml) builds the app with FFmpeg, publishes it at `127.0.0.1:8080`, and mounts the sample library read-only. App data lives in a named volume. The container runs as an unprivileged user with a read-only root filesystem and no Linux capabilities.

```sh
docker compose build
docker compose run --rm filecanvas users bootstrap --username owner --token-file /var/lib/filecanvas/activation.txt
docker compose up -d
```

Read the activation code with `docker compose exec filecanvas cat /var/lib/filecanvas/activation.txt`, then activate at <http://localhost:8080>. The first build downloads the pinned images, packages, and modules in [Dockerfile](Dockerfile). See [running and developing](docs/development.md) for source mounts and network configuration.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and code conventions. Run all local checks with:

```sh
make verify
```

This runs Go race tests, vet and formatting checks, TypeScript checking, frontend behavior tests, stylesheet policy checks, and both builds. Install the pinned tools and dependencies before running it.

## Documentation

- [Development](docs/development.md): setup, checks, builds, and data layout.
- [Architecture](docs/architecture.md): module boundaries and feature flows.
- [API](docs/api.md): endpoints, response types, and file operations.
- [Security](docs/security.md): source confinement and recovery limits.

## License

Folderplane uses [Apache-2.0](LICENSE). Contributions use the same license. See [NOTICE](NOTICE) for project attribution and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses.
