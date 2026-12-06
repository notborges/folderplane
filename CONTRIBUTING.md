# Contributing to Folderplane

Contribute code and assets you have the right to share. Submit contributions under [Apache-2.0](LICENSE), the project's license.

## Get set up

Follow the [local setup](README.md#run-locally), then read the [architecture guide](docs/architecture.md). Use `examples/library` for browsing and a fresh temporary directory for writable sources. Keep personal files, NAS mounts, accounts, and credentials out of fixtures, screenshots, logs, and issues.

Use the Go version in `go.mod` and the Bun version in `web/package.json`. Run frontend tools through the project's scripts. Preserve `go.sum` and `web/bun.lock`; keep dependency updates separate from unrelated changes.

## Find the code

| Change | Start here |
| --- | --- |
| Folder browsing or source status | `web/src/frames`, `web/src/files`, `internal/sources` |
| File operation or transfer | `web/src/operations`, `internal/operations`, `internal/storage/local` |
| New API behavior | `internal/httpapi`, `web/src/api`, `docs/api.md` |
| Board layout or gestures | `web/src/board` |
| File viewer or preview | `web/src/viewers`, `web/src/thumbnails`, `internal/preview` |
| Appearance | `web/src/styles/tokens.css`, component CSS modules |
| Database schema | `internal/store` and its numbered migrations |

Check the existing feature modules before adding a package or helper. Share code where callers need the same rules. Keep feature-specific choices with their callers.

## Code conventions

- Use descriptive names and short functions with explicit inputs.
- Keep Go interfaces at the consumer. Introduce one for multiple implementations or a useful test boundary.
- Keep disk access in storage. Source access must use the adapter's opened `os.Root`; a cleaned path followed by `os.Open` loses that boundary.
- Use source IDs and source-relative slash-separated paths across the API. Do not send host paths or raw filesystem errors to the browser.
- Keep board geometry in the browser and filesystem actions on the server.
- Validate API responses and saved board documents before rendering them. Render names and file content as text.
- Keep side effects and subscriptions in hooks or stores. Put request handling in `web/src/api` or the feature's API module.
- Use CSS modules and existing design tokens. Keep shared colors, typography, spacing, and motion values in the token file.
- Explain constraints and tradeoffs in comments. Remove comments that restate the code.

File operations need a design for confinement, conflicts, interruption, cancellation, and recovery. Update the [security boundary](docs/security.md) and test those outcomes before expanding writable behavior.

## Verify a change

Add a test when a change exposes an uncovered failure: lost files, unauthorized access, leaked resources, broken recovery, or a critical action. Check existing coverage before adding another test.

```sh
make verify
```

Use the [focused checks](docs/development.md#checks) while working. Test outcomes such as rejecting an escaping path or preserving the original after a failed copy. Skip tests of fixed constants, component structure, and behavior a library already covers.

Use Go's formatter. Run frontend type checking after moving code, and build the frontend after changing imports, assets, or lazy loading. Check changed UI at desktop and narrow widths, with the keyboard as well as a pointer.

The race tests exercise real storage adapters with temporary directories. macOS checks do not verify Linux-specific rename behavior or a real SMB/NFS server. State which platforms and checks you used and which remain untested.

## Issues and pull requests

For a bug, include reproduction steps, expected and actual behavior, the commit, OS/browser versions, and a minimal fixture you can share. Include relevant configuration with private paths and secrets removed. Use [SECURITY.md](SECURITY.md) for security issues.

Keep a pull request to one behavior or a related refactor. Explain the problem, the change, and how you checked it. Update affected API and setup docs. Submit dependency upgrades apart from refactors.

For a design proposal, explain the use case and alternatives before implementing a new storage model, permission system, dependency, or public API.
