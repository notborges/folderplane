# Architecture

Run one Go server to serve the React interface and API from the same origin. During development, use Vite's API proxy. Keep source files in their existing folders. Folderplane stores accounts and boards in SQLite, with a separate database and cache for the index and previews.

## Server boundaries

```mermaid
flowchart LR
  Browser[Browser] --> HTTP[HTTP API]
  HTTP --> Auth[Accounts and sessions]
  HTTP --> Access[Authorization adapters]
  Access --> Auth
  Access --> Sources[Source registry]
  Access --> Jobs[Transfer manager]
  Access --> Preview[Preview service]
  HTTP --> Boards[Board store]
  Jobs --> Sources
  Preview --> Sources
  Worker[Indexer] --> Sources
  Worker --> Preview
  Worker --> Index[(Index database)]
  Preview --> Index
  Preview --> Cache[Derivative cache]
  Sources --> Local[Local storage adapter]
  Local --> Disk[Rooted source directories]
  Auth --> DB[(App database)]
  Boards --> DB
```

`cmd/filecanvas/main.go` loads configuration, assembles the services, and owns shutdown. Feature packages receive their dependencies as arguments. HTTP handlers declare the interfaces they consume and handle request validation and safe error responses. They stream file handles from storage. Keep source-file opens in the storage adapter.

| Package | Owns |
| --- | --- |
| `config` | YAML parsing, defaults, source IDs, network and directory validation |
| `auth` | Accounts, password and MFA verification, sessions, grants, revocation, security events |
| `access` | Current authorization around source reads, mutations, previews, and owned jobs |
| `transport` | Listener/origin validation, trusted proxy boundaries, strict hybrid TLS |
| `state` | Exclusive process lock and private operator key/credential files |
| `files` | Source-relative entries, operation plans, portable names, domain errors |
| `storage/local` | All source filesystem access through opened `os.Root` handles |
| `sources` | Source availability, mount markers, retries, read-only policy, adapter routing |
| `operations` | In-memory transfer queue and worker, independent of HTTP |
| `preview` | Bounded text and media readers, FFmpeg processes, cached derivatives |
| `preview/audio` | Bounded tag and container readers, without decoding audio |
| `index` | Indexed file records and prepared-media metadata |
| `indexer` | Scheduled source walks and preview preparation |
| `boards` | Owner-scoped board storage, validation, and optimistic concurrency |
| `store` | SQLite connections and embedded, numbered migrations |
| `httpapi` | Routes, JSON and path validation, response types, content headers, web assets |

A source can be unavailable or disabled while others keep working. `sources.Registry` checks write policy before forwarding changes to storage. Source-relative paths cross package and API boundaries; host paths stay in configuration and storage.

Pass authorization adapters to HTTP services. The adapters check current sessions and grants and cancel active work on revocation. Short filesystem commits serialize against permission changes; recursive deletion checks each unlink. The indexer is trusted server work over configured sources. Reassigning or reintroducing a source ID clears its grants and changes the derived-data namespace, so an old index or preview cannot describe a different folder.

## Transfer lifecycle

`internal/operations` separates the parts of a copy or move:

| File | Responsibility |
| --- | --- |
| `types.go` | Requests, snapshots, decisions, errors, and the consumed storage interface |
| `manager.go` | Queue admission, lifecycle, user decisions, retained snapshots |
| `planning.go` | Measure items, reject recursive destinations, check free space |
| `worker.go` | Execute items, stage and publish copies, preserve originals on failed moves |
| `conflicts.go` | Wait for a decision, generate another name, trash a replaced item |
| `progress.go` | Progress samples, transfer rate, state updates, completion |

One worker runs jobs one at a time. Same-source moves use a rename. Copies and cross-source moves write into a hidden stage inside the destination source, then publish the complete item. A cross-source move checks the original and sends it to the source's Trash after publishing; if it changed, both copies stay.

Jobs live in memory. Cancellation removes partial copies and keeps finished items. A restart loses job history, and startup removes abandoned stages. Run one server per writable source. See [filesystem and concurrent-writer limits](security.md#data-changes).

## Browser boundaries

The account gate mounts the workspace only for a full authenticated session. The app shell owns boards, open dialogs, notifications, and workspace actions. `workspace/WorkspaceContext.ts` is the contract that frames and viewers use to ask the shell to open or reveal something. `BoardContext.ts` supplies board state and interactions within the board.

| Area | Owns |
| --- | --- |
| `app` | App wiring, Places, dock, palette actions, source state |
| `auth` | Activation, sign-in, MFA, account settings, administration, account lifecycle |
| `board` | Board document, reducer, camera, geometry, gestures, object interactions, autosave |
| `frames` | Folder and file frames, listing presentation, selection, navigation, menus |
| `operations` | File actions, transfer state, conflict dialogs, clipboard, Trash, undo |
| `api` | HTTP requests and validation of untrusted response bodies |
| `files` | Shared listing store, paths, types, sorting and formatting |
| `viewers`, `player` | File viewers and persistent shared audio playback |
| `thumbnails` | Bounded preview loading, metadata caches, decoded video sheets |
| `dnd`, `quicklook`, `menus`, `palette` | Their named interaction flows |
| `ui`, `lib`, `styles` | Shared controls, focused helpers, tokens and base CSS |

In `operations`, `useFileOperations.tsx` coordinates actions and refreshes affected folders. `types.ts` defines the action contract. `OperationDialogs.tsx` renders prompts; `useUndoHistory.ts` owns the shared history used by keyboard shortcuts, notices, and transfers. `folderContents.ts` reads complete paginated listings for name and conflict lookups. The job store tracks progress across frames. User moves use the server worker's conflict handling; the direct move client remains for rename and version-checked undo. `undoTransfer.ts` sequences transfer recovery and keeps the destination if restoring an original fails.

`files/SourceBrowser.tsx` and `useSourceBrowser.ts` share source navigation, virtualized single selection, and keyboard behavior between Locate and Move. Their dialogs own the rules for choosing a file or destination. `FolderView.tsx` renders the folder's controls and listing; `useFolderEditing.ts` owns file actions and inline rename, while `useFolderInteractions.ts` coordinates pointer and keyboard input. List and grid renderers share their contracts in `frames/entryView.ts`.

Video controls live with the video viewer. `useVideoShortcuts.ts` owns keyboard handling and Quick Look's shortcut boundary; `usePlayerIdle.ts` owns control visibility timers. Audio and video metadata share `createMetadataCache`, and storyboards and seek previews share `PreviewSheet` decoding and subscriptions.

## Trace a change

**Open a folder:** a frame subscribes through `files/useListing.ts` to `listingStore.ts`. The store uses `api/entries.ts` to page through the HTTP endpoint. The handler calls the authorization adapter, which checks the session and grants before the registry routes to the local adapter. Frames showing the same directory share a listing, while keeping their own navigation and selection.

**Copy files:** a menu, paste, or drag requests `FileOperations.transfer`. The host submits through `api/jobs.ts`; the HTTP handler creates an `operations.Request`. The worker plans and stages the copy through the source registry. The browser observes snapshots through `jobsStore.ts`, refreshes listings, and reports completion with an undo action.

**Save a board:** board actions update the in-memory client document. `useBoardSession.ts` serializes saves through `api/boards.ts`. The server derives the owner from the session, validates the envelope, stores opaque JSON, and rejects stale versions. The browser owns document schema validation and recovery from invalid persisted state. Signing out clears private browser state and aborts in-flight requests; late responses cannot enter a new account's workspace.

## Storage and rendering rules

Read file state from the source. Listings use sorted, opaque cursors and bounded snapshots. Check source access before serving indexed metadata or cached previews. Other applications can change files between requests, so handle missing entries, stale versions, and unavailable mounts.

Keep board positions and dimensions in UI state. Moving a frame changes the board document. File references use a source ID and relative path; window IDs identify views, allowing several frames for one folder. Validate saved geometry and render filenames as text.

Use source IDs and relative paths in UI components. Keep filesystem access behind `os.Root` on the server. Place shared rules in the feature module that owns them, and add interfaces where callers need a test boundary or more than one implementation.

See [development](development.md), [API](api.md), and [security](security.md) for commands, contracts, and recovery limits.
