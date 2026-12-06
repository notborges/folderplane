# Security boundary

Folderplane requires an account and checks source permissions, board ownership, and transfer ownership. You must trust the server operator and host. Anyone who controls the process, filesystem, database, or HTTPS proxy can access the data they handle.

## Accounts and sessions

Create the first admin with a local command while the server is stopped. Use its private activation code to set a password. Folderplane has no public signup or first-visitor ownership.

Passwords use salted Argon2id with 64 MiB of memory, three passes, and one lane. The server applies NFC normalization, accepts 15–128 characters, and rejects a small list of common passwords. It limits hash concurrency and authentication attempts. It does not query an online breach-password service.

You can enroll an authenticator under account settings. Once enrolled, you must use it to sign in. Admins can require MFA for administrators or all users. TOTP uses SHA-256 and 30-second periods; the server consumes counters in a transaction to prevent replay. Recovery codes require the password, work once, and force authenticator replacement before file access. The server stores hashed recovery codes and encrypted authenticator seeds. A separate private 32-byte key protects the seeds. See [account and key recovery](development.md#accounts-and-recovery) if you lose that key or suspect someone has copied it.

A full session expires after seven days without use. API activity extends its deadline; foreground interaction and media playback renew its browser cookie at most once per minute. Context checks, source-status polling, transfer-list polling, and an idle open tab leave the deadline unchanged. Partial sign-in and enrollment sessions expire after five minutes. Sensitive account changes, admin changes, and permanent deletion require password/MFA verification within five minutes. Activity renewal leaves that verification time unchanged.

Session tokens contain 256 random bits. The server stores their digests in SQLite and binds sessions to the application origin. HTTPS cookies use `Secure`, `HttpOnly`, `SameSite=Strict`, and a host-only scope. HTTP modes use a distinct HttpOnly/SameSite cookie and leave traffic unencrypted. Unsafe requests require a session-bound CSRF header and pass origin/fetch-metadata checks.

Regular users need a grant to see a source. Read access covers metadata, previews, ranges, and downloads. Write access permits changes and access to the source's shared Trash, within its configured read-only restrictions. Admins can access the configured sources within those restrictions and manage accounts, recovery, and grants. Grants saved for an admin take effect if you change the account to a regular user. Rebinding a source root clears its grants. Disabled and unavailable sources refuse file access.

The server derives board and job ownership from the session. Clients cannot choose another owner. Revoking access cancels associated active work. Short filesystem commits serialize against permission changes; recursive permanent deletion rechecks authority around each unlink. Revocation cannot recall completed OS operations or bytes a client has received. Session expiry and sign-out stop unfinished jobs; closing a tab leaves them running.

Preview caches require the same access checks as source files. The browser stores preferences such as theme and date formatting, but does not persist board snapshots, source listings, or per-file playback history.

## Filesystem

Configure each source in the server's YAML file. The storage adapter opens it through `os.OpenRoot` and uses that handle for reads, metadata, and writes. Startup resolves symlinks and rejects a data directory that overlaps a source. The API rejects parent traversal, absolute paths, backslashes, and NUL bytes. Outward-pointing symlinks cannot expose files or previews. Responses omit symlink targets and host paths. File opens reject directories and special files without waiting on FIFOs.

Set `requireMount: true` to require a `.filecanvas-source` marker at the source root. This prevents serving an empty mountpoint when a share is absent. You must trust the storage behind the marker; the marker does not authenticate it.

Give the app access to the directories you intend to share. Use read-only mounts for browsing, and keep credentials and system directories outside sources. Root confinement still permits access to files and nested mounts within a source; it is not an OS sandbox.

## Network

The server defaults to HTTP at `127.0.0.1:8080`. To expose HTTP beyond loopback, set `transport.mode: http` and an exact HTTP origin. Passwords, session tokens, enrollment secrets, and files travel unencrypted over that connection. The supplied Compose and Vite setups bind host ports to loopback.

The API requires sign-in. It rejects unknown HTTP hosts, marks private responses `no-store`, and supplies no permissive CORS policy.

For native HTTPS, the server requires TLS 1.3 and the hybrid `X25519MLKEM768` exchange. Peers without that exchange cannot connect. The server disables TLS session tickets and uses Go's certificate validation.

For a reverse proxy, configure trusted peer CIDRs. The proxy must preserve the public Host, replace client forwarding headers, and terminate browser HTTPS. Folderplane binds sessions to that HTTPS origin and sets Secure cookies. Plaintext backend connections default to loopback. `allowHTTPBackend: true` permits trusted RFC 1918 IPv4 or IPv6 ULA ranges over a private network. That hop remains unencrypted; restrict it to the proxy. Use backend TLS to encrypt network hops.

The interface's HTTPS status describes the browser connection. Proxy configuration cannot establish which key exchange the browser negotiated. Go clients can use a hybrid handshake with an ML-DSA certificate chain. Browser compatibility with that chain remains unverified; configure a certificate chain and trust store your clients support. Hybrid key exchange addresses passive collection for later decryption. A claim of post-quantum authentication also requires verified signatures and trust paths.

## Serving file content

The server serves an allowlist of raster images, audio, video, and WebVTT inline. It chooses the type from the extension and sends `nosniff`. HTML, SVG, XML, scripts, and other unlisted types download as `application/octet-stream` attachments. PDF retains `application/pdf` as an attachment so the interface can fetch it for PDF.js.

Byte responses carry `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`. Text previews use bounded JSON that the interface renders as text. Go's image decoders enforce size, pixel, and concurrency limits; the server re-encodes thumbnails without source metadata.

## FFmpeg

If you install FFmpeg, the server runs `ffprobe` and `ffmpeg` as child processes to inspect videos, extract frames, and encode WebP. These decoders process untrusted files:

- The server opens a file through the source root and passes its descriptor as fd 3. It gives FFmpeg no source path.
- `-protocol_whitelist fd`, or `pipe` for encoding, blocks references inside a media file from opening other files or network connections.
- Each run has an empty environment, capped output, raised niceness, and a concurrency limit. Timeouts allow 20 seconds for probes and 45 seconds for frames. Cancelling a request kills its child.
- In the container, FFmpeg runs under the app's unprivileged user with a read-only root filesystem and no capabilities. The app writes derivatives to its private cache.

Keep FFmpeg current to receive decoder fixes.

## Background worker

The worker walks configured sources on a schedule and prepares previews for new or changed media. It uses the same storage adapter as requests and skips symlinks. It writes paths, sizes, timestamps, media metadata, and previews under `dataDir/derived/<generation>/`. You can remove these caches while the server is stopped; the worker rebuilds them.

Rebinding or reintroducing a source ID changes its generation and clears its grants. Old generations remain private until you remove them. Protect the data directory as you protect the sources: the index includes filenames across configured sources. Set `index.enabled: false` to disable the worker.

## Data changes

Sources start read-only. To permit writes, set `readOnly: false` and grant the account write access. Copying needs read access at the origin and write access at the destination. Moving needs write access at both. Writers share a source's Trash. The app has no upload, extraction, or terminal feature.

- The storage adapter validates paths and new names, then performs changes through the source's opened root. It refuses to move or trash the source root, mount marker, or reserved recovery directories. Moving a symlink moves the link itself.
- Direct moves and restores refuse existing destinations. On Linux, rename opens both parent folders through the root and calls `renameat2` with `RENAME_NOREPLACE`. Local filesystems such as ext4, btrfs, and ZFS 2.2+ can enforce that check in the rename. Filesystems without the flag use a separate existence check, leaving a race with other writers. **On SMB/CIFS, the kernel checks the name before sending a rename that permits replacement. Another device can create the same name between those steps and lose that file.** The macOS adapter also uses a separate check.
- The server refuses moves into a folder's own descendants and moves across filesystems within a source (`EXDEV`).
- Trash renames an item into `.filecanvas-trash` at the source root. Before moving it, the adapter writes and syncs a JSON record of its original path. Someone with share access can edit that record, so restore validates the recorded path again. The app hides Trash from source listings, reads, previews, and indexing, and refuses a symlink at the Trash directory. Permanent deletion requires a separate request for trashed items.
- Copies stage the full item under `.filecanvas-stage` at the destination root. The adapter hides and validates that directory as it does Trash. It publishes files through a hard link where supported, which can reject an existing name in one step on SMB. Otherwise it uses the rename described above; directories use that rename too. It rejects changing files, symlinks, and special files during a copy. Run one Folderplane server per writable source: startup empties abandoned stages.
- A cross-source move copies the item, checks the original for changes, and publishes the copy. It then trashes the original if that check passed. A changed original leaves both copies available. Other writers can still change it between the check and Trash.
- Rename and same-source move undo send the expected kind, size, and modification time. The server rejects stale metadata. The metadata check and rename remain separate operations.

For transfer undo, the browser checks destination metadata, restores a trashed original, then trashes the destination copy. A failed restore leaves the destination available. If publishing failed after trashing a previous destination, the interface can offer recovery of that item. Directory checks compare kind, not recursive contents. File checks compare kind, size, and modification time. Another writer can change the destination between the check and Trash; the Trash endpoint has no atomic expected-version operation.

The server stores accounts, sessions, grants, audit events, and boards in SQLite under `dataDir`. The default factor key lives in a separate private file there; you can configure a private path outside sources. Folderplane sends no telemetry and does not upload source data or build a file-content search index.

Design and test the new security boundary before adding uploads, extraction, or a terminal. Keep source access through `os.Root`.

## Reporting

See [SECURITY.md](../SECURITY.md) for reporting status. Keep working exploits, credentials, and private source data out of public issues.
