# Running and developing Folderplane

## Tools and dependencies

Install the Go toolchain in `go.mod` and the Bun version in `web/package.json` on Linux or macOS. The Makefile sets `GOTOOLCHAIN=local` and `GOPROXY=off`. Missing tools or modules cause checks to fail; install them before running the checks.

Download the pinned Go modules with `GOTOOLCHAIN=local go mod download`, then verify them with `GOTOOLCHAIN=local GOPROXY=off go mod verify`. In `web`, run `bun install --frozen-lockfile --ignore-scripts`. The frontend builds without dependency lifecycle scripts.

The frontend build uses the installed Vite and TypeScript binaries. For video metadata, previews, and WebP encoding, put FFmpeg 8 or later and a matching ffprobe on the server's `PATH`. Without them, the server uses JPEG image thumbnails and omits video previews.

## Development servers

From the repository root:

```sh
make build
./bin/filecanvas users bootstrap --root ./examples/library --username owner --token-file ./.filecanvas-data/activation.txt
make dev
```

In another terminal:

```sh
make web-dev
```

Open <http://localhost:5173>, choose **Activate account**, and submit the code from the private activation file with a new password. The API listens at `127.0.0.1:8080`; Vite proxies `/api` there. If you change the API address, update `web/vite.config.ts` to match. `make dev` uses the included read-only fixture. Pass `--config` to run a custom configuration. Bootstrap fresh app state before starting the server; stop it before running account commands.

Restart the server after rebuilding its binary. It serves changes to `web/dist` without a restart. If `/api/v1/auth/context` returns a plain-text 404, check the running process and API address: you may have a new interface with an old backend.

To keep development independent of local settings, run the API with an explicit fixture:

```sh
GOTOOLCHAIN=local GOPROXY=off go run ./cmd/filecanvas --root ./examples/library
```

The `--root` shortcut exposes that directory read-only as source `files`. A configuration file can assign other source IDs. Saved boards refer to those IDs, so switching IDs can leave an old board showing an unconfigured source.

## Writable test fixtures

Create a temporary source and state directory to test writes:

```sh
fixture_dir=$(mktemp -d)
mkdir -p "$fixture_dir/library/Inbox" "$fixture_dir/library/Archive"
printf 'Example file\n' > "$fixture_dir/library/Inbox/hello.txt"
cat > "$fixture_dir/filecanvas.yaml" <<'YAML'
listen: 127.0.0.1:8080
dataDir: ./state
sources:
  - id: fixture
    name: Test library
    path: ./library
    readOnly: false
YAML
./bin/filecanvas users bootstrap --config "$fixture_dir/filecanvas.yaml" --username owner --token-file "$fixture_dir/activation.txt"
GOTOOLCHAIN=local GOPROXY=off go run ./cmd/filecanvas --config "$fixture_dir/filecanvas.yaml"
```

Use this fixture to check rename, copy, conflicts, Trash, restore, and undo. Keep it until you stop the server and inspect the results. Add a second source beside `library` to test cross-source moves. Go tests create and clean up their own temporary fixtures.

## Checks

`make verify` runs the following checks and builds without installing dependencies:

| Command | What it checks |
| --- | --- |
| `make test` | Go tests with the race detector |
| `make check` | Go vet and formatting |
| `make web-check` | Strict TypeScript and stylesheet-token lint |
| `make web-test` | Frontend behavior tests with Bun |
| `make build` | Go binary at `bin/filecanvas` |
| `make web-build` | Production frontend at `web/dist` |

For a focused server test, keep toolchain and dependency downloads off:

```sh
GOTOOLCHAIN=local GOPROXY=off go test -race ./internal/operations ./internal/httpapi
```

For one frontend test file:

```sh
cd web
bun test ./tests/operations.test.ts
```

The frontend tests cover pure logic and API parsing. Check focus, drag and drop, playback, and responsive layout in a browser when changing those behaviors.

## Build and run

```sh
make build web-build
./bin/filecanvas --config ./filecanvas.local.yaml
```

Run from the repository root to serve `web/dist`, or set `--web-dir /path/to/dist` or `FILECANVAS_WEB_DIR`. Without `index.html`, the server serves the API alone. Check `/healthz` for process health and `/api/v1/sources` for source availability.

Send SIGINT or SIGTERM to stop the server. It stops HTTP service and background work and closes the source handles and databases. Transfer jobs live in memory: a restart loses their progress and decisions, and the next startup clears abandoned staged copies in writable sources.

## Data layout

| Data | Location | Recovery |
| --- | --- | --- |
| Accounts, sessions, grants, audit, boards | `dataDir/filecanvas.db` | Back up the database while the server is stopped |
| Factor encryption key | `authKeyFile`, default `dataDir/auth.key` | Keep a private copy that matches the database backup |
| File index | `dataDir/derived/<generation>/index.db` | Rebuilt by the worker |
| Generated previews | `dataDir/derived/<generation>/thumbnails/` | Regenerated from source files |
| Trashed originals | `.filecanvas-trash/` inside each writable source | Restore through Folderplane; preserve its metadata records |
| Incomplete copies | `.filecanvas-stage/` inside each writable source | Startup cleanup removes abandoned stages |
| Harmless browser preferences | Browser storage | Themes, date formatting, and player preferences; private board/source snapshots are not persisted |

Do not overlap the data directory with a source. Stop Folderplane before copying or removing its SQLite databases. Preserve source files and Trash alongside any app-state backup; the board database does not contain file contents.

Rebinding or reintroducing a source ID selects a new cache generation and clears its grants. Stop the server to remove unused generations; they contain private data. Check the new folder before assigning its grants again.

## Container evaluation

Follow the README to build the sample Compose setup, bootstrap the owner, and start the service. Your first build downloads the images and packages in `Dockerfile`. Read the activation code from `/var/lib/filecanvas/activation.txt` in the private named volume.

A read-only source needs both `readOnly: true` in the configuration and a read-only bind mount for defense in depth. Writable sources require a writable mount and `readOnly: false`. Container UID/GID `10001:10001` needs the corresponding host filesystem permissions; avoid broad permission changes to make a mount work.

The named `filecanvas-data` volume holds app state. `docker compose down` retains it; `docker compose down --volumes` deletes it. Keep the port on loopback until you configure network access. Use mode 0700 for the state directory and assign it to the container user. Sign-in remains required in HTTP mode. Set `allowedHosts` to restrict accepted HTTP hostnames.

## Accounts and recovery

Use the same `--config` or `--root` arguments for account commands and the server. Pass usernames and output paths to account commands; keep passwords and tokens out of command arguments. Admins can access the configured sources within their read-only and availability restrictions. Assign regular users source access from **Administration → Users**. MFA starts optional; enroll your own authenticator before requiring MFA for admins or all users.

With the server stopped, issue a replacement activation credential for a known account:

```sh
./bin/filecanvas users recover --config ./filecanvas.local.yaml --username owner --token-file /private/new-activation.txt
```

Recovery revokes that account's sessions and authenticators while preserving its boards and source files. The private output path must be new and outside sources. Re-enable the account through activation with a new password and any required MFA. The server holds an exclusive state lock so an operator command cannot race it.

Keep a private copy of the factor key that matches each database backup. The server refuses to start with a missing or wrong key. After restoring a database and its key, invalidate restored credentials before starting:

```sh
./bin/filecanvas users invalidate-restored --config ./filecanvas.local.yaml
```

This invalidates sessions, activation/challenge credentials and recovery codes. Pending accounts need replacement activation credentials, and MFA users should generate new recovery codes after login.

Rotate the wrapping key while retaining old keys for retained backups:

```sh
./bin/filecanvas users rotate-key --config ./filecanvas.local.yaml --new-key-file /private/auth-v2.key
```

The command writes the new key, then rewraps factors and revokes sessions in one transaction. Set `authKeyFile` to the new file before restarting. Keep both key files if rotation is interrupted; the database key fingerprint identifies a mismatch. Rotation preserves authenticator seeds, so replace an authenticator if someone has copied its seed.

If you lose the key, run `users recover-key --config ./filecanvas.local.yaml --new-key-file /private/replacement.key --confirm-key-loss`. This revokes old factors, codes, and sessions. Users who had MFA must verify their password and enroll a replacement. Preserve source files and existing backups.

## Transport configuration

Use a loopback IP for local HTTP. To serve HTTP on a LAN:

```yaml
listen: 0.0.0.0:8080
allowedHosts: [files.example]
transport:
  mode: http
  origin: http://files.example:8080
```

LAN HTTP leaves traffic unencrypted. For native HTTPS, set `mode: https`, an exact HTTPS `origin`, and `certificate`/`key` paths. You supply the certificate and private key. The server requires TLS 1.3 and hybrid ML-KEM exchange.

A local HTTPS proxy can terminate TLS and connect to a loopback-only backend:

```yaml
listen: 127.0.0.1:8080
allowedHosts: [files.example]
transport:
  mode: proxy
  origin: https://files.example
  trustedProxies: [127.0.0.1/32]
```

The proxy preserves the external Host, replaces client forwarding headers, and sets `X-Forwarded-Proto: https`. Folderplane accepts these only from the configured proxy peers and uses Secure, host-only session cookies for the public HTTPS origin. Changing origin or transport requires a new login.

For a proxy on another private host or Docker network, backend TLS with `certificate` and `key` encrypts that hop. To retain a private HTTP backend, opt in with `allowHTTPBackend: true`:

```yaml
listen: 0.0.0.0:8080
allowedHosts: [files.example]
transport:
  mode: proxy
  origin: https://files.example
  trustedProxies: [192.168.20.2/32]
  allowHTTPBackend: true
```

Use the proxy's backend-facing address and the narrowest CIDR. The server accepts loopback, RFC 1918 IPv4, and IPv6 ULA ranges; it rejects ranges that extend into public addresses. Restrict backend access to the proxy. This example leaves the backend hop unencrypted.

The interface's HTTPS status describes the browser connection. Verify key exchange, certificate support, and each network hop before making a post-quantum protection claim. See [the security guide](security.md#network).

## CI and test scope

The [Checks workflow](../.github/workflows/ci.yml) runs Go race tests, vet, formatting, and the server build on Ubuntu 26.04 and macOS 15. It runs frontend types, style lint, behavior tests, and the production build once on Linux. Actions are pinned by commit; Go and Bun versions come from their manifests. Frontend installation uses the frozen lockfile with lifecycle scripts disabled.

The Linux server job also installs the pinned govulncheck 1.10.0 tool into the runner's temporary directory and checks for reachable known Go vulnerabilities. The frontend job runs `bun audit`. Both checks use current advisory data, so a new advisory can fail CI without a source change.

The Linux job installs Ubuntu's FFmpeg package `7:8.0.1-3ubuntu2`, including ffprobe, from the signed official archive over HTTPS. Package maintainer scripts run on the runner. Ubuntu 24.04's older FFmpeg lacks the seekable `fd` protocol the preview service needs.

`FILECANVAS_REQUIRE_MEDIA_TOOLS=1` makes the media tests fail if FFmpeg or ffprobe is missing; the Linux job sets it. Normal local runs may skip tool-dependent tests when those tools are absent, while the no-FFmpeg fallback has its own test. CI does not install or launch a browser.

Follow the [test guidance](../CONTRIBUTING.md#verify-a-change). Run stylesheet rules with `bun run lint:styles`.
