# Third-party dependencies

Build Folderplane with the versions in `go.mod`, `go.sum`, `web/package.json`, and `web/bun.lock`. Each dependency keeps its own copyright and license terms.

The tables below list the runtime dependencies and their licenses. Before distributing a binary or container, include the required license texts and attribution from those exact versions. The current build does not assemble or package that bundle.

## Frontend runtime

| Package | Version | Upstream license |
| --- | --- | --- |
| React | 19.3.1 | [MIT](https://github.com/facebook/react/blob/main/LICENSE) |
| React DOM | 19.3.1 | [MIT](https://github.com/facebook/react/blob/main/LICENSE) |
| Scheduler, through React DOM | 0.28.0 | [MIT](https://github.com/facebook/react/blob/main/LICENSE) |
| PDF.js (`pdfjs-dist`) | 6.5.438 | [Apache-2.0](https://github.com/mozilla/pdf.js/blob/master/LICENSE) |
| QR Code Generator (`qrcode-generator`) | 2.0.4 | [MIT](https://github.com/kazuhikoarase/qrcode-generator/blob/master/LICENSE) |

The installed PDF.js package also carries notices for its CMaps, fonts, ICC profiles, and WASM components. Preserve the applicable notices if those assets enter a distribution. The current frontend loads the PDF.js module and worker; it does not copy the whole package to `web/dist`.

Check the installed license files for Vite, TypeScript, the React Vite plugin, React type packages, and their dependencies. Retain the required notices for any code or assets they include in build output.

## Go modules

The direct runtime dependencies are YAML, SQLite, Argon2id, and Unicode normalization. The pinned runtime module graph includes:

| Module | Version | License summary |
| --- | --- | --- |
| `go.yaml.in/yaml/v3` | v3.0.6 | MIT and Apache notices; retain its `LICENSE` and `NOTICE` |
| `golang.org/x/crypto` | v0.60.0 | BSD-3-Clause |
| `golang.org/x/text` | v0.44.0 | BSD-3-Clause |
| `modernc.org/sqlite` | v1.64.0 | BSD-3-Clause wrapper, SQLite public-domain dedication, and bundled third-party notices |
| `github.com/dustin/go-humanize` | v1.1.0 | MIT |
| `github.com/google/uuid` | v1.6.0 | BSD-3-Clause |
| `github.com/mattn/go-isatty` | v0.0.24 | MIT |
| `github.com/ncruces/go-strftime` | v1.2.0 | MIT |
| `github.com/remyoudompheng/bigfft` | v0.0.0-20230129092748-24d4a6f8daec | BSD-3-Clause |
| `golang.org/x/sys` | v0.50.0 | BSD-3-Clause |
| `modernc.org/libc` | v1.80.1 | BSD-3-Clause and bundled third-party notices |
| `modernc.org/mathutil` | v1.7.1 | BSD-3-Clause |
| `modernc.org/memory` | v1.13.1 | BSD-3-Clause and component notices |

Read the exact files in each downloaded module directory, available through `GOTOOLCHAIN=local GOPROXY=off go list -m -json all`. In particular, retain `modernc.org/sqlite` and `modernc.org/libc`'s `LICENSE-3RD-PARTY.md` files and the applicable additional license files. Include the Go runtime's license when distributing a compiled server.

## Container and media tools

The Dockerfile adds Alpine packages and FFmpeg. Folderplane invokes FFmpeg as a separate process. FFmpeg licensing depends on the configured build and its libraries; review the [upstream licensing guidance](https://ffmpeg.org/legal.html) and the exact Alpine package before redistributing an image. Folderplane's own license does not relicense FFmpeg or container packages.

## Maintaining this inventory

For a dependency update, check the package's version, license files, bundled code, and notices. Update these tables with the lockfiles. For a binary or container release, collect the required texts from those packages and check that the artifact includes them. The Dockerfile does not package these texts.

Keep demo assets original or redistributable with documented permission. The committed sample library contains text fixtures; do not add personal media or acceptance screenshots whose assets you cannot license.
