# HTTP API

Use `/api/v1` for API routes and `/healthz` for process health. Send source-relative paths with `/` separators; `.` or an empty `path` means the source root. Responses omit host paths, symlink targets, and raw OS errors.

Every response carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. JSON responses use `Cache-Control: no-store` unless stated otherwise.

## Errors

Errors use one shape:

```json
{"error":{"code":"not_found","message":"This item no longer exists."}}
```

Display `message` to the user. Branch on `code`; message text can change.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 401 | `sign_in_required` | Session is missing, expired, revoked, or not fully enrolled |
| 401 | `invalid_credentials` | Password, activation, authenticator, or recovery proof failed |
| 403 | `forbidden` | Missing grant, role, or CSRF proof |
| 403 | `reauthentication_required` | Repeat credential verification before retrying this action |
| 409 | `last_admin` | The change would leave no usable administrator |
| 409 | `account_conflict` | Username or account-setting conflict |
| 429 | `auth_throttled` | Bounded authentication budget exceeded; honor `Retry-After` |
| 400 | `invalid_path` | Path is absolute, contains `..`, a backslash or NUL, or is otherwise outside the relative-path contract |
| 400 | `invalid_cursor` | Listing cursor is malformed |
| 400 | `invalid_limit` | `limit` is not a whole number in range |
| 400 | `invalid_offset` | Text `offset` is not a whole number of bytes from 0 |
| 400 | `invalid_size` | Image preview `size` is not 256 or 512 |
| 400 | `not_directory` | A listing was requested for something that is not a folder |
| 400 | `not_file` | Content or a preview was requested for something that is not a regular file |
| 400 | `invalid_body` | Board request body is not one JSON object with only the documented fields |
| 400 | `invalid_name` | Board name is empty, longer than 80 characters, or contains control characters |
| 400 | `invalid_name` | A new file or folder name is refused; `message` says why (see [File operations](#file-operations)) |
| 400 | `into_itself` | A folder was moved into itself or a folder inside it |
| 400 | `root` | The source root, or Folderplane's own files at its top, can't be moved or trashed |
| 400 | `invalid_document` | Board document is not a JSON object of at most 2 MiB |
| 400 | `invalid_version` | Board update did not send a positive `version` |
| 403 | `access_denied` | Permissions or source confinement (for example a symlink pointing outside the source) prevent access |
| 403 | `host_not_allowed` | The HTTP `Host` is not in the configured allowlist |
| 403 | `cross_origin_rejected` | A browser sent an unsafe-method request from another origin |
| 403 | `source_disabled` | The source is configured with `disabled: true` |
| 403 | `read_only` | The source is read-only in the configuration, or its filesystem is mounted read-only |
| 404 | `source_not_found` | No source has this id |
| 404 | `not_found` | The item no longer exists |
| 404 | `no_artwork` | The audio file has no embedded JPEG or PNG cover |
| 404 | `no_such_part` | A seek preview part past the end of the video |
| 404 | `board_not_found` | No board has this id |
| 404 | `destination_not_found` | The folder to move into no longer exists |
| 404 | `trash_item_not_found` | No trashed item has this id |
| 409 | `conflict` | An item with that name already exists; nothing was replaced |
| 412 | `changed` | The item no longer matches the `expect` the request gave |
| 409 | `version_conflict` | Board was changed since the version the client sent (body also has `current`) |
| 413 | `too_large` | Board request body exceeds the limit |
| 415 | `unsupported_type` | The requested preview does not support this file type, or needs FFmpeg and the server has none |
| 415 | `unsupported_media_type` | Board request was not sent as `application/json` |
| 413 | `too_many_items` | A batch has more than 1000 items |
| 422 | `cross_device` | The destination is on another filesystem inside the source; a move can't join them |
| 507 | `no_space` | The source's filesystem is full or over quota |
| 422 | `not_copyable` | A symlink or special file inside a copied folder; the message names it |
| 404 | `operation_not_found` | The operation finished long ago, was dismissed, or the server restarted |
| 409 | `not_waiting` | A decision for a conflict the operation is no longer waiting on |
| 409 | `not_finished` | Dismissing an operation that is still running |
| 503 | `operation_queue_full` | Too many operations are queued; `Retry-After` says when to try again |
| 422 | `directory_too_large` | Folder has more than 200,000 entries |
| 422 | `not_text` | File does not look like text |
| 422 | `too_large` | File, metadata or image exceeds the preview limits |
| 422 | `invalid_image` | Image could not be decoded |
| 422 | `invalid_video` | FFmpeg could not read the video |
| 422 | `invalid_audio` | The recognized audio container is malformed or truncated |
| 503 | `source_unavailable` | Source is offline, unmounted or missing its mount marker |
| 503 | `cancelled` | The request was cancelled or exceeded its deadline |
| 500 | `internal_error` | Unexpected server failure (details are logged, not returned) |

Send the session-bound `X-CSRF-Token` from auth context with `POST`, `PUT`, and `DELETE`. Browser requests from another origin fail with `cross_origin_rejected`. Requests without browser headers must still pass session and CSRF checks.

## Authentication and administration

Start with `GET /api/v1/auth/context` and retain its cookie. The response includes `session`, effective `grants`, `mfaPolicy`, and `encrypted`. A true `encrypted` value means the server recognizes browser HTTPS through native TLS or a trusted proxy; it says nothing about backend encryption or the negotiated key exchange.

Session fields are `user`, `sessionId`, `kind`, `csrf`, `expiresAt`, and `freshAt`. The bearer token stays in the cookie. A pre-auth user is an empty record; account users have `id`, `username`, `role`, `status`, and `mfa`. File access requires `kind: full`. Limited sessions use `preauth`, `mfa`, or `enroll`.

Send JSON with the current cookie and `X-CSRF-Token`. After authentication, use the replacement cookie and CSRF value. Keep OTPs and recovery codes in request bodies, out of URLs. Serialize requests that can set cookies, including context, activity, and sign-in: a late renewal response could otherwise replace a rotated token.

Full sessions expire after seven days without use. Qualifying API activity extends the server deadline at most once per minute; `account/activity` also renews the browser cookie. Context checks and polling the source or transfer lists do not extend it. `freshAt` is separate: sensitive changes need verification within five minutes, even during an active session.

| Endpoint | JSON input / result |
| --- | --- |
| `POST /api/v1/auth/login` | `{username,password}` from preauth; returns full, MFA challenge, or required-enrollment session |
| `POST /api/v1/auth/activate` | `{token,password}` from preauth; consumes the operator/admin activation credential |
| `POST /api/v1/auth/mfa` | `{code}` from MFA challenge; accepts an authenticator or single-use recovery code |
| `POST /api/v1/auth/reauthenticate` | `{password,code?}` from full session; refreshes proof, rotates the token/CSRF, and renews the seven-day session |
| `POST /api/v1/auth/logout` | `{}`; revokes the current session and clears its cookie |
| `POST /api/v1/auth/factor/start` | `{}`; returns `{secret,uri}` for a five-minute setup, with no external QR service |
| `POST /api/v1/auth/factor/confirm` | `{code}`; returns `{session,codes}` and revokes older sessions |
| `POST /api/v1/auth/factor/remove` | `{}`; needs fresh proof and a policy permitting removal; signs out all sessions |
| `POST /api/v1/auth/factor/recovery-codes` | `{}`; fresh proof; replaces recovery codes and returns `{codes}` once |
| `POST /api/v1/account/password` | `{password}`; fresh proof; changes password and signs out all sessions |
| `POST /api/v1/account/activity` | `{}` from full session; renews activity and the persistent cookie; returns 204. Requires CSRF. Call for actual use, not background polling |
| `GET /api/v1/account/sessions` | Active own session IDs and creation/activity/expiry times, without bearer secrets; IDs identify sign-ins, not devices |
| `DELETE /api/v1/account/sessions/{id}` | Revokes an owned session; another session needs fresh proof |
| `GET /api/v1/admin/users` | Admin-only account inventory |
| `POST /api/v1/admin/users` | `{username,role}`; fresh admin proof; returns `{user,activation}` once |
| `PUT /api/v1/admin/users/{id}` | `{role,disabled}`; fresh admin proof; revokes the target's sessions |
| `POST /api/v1/admin/users/{id}/reset` | `{}`; fresh admin proof; returns `{activation}` once; use own account settings instead of self-reset |
| `POST /api/v1/admin/users/{id}/revoke` | `{}`; fresh admin proof; revokes the account's sessions |
| `GET /api/v1/admin/users/{id}/grants` | Admin-only effective source grant map |
| `PUT /api/v1/admin/users/{id}/grants/{source}` | `{permission}` where permission is `none`, `read`, or `write`; fresh admin proof |
| `GET /api/v1/admin/policy` | Admin-only `{policy}`: `optional`, `admins`, or `all` |
| `PUT /api/v1/admin/policy` | `{policy}`; needs an enrolled, freshly verified admin; signs out sessions |
| `GET /api/v1/admin/sources` | Configured source status, without host paths |
| `GET /api/v1/admin/activity?before=` | Admin-only security events, newest first; numeric event-ID cursor, up to 100 per page |

New regular users have no source grants. Admins hold `write` access to present sources, capped at `read` for configured read-only sources. The grant map reflects that cap.

Boards and jobs belong to the authenticated user. Another user's guessed IDs return 404. Source lists omit sources without access; direct file and preview requests for them return 404. The response's `readOnly` value includes account restrictions. Full index status requires an admin. `/healthz` exposes no user or source details.

## GET /healthz

`200` with `{"status":"ok"}` while the process is serving requests. It does not check sources.

## Sources

### GET /api/v1/sources

```json
{"sources":[
  {"id":"documents","name":"Documents","readOnly":true,"status":"ok","freeBytes":394937171968,"totalBytes":994662584320},
  {"id":"nas","name":"NAS","readOnly":true,"status":"unavailable","freeBytes":null,"totalBytes":null}
]}
```

Sources with effective access appear in configuration order. `status` is `ok`, `unavailable` or `disabled`. A source is unavailable when its path can't be opened or, with `requireMount`, when the `.filecanvas-source` marker is missing. Requests retry unavailable sources at most once per 10 seconds, allowing a share to recover after mounting. Sources with `disabled: true` appear in the list without opening their roots. Byte counts are `null` unless the source is `ok` and the filesystem reports them.

### GET /api/v1/sources/{id}/entries?path=.&cursor=&limit=1000

```json
{"path":".","entries":[
  {"name":"Photos","path":"Photos","kind":"directory","size":96,"modifiedAt":"2026-12-02T01:27:49.872469648Z"},
  {"name":"notes.txt","path":"notes.txt","kind":"file","size":34,"modifiedAt":"2026-12-02T01:27:49.863921707Z"}
],"nextCursor":"Zm5vdGVzLnR4dA"}
```

- `kind` is `directory`, `file`, `symlink` or `other`. Directory `size` is filesystem metadata, not a recursive total. `modifiedAt` is UTC RFC 3339.
- Directories sort first, then names case-insensitively with a stable case-sensitive tie-break. Symlinks (even to folders) sort with files.
- `limit` defaults to 1000; 1–5000 is accepted.
- `nextCursor` is an opaque string, or `null` on the last page. Pass it back unchanged as `cursor` with the same `path`. A cursor marks a position in the sort order, so entries added or removed elsewhere in the folder do not shift later pages; entries added before the cursor after a page was fetched are not revisited. Pages after the first may be cut from the folder's names as sorted for an earlier page, for up to 15 seconds and only while the folder's modification time is unchanged.
- Empty folders return `"entries":[]`. Folders over 200,000 entries fail with `directory_too_large` rather than returning an incomplete listing.

### GET /api/v1/sources/{id}/content?path=…[&download=1]

Raw bytes of a regular file, served with `Range`, `HEAD`, `If-Modified-Since` and `If-Range` support (`206` for ranges, `416` when unsatisfiable, `304` when not modified). Directories and special files return `not_file`. Symlinks are followed only while they resolve inside the source.

Every content response has:

```text
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox
Cache-Control: no-store
Last-Modified: <file modification time>
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

The server chooses the content type from a fixed extension table. It serves these types `inline`:

| Extensions | Content-Type |
| --- | --- |
| `.jpg` `.jpeg` / `.png` / `.gif` / `.webp` / `.avif` | `image/jpeg` / `image/png` / `image/gif` / `image/webp` / `image/avif` |
| `.mp3` / `.m4a` / `.aac` / `.flac` / `.ogg` `.oga` / `.opus` / `.wav` | `audio/mpeg` / `audio/mp4` / `audio/aac` / `audio/flac` / `audio/ogg` / `audio/opus` / `audio/wav` |
| `.mp4` `.m4v` / `.mov` / `.webm` / `.mkv` | `video/mp4` / `video/quicktime` / `video/webm` / `video/x-matroska` |
| `.vtt` | `text/vtt; charset=utf-8` |

Everything else, including HTML, SVG, XML, JavaScript, text and unknown types, is `application/octet-stream` with `attachment`. PDF keeps `application/pdf` but is also an `attachment`; the interface reads it with `fetch()` for PDF.js. `download=1` makes any file an attachment (keeping an inline type's Content-Type).

`Content-Disposition` carries an ASCII fallback and an RFC 8187 UTF-8 name, with control characters and separators replaced by `_`:

```text
attachment; filename="R_sum_ \"final\".pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.pdf
```

### GET /api/v1/sources/{id}/text?path=…&offset=0&limit=262144

```json
{"path":"notes.txt","text":"Hello…","truncated":false,"encoding":"utf-8","size":34,"offset":0,"nextOffset":null}
```

Reads at most `limit` bytes (default 256 KiB, maximum 1 MiB) starting at byte `offset` (default 0). `size` is the whole file's size in bytes. `offset` in the response is where `text` starts, and `nextOffset` is where the next part starts, or `null` once the end of the file was read; `truncated` is true when `nextOffset` is not `null`. Reading part after part from `nextOffset` joins into the whole text: a character split by `limit` is left for the next part, and an `offset` inside a character moves forward to the next one. A `limit` below 4 bytes is raised to 4, so every part holds at least one character. An `offset` at or past the end returns empty `text`.

A UTF-8, UTF-16LE or UTF-16BE byte-order mark at the start of the file selects the `encoding` for every part and is not included in `text`; otherwise UTF-8 is assumed. NUL characters or more than 1% invalid sequences return `422 not_text`; occasional invalid bytes become U+FFFD.

### GET /api/v1/sources/{id}/image?path=…

```json
{"width":3024,"height":4032,"format":"JPEG","make":"Example","model":"Model X","lensModel":"Example 50mm F1.8","takenAt":"2024-05-01T14:03:09+02:00","exposureTime":0.008,"fNumber":1.8,"iso":200,"focalLength":50,"focalLength35mm":75}
```

Dimensions and camera details of a JPEG, PNG or GIF, read from the file's headers without decoding the picture. `width` and `height` are as displayed, after EXIF orientation. The camera fields come from a JPEG's EXIF and are omitted when absent: `takenAt` is the original capture time in RFC 3339 form, with an offset only when the camera recorded one; `exposureTime` is in seconds and `focalLength` in millimetres. The reader skips location tags. Other extensions return `415 unsupported_type`; an unreadable header returns `422 invalid_image`.

### GET /api/v1/sources/{id}/thumbnail?path=…&size=256[&storyboard=1 | &seek=n]

Returns a picture up to `size`×`size` (256 or 512; default 256), preserving its aspect ratio without upscaling. The server uses WebP if FFmpeg has the libwebp encoder, or JPEG otherwise. Check `Content-Type` for the format.

- **Images:** JPEG (EXIF orientation applied), PNG and GIF (first frame); transparency is flattened onto white. Files over 64 MiB or 60 megapixels return `422 too_large`.
- **Videos** (`.mp4` `.m4v` `.mov` `.mkv` `.webm` `.avi` `.wmv` `.mpg` `.mpeg`, needs FFmpeg): a frame from a tenth of the way in, or a third for clips of 20 seconds or less. Rotation is applied and HDR is mapped to SDR when FFmpeg has the zscale and tonemap filters. With `storyboard=1` it is the video's storyboard instead: six frames evenly spaced from 15% to 85% of the way through, each no larger than `size`×`size`, in one picture three frames wide, read left to right and top to bottom. Tiles step through them while the pointer rests on the video. One FFmpeg run makes it, reading the file's header once. Past two minutes, frames come from the nearest earlier keyframe. A file FFmpeg can't read returns `422 invalid_video`; a storyboard of a video whose length is unknown returns `415`.
- **Seek preview** (`seek=n`, videos only): the frames a player shows while the pointer hovers its seek bar. A video has one frame per ten seconds of its length, at least 10 and at most 100, rounded up to whole parts of 10: frame *i* of *N* is the middle of the stretch from *i*/*N* to (*i*+1)/*N* of the way through. Part `n` (0 to 9) holds frames 10·`n` to 10·`n`+9 in one row, each no larger than `size`×`size`, made by one FFmpeg run, so a player fetches only the part under the pointer. A part past the end returns `404 no_such_part`; `seek` with `storyboard`, or outside 0–9, returns `400 invalid_seek`.

Other extensions return `415 unsupported_type`, as do videos on a server without FFmpeg.

Headers: `Content-Type: image/webp` or `image/jpeg`, `Cache-Control: no-store`, `Last-Modified` of the source file, and the content CSP above. Clients append `&v=<modifiedAt>` so a changed file gets a new URL. Derivatives are cached in the private data directory; current authorization and the source file are checked on every request, so a removed or inaccessible file is not served from the cache.

### GET /api/v1/sources/{id}/video?path=…

```json
{"duration":5423.2,"width":3840,"height":1608,"videoCodec":"hevc","audioCodec":"eac3","hdr":true}
```

Metadata from ffprobe. `duration` is in seconds and is `0` when the container doesn't record it; `width` and `height` are as displayed, after rotation; `audioCodec` is omitted without an audio stream; `hdr` means PQ or HLG transfer. Embedded cover art is not counted as the video stream. Needs ffprobe, else `415`; an unreadable file returns `422 invalid_video`.

### GET /api/v1/sources/{id}/subtitles?path=…

```json
{"subtitles":[{"path":"Films/Film.en.srt","name":"Film.en.srt","tags":"en","format":"srt"}]}
```

Subtitle files (`.srt`, `.vtt`) that go with the video at `path`, sorted by `tags`. They are files in the video's folder whose name is the video's own followed by nothing or by dot-separated tags (`Film.srt`, `Film.en.srt`, `Film.pt-BR.forced.vtt`); `tags` is that part, ignoring case. In a folder holding only that one video, every subtitle file belongs to it, and `tags` is its name without the extension. A `Subs` or `Subtitles` folder beside the video counts the same way, as does `Subs/<video name>/`, as series releases lay them out. The files themselves are read through `/content`. A folder too large to list in 20,000 entries is read only that far. A path that isn't a video returns `415 unsupported_type`.

### GET /api/v1/sources/{id}/audio?path=…

```json
{"title":"First Light","artist":"Example Band","album":"Daylight","albumArtist":"Example Band","track":3,"year":2021,"genre":"Jazz","durationSeconds":214.6,"sampleRate":44100,"bitDepth":24,"channels":2,"bitrate":1411,"codec":"FLAC","hasArtwork":true}
```

Returns tags and technical details for MP3 (leading ID3v2.2–2.4 tags), FLAC, AAC or ALAC in MP4/M4A, Ogg Vorbis, Ogg Opus and RIFF/WAVE. File type is detected from the container bytes. `track` is the track number, `sampleRate` is in Hz and `bitrate` is in kilobits per second. Unknown fields and unreadable optional tags are omitted. `hasArtwork` indicates that an embedded cover has a JPEG or PNG signature. Duration may be estimated for MP3. Ogg metadata describes the first logical stream, and duration is omitted when its final granule is outside the bounded tail scan.

Audio metadata reads are bounded independently of the size of the audio file, with a 16 MiB limit per tag block or embedded picture and a 64 MiB total read budget. Unsupported formats return `415 unsupported_type`.

### GET /api/v1/sources/{id}/artwork?path=…&size=256

Returns the embedded JPEG or PNG cover re-encoded like a thumbnail, following the same sizing, response headers, cache and source access checks as `/thumbnail`. The image is selected by its bytes and limited to 16 MiB and 60 megapixels. Returns `404 no_artwork` if there is no supported embedded cover, or `422 invalid_image` if the detected cover cannot be decoded.

## File operations

These endpoints require write access and a source configured with `readOnly: false`; read-only sources return `read_only`. Send `application/json` bodies up to 1 MiB with the documented fields. A batch accepts up to 1000 items and returns each result in request order, including an `error` for failures. Moves and restores reject existing destinations, subject to the [filesystem race limits](security.md#data-changes).

New names may not be empty, `.` or `..`, longer than 255 bytes, invalid UTF-8, start or end with a space, end with a full stop, contain `/ \ < > : " | ? *` or control characters, be a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, with or without an extension), or start with `.filecanvas-`. Existing names are only checked when they change.

### POST /api/v1/sources/{id}/folders

Body `{"path":"Photos","name":"2026"}`. `201` with `{"entry":{…}}`.

### POST /api/v1/sources/{id}/move

Renames and moves within the source. Body:

```json
{"items":[{"path":"Inbox/a.jpg","to":"Photos","name":"a.jpg","expect":{"kind":"file","size":1024,"modifiedAt":"2026-12-02T18:24:09Z"}}]}
```

`to` is the destination folder; use the item's current folder for a rename. `name` defaults to its current name. Send optional `expect` metadata to reject a stale move with `changed`: the kind must match, and files must match size and modification time. The interface uses this for undo. This check and the move are separate operations, so other writers can change the item between them. Returns `200` with `{"results":[{"path":"Inbox/a.jpg","entry":{…}}]}`.

### POST /api/v1/sources/{id}/trash

Body `{"paths":["Inbox/a.jpg"]}`. Moves each item into the source's trash, a `.filecanvas-trash` folder at its root, hidden from listings, reads, and the index. Trashing renames the item without copying its contents. `200` with `{"results":[{"path":"Inbox/a.jpg","item":{"id":"20261202T182409-1a2b3c4d","name":"a.jpg","path":"Inbox/a.jpg","kind":"file","size":1024,"trashedAt":"…"}}]}`. A folder's `size` is 0.

### GET /api/v1/sources/{id}/trash

`200` with `{"items":[…]}`, most recently trashed first.

### POST /api/v1/sources/{id}/trash/restore

Body `{"items":[{"id":"20261202T182409-1a2b3c4d","name":"optional new name"}]}`. Puts each item back at its original path, or under `name` in that folder. The server recreates a missing parent folder. An existing destination causes `conflict` and leaves the item in Trash; see the filesystem race limits above. `200` with `{"results":[{"id":"…","entry":{…}}]}`.

### POST /api/v1/sources/{id}/trash/delete

Body `{"ids":["…"]}`, or `{"all":true}` for everything in the trash when the request arrives. Deletes for good. It continues if the client disconnects. `200` with `{"results":[{"id":"…"}]}`, with `error` on items that failed.

## Copies and moves between sources

Copies, and moves from one source to another, run as background operations on the server, one at a time, and keep running when the browser closes. Moves within one source are renames and can go through either route. Operations live in memory: finished ones are kept for a day or until dismissed, and a restart ends running ones (their partial copies are removed when the server starts).

The server measures each item and copies it into `.filecanvas-stage` at the destination root before publishing it under its chosen name. It publishes files with a hard link where supported, rejecting an existing name in one step even on SMB. For folders and filesystems without hard-link support, it uses the rename described in [filesystem limits](security.md#data-changes). Choosing Replace trashes the previous destination before publishing. A move then sends the original to its source's trash, unless the original changed during the copy: then both are kept and the item is `kept` with a `changed` error. A symlink or special file inside a copied folder fails with `not_copyable`. If the items won't fit on a destination, the operation fails before copying anything, with `space`.

### POST /api/v1/operations

```json
{"action":"copy","keepBoth":false,"items":[{"from":{"sourceId":"downloads","path":"Coastline.mkv"},"to":{"sourceId":"media","path":"Movies"},"name":"Coastline.mkv"}]}
```

`action` is `copy` or `move`. `to.path` is the destination folder; `name` defaults to the original's. `keepBoth` numbers a taken name ("name 2.ext") instead of asking, as duplicating does. The destination must be writable, and for a move, the origin too. `202` with the operation and a `Location` header. Requests that can't start fail with the usual errors: `invalid_body`, `invalid_name`, `read_only`, `source_not_found`, `source_unavailable`, `too_many_items` (over 1000), or `503 operation_queue_full`.

### GET /api/v1/operations

`200` with `{"operations":[…]}`, newest first. Each is:

```json
{"id":"op_3884d83c495511d5","action":"copy","state":"running","createdAt":"…","finishedAt":"…",
 "bytesTotal":4800000000,"bytesDone":3000000000,"rate":86000000,"current":1,
 "items":[{"from":{…},"to":{…},"name":"Coastline.mkv","kind":"file","status":"done","bytes":3200000000,"done":3200000000,
           "entry":{…},"sourceTrash":"20261202T…","replacedTrash":"…","error":{"code":"…","message":"…"}}],
 "conflict":{"id":"…","item":2,"existing":{…},"incoming":{"kind":"file","size":2400000,"modifiedAt":"…"},"canReplace":true,"remaining":9},
 "space":{"sourceId":"isos","need":61000000000,"free":23000000000},
 "error":{"code":"no_space","message":"…"}}
```

`state` is `queued`, `running`, `waiting` (for a decision on `conflict`), `done`, `cancelled` or `failed` (nothing was copied; see `error` and `space`). Item `status` is `pending`, `copying`, `done`, `skipped`, `failed`, `cancelled` or `kept`. `rate` is bytes per second over the last few seconds, 0 when unknown. `sourceTrash` and `replacedTrash` are trash ids for undoing a move or a replace through the trash API. Poll about once a second while an operation is active.

### GET /api/v1/operations/{id}

One operation, or `404 operation_not_found`.

### POST /api/v1/operations/{id}/decide

Body `{"conflict":"…","decision":"keep_both","applyToAll":false}`. `decision` is `keep_both`, `skip`, `replace` (only when `canReplace`; the existing item goes to the trash first) or `stop`. `applyToAll` uses the same answer for later conflicts in the operation. `409 not_waiting` if the operation has moved on.

### POST /api/v1/operations/{id}/cancel

Stops the operation; items already finished stay. Partial copies are removed. `200` with the operation.

### DELETE /api/v1/operations/{id}

Forgets a finished operation. `204`, or `409 not_finished`.

## Background worker

### GET /api/v1/index

```json
{"enabled":true,"interval":"1h0m0s","activity":{"preparing":{"sourceId":"media","path":"Films/Example.mkv"}},
 "sources":[{"sourceId":"media","files":5210,"pending":340,"failed":2,"pictures":61200,"pictureBytes":243000000,
  "walkStartedAt":"2026-12-02T20:00:00Z","walkFinishedAt":"2026-12-02T20:01:12Z"}]}
```

The worker's progress. Every `interval` it walks each available source, then prepares files until the next walk is due: a video's details and its 256 px poster and storyboard; a photo's details and 256 px thumbnail; an audio file's tags and cover. `activity` has `walking` (a source id) or `preparing` while it works. Per source: `files` it found (hidden files and NAS housekeeping folders such as `@eaDir` and `#recycle` are skipped), `pending` files not yet prepared, `failed` files that can't be read (tried again when they change), and the cached `pictures` and their bytes. `walkError` says why the last walk stopped early; an incomplete walk removes nothing. With the worker turned off the response is `{"enabled":false}`.

## Boards

The server stores boards in SQLite under `dataDir` and derives their owner from the authenticated session. A client cannot supply an owner ID.

The interface owns the `document` schema. The server accepts a JSON object up to 2 MiB and stores compact JSON. It trims names and requires 1–80 characters without control characters. Board IDs use random URL-safe strings. Send `Content-Type: application/json` with one object containing the documented fields.

### GET /api/v1/boards

```json
{"boards":[{"id":"7DKL2JDLLEDM6V43MV35LYWV2R","name":"Trip planning","version":2,"updatedAt":"2026-12-02T01:28:25.707895Z"}]}
```

Most recently updated first.

### POST /api/v1/boards

Body `{"name":"Trip planning","document":{…}}`. Returns `201` with the full board and a `Location` header:

```json
{"id":"7DKL2JDLLEDM6V43MV35LYWV2R","name":"Trip planning","version":1,"updatedAt":"2026-12-02T01:28:25.649298Z","document":{…}}
```

### GET /api/v1/boards/{id}

`200` with the full board, or `404 board_not_found`.

### PUT /api/v1/boards/{id}

Body `{"name":"…","document":{…},"version":1}`, where `version` is the version the client last read. On success, `200` with the board at `version + 1`. If the stored version differs, `409`:

```json
{"error":{"code":"version_conflict","message":"This board was changed elsewhere."},
 "current":{"id":"…","name":"…","version":2,"updatedAt":"…","document":{…}}}
```

One database update checks and increments the version. If writers submit the same version, one succeeds and the others receive `version_conflict`.

### DELETE /api/v1/boards/{id}

`204`, or `404 board_not_found`.
