import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Source } from "../api/sources";
import { Board, type BoardHandle, type ObjectRenderState } from "../board/Board";
import { uniqueBoardName } from "../board/boardNames";
import { emptyDocument } from "../board/document";
import { type BoardObject, type FileObject, type FolderObject, type Point } from "../board/model";
import type { ObjectPatch } from "../board/reducer";
import { useBoardSession } from "../board/useBoardSession";
import { knownFolders, listingsVersion, prefetchListing, retryFailedListings, subscribeAllListings } from "../files/listingStore";
import { relocatedPath, ROOT_PATH } from "../files/paths";
import { useFileOperationsHost } from "../operations/useFileOperations";
import { refreshJobs } from "../operations/jobsStore";
import { useFileDrag } from "../dnd/useFileDrag";
import { isEditable } from "../lib/dom";
import { useMediaQuery } from "../lib/useMediaQuery";
import { FileFrame } from "../frames/FileFrame";
import { FolderFrame } from "../frames/FolderFrame";
import { discardFrameState } from "../frames/frameState";
import { NoteFrame } from "../frames/NoteFrame";
import { GroupFrame } from "../frames/GroupFrame";
import { TrashFrame } from "../frames/TrashFrame";
import { ContextMenuProvider } from "../menus/ContextMenu";
import { action, separator, submenu, type MenuItem } from "../menus/types";
import { CommandPalette } from "../palette/CommandPalette";
import { MiniPlayer } from "../player/MiniPlayer";
import { QuickLook, type QuickLookRequest } from "../quicklook/QuickLook";
import { Button } from "../ui/Button";
import { Loading } from "../ui/Loading";
import { WorkspaceContext, type Workspace } from "../workspace/WorkspaceContext";
import { Dock } from "./Dock";
import { Notices, useNotices } from "./Notices";
import { FOLDER_SIZE, folderObject, starterBoard } from "./objects";
import { PlacesPanel } from "./PlacesPanel";
import { InfoDialog, type InfoRequest } from "./InfoDialog";
import { LocateDialog } from "./LocateDialog";
import { paletteItems } from "./paletteItems";
import { ShortcutSheet } from "./ShortcutSheet";
import { useTheme } from "./theme";
import { BoardHeader, TopBar } from "./TopBar";
import { useBoardActions } from "./useBoardActions";
import { useSources } from "./useSources";
import styles from "./App.module.css";
import { AuthGate } from "../auth/AuthGate";

/** The places panel's width plus its inset from the window (PlacesPanel.module.css, --chrome-inset). */
const PLACES_WIDTH = 270;
/** Floating chrome rows (--chrome-inset, then --chrome-height plus --chrome-gap per row), kept clear when fitting objects. */
const CHROME_TOP = 60;
const CHROME_BOTTOM = 60;
/** Below 720px the navigator stacks above the dock, so two rows sit at the bottom. */
const CHROME_BOTTOM_STACKED = 108;

export function App() {
  return (
    <AuthGate><ContextMenuProvider>
      <Shell />
    </ContextMenuProvider></AuthGate>
  );
}

function Shell() {
  const [theme, setTheme] = useTheme();
  const { state: sources, reload: reloadSources } = useSources();
  const sourcesById = useMemo(
    () => new Map<string, Source>(sources.status === "ready" ? sources.sources.map(source => [source.id, source]) : []),
    [sources],
  );
  const seed = useCallback(() => (sources.status === "ready" ? starterBoard(sources.sources, window.innerWidth >= 900 ? PLACES_WIDTH : 0) : null), [sources]);
  const session = useBoardSession(seed);
  const { document: board, dispatch } = session;

  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [quickLook, setQuickLook] = useState<QuickLookRequest | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [locating, setLocating] = useState<string | null>(null);
  const [info, setInfo] = useState<InfoRequest | null>(null);
  const [placesOpen, setPlacesOpen] = useState(() => window.innerWidth >= 900);
  // On narrow screens the panel overlays the board temporarily instead of reserving space.
  const wide = useMediaQuery("(min-width: 720px)");
  const { notices, notify, dismiss } = useNotices();
  const boardRef = useRef<BoardHandle>(null);


  // Folder frames keep their selection and scroll outside the board document;
  // forget it once a frame leaves the board, however it was removed.
  const frameIds = useRef(new Set<string>());
  useEffect(() => {
    const current = new Set(board.objects.map(object => object.id));
    for (const id of frameIds.current) if (!current.has(id)) discardFrameState(id);
    frameIds.current = current;
  }, [board.objects]);

  // A source that comes back online refills the frames that couldn't reach it.
  const onlineSources = useRef(new Set<string>());
  useEffect(() => {
    if (sources.status !== "ready") return;
    const online = new Set(sources.sources.filter(source => source.status === "ok").map(source => source.id));
    for (const id of online) if (!onlineSources.current.has(id)) retryFailedListings(id);
    onlineSources.current = online;
  }, [sources]);

  useEffect(() => {
    if (session.notice) notify(session.notice);
  }, [session.notice, notify]);

  const { addObjects, revealObject, openFolder, openFile, openSource, openTrash, addNote, dropOnBoard } = useBoardActions({
    objects: board.objects, dispatch, boardRef, onSelect: setSelection, notify,
  });

  const sourceLookup = useCallback((id: string) => sourcesById.get(id), [sourcesById]);
  const sourceName = useCallback((id: string) => sourcesById.get(id)?.name ?? id, [sourcesById]);

  // Frames and pinned files follow what they show when it's renamed or moved.
  const objectsRef = useRef(board.objects);
  objectsRef.current = board.objects;
  const relocate = useCallback((sourceId: string, from: string, to: string, toSourceId = sourceId) => {
    for (const object of objectsRef.current) {
      if ((object.kind !== "folder" && object.kind !== "file") || object.sourceId !== sourceId) continue;
      const path = relocatedPath(object.path, from, to);
      if (path !== null && (path !== object.path || toSourceId !== sourceId)) dispatch({ type: "update", id: object.id, patch: { path, sourceId: toSourceId } });
    }
  }, [dispatch]);
  const sourceList = useMemo(() => (sources.status === "ready" ? sources.sources : []), [sources]);
  const files = useFileOperationsHost({
    source: sourceLookup, sources: sourceList, sourceName, notify, onRelocated: relocate, onShow: (sourceId, dir) => openFolder(sourceId, dir),
  });
  useEffect(() => void refreshJobs(), []);
  const undoRef = useRef(files.operations.undo);
  undoRef.current = files.operations.undo;

  const fileDrag = useFileDrag({ source: sourceLookup, onDropOnBoard: dropOnBoard, onTransfer: files.operations.transfer });

  const workspace = useMemo<Workspace>(() => ({
    source: sourceLookup,
    sourceName,
    openFolder,
    openFile,
    quickLook: (sourceId, entries, index) => setQuickLook({ sourceId, entries, index }),
    locate: setLocating,
    getInfo: (sourceId, paths) => setInfo({ sourceId, paths }),
    beginFileDrag: fileDrag.begin,
    notify,
    files: files.operations,
  }), [fileDrag.begin, files.operations, notify, openFile, openFolder, sourceLookup, sourceName]);

  const updateObject = useCallback((id: string, patch: ObjectPatch) => dispatch({ type: "update", id, patch }), [dispatch]);
  const removeObject = useCallback((id: string) => {
    dispatch({ type: "remove", ids: [id] });
    setSelection(current => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, [dispatch]);

  const renderObject = useCallback((object: BoardObject, { detail, selected }: ObjectRenderState) => {
    switch (object.kind) {
      case "folder": return <FolderFrame object={object} detail={detail} selected={selected} onChange={updateObject} onClose={removeObject} />;
      case "file": return <FileFrame object={object} detail={detail} selected={selected} onClose={removeObject} />;
      case "note": return <NoteFrame object={object} detail={detail} selected={selected} onChange={updateObject} onClose={removeObject} />;
      case "group": return <GroupFrame object={object} detail={detail} selected={selected} onChange={updateObject} />;
      case "trash": return <TrashFrame object={object} detail={detail} selected={selected} onClose={removeObject} />;
    }
  }, [removeObject, updateObject]);

  const locatingObject = board.objects.find((object): object is FolderObject | FileObject =>
    object.id === locating && (object.kind === "folder" || object.kind === "file"));

  const availableSources = useMemo(
    () => (sources.status === "ready" ? sources.sources.filter(source => source.status === "ok") : []),
    [sources],
  );

  const canvasMenu = useCallback((world: Point): MenuItem[] => [
    action("note", "New note here", () => addNote(world), { icon: "note" }),
    action("group", "New group here", () => boardRef.current?.newGroup(world), { icon: "group" }),
    submenu("open", "Open source here", availableSources.map(source => action(source.id, source.name, () => {
      addObjects([folderObject(source.id, ROOT_PATH, { x: Math.round(world.x), y: Math.round(world.y), ...FOLDER_SIZE })]);
    }, { icon: "drive" })), { icon: "folder", disabled: availableSources.length === 0 ? "No sources are online" : false }),
    separator("s1"),
    action("fit", "Zoom to fit", () => boardRef.current?.fitAll(), { icon: "fit", shortcut: "⇧1" }),
    action("reset", "Zoom to 100%", () => boardRef.current?.zoomTo(1), { shortcut: "⇧0" }),
  ], [addNote, addObjects, availableSources]);

  const createBoard = useCallback(() => {
    session.create(uniqueBoardName("Untitled board", session.boards), emptyDocument()).catch(() => notify("Couldn't create the board."));
  }, [notify, session]);

  // App-wide shortcuts.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "k") setPaletteOpen(open => !open);
      else if (command && event.key === "\\") setPlacesOpen(open => !open);
      else if (event.key === "?" && !command && !event.altKey && !isEditable(event.target)) setShortcutsOpen(true);
      else if (command && !event.shiftKey && event.key.toLowerCase() === "z" && !isEditable(event.target)) undoRef.current();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The palette searches folders in loaded listings; make sure every source's
  // top level is among them, and refresh results as listings arrive.
  useEffect(() => {
    if (paletteOpen) availableSources.forEach(source => prefetchListing(source.id, ROOT_PATH));
  }, [availableSources, paletteOpen]);
  const listings = useSyncExternalStore(subscribeAllListings, listingsVersion);

  const palette = useMemo(() => {
    if (!paletteOpen) return [];
    return paletteItems(
      {
        sources: availableSources,
        objects: board.objects,
        boards: session.boards.filter(item => item.id !== session.current?.id),
        folders: knownFolders(),
        sourceName: workspace.sourceName,
        placesOpen,
        theme,
      },
      {
        openSource,
        openFolder,
        revealObject,
        switchBoard: session.switchTo,
        newNote: () => addNote(),
        newGroup: () => boardRef.current?.newGroup(),
        newBoard: createBoard,
        fitAll: () => boardRef.current?.fitAll(),
        zoomToActual: () => boardRef.current?.zoomTo(1),
        showShortcuts: () => setShortcutsOpen(true),
        togglePlaces: () => setPlacesOpen(open => !open),
        setTheme,
      },
    );
    // `listings` changes as folders load, so the folder list stays current.
  }, [addNote, availableSources, board.objects, createBoard, listings, openFolder, openSource, paletteOpen, placesOpen, revealObject, session, setTheme, theme, workspace.sourceName]);

  const emptyState = session.status === "ready" && (
    <div className={styles.empty}>
      <h1>This board is empty</h1>
      <p>Open a source to browse it here, or drop folders and files from another board.</p>
      <div className={styles.emptyActions}>
        {availableSources.map(source => (
          <Button key={source.id} icon="drive" onClick={() => openSource(source)}>{source.name}</Button>
        ))}
        <Button variant="ghost" icon="note" onClick={() => addNote()}>New note</Button>
      </div>
    </div>
  );

  const boardHeader = {
    boardName: session.current?.name ?? "",
    saveState: session.saveState,
    placesOpen,
    onTogglePlaces: () => setPlacesOpen(open => !open),
  };

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div className={styles.app}>
        <main className={styles.stage}>
          <Board
            ref={boardRef}
            document={board}
            dispatch={dispatch}
            selection={selection}
            onSelectionChange={setSelection}
            renderObject={renderObject}
            canvasMenu={canvasMenu}
            emptyState={emptyState}
            safeArea={{ top: CHROME_TOP, right: 0, bottom: wide ? CHROME_BOTTOM : CHROME_BOTTOM_STACKED, left: placesOpen && wide ? PLACES_WIDTH : 0 }}
          />
        </main>

        <TopBar {...boardHeader} onOpenPalette={() => setPaletteOpen(true)} />

        {placesOpen && (
          <div className={styles.places}>
            <PlacesPanel
              header={<BoardHeader {...boardHeader} />}
              theme={theme}
              onThemeChange={setTheme}
              sources={sources}
              onRetrySources={reloadSources}
              onOpenSource={source => openSource(source)}
              onOpenSourceInNewFrame={source => openSource(source, true)}
              onOpenTrash={source => openTrash(source.id)}
              boards={session.boards}
              currentBoardId={session.current?.id ?? null}
              onSwitchBoard={session.switchTo}
              onCreateBoard={createBoard}
              onRenameBoard={(id, name) => session.rename(id, name).catch(() => notify("Couldn't rename the board."))}
              onDuplicateBoard={id => session.duplicate(id).catch(() => notify("Couldn't duplicate the board."))}
              onDeleteBoard={id => session.remove(id).catch(() => notify("Couldn't delete the board."))}
              objects={board.objects}
              sourceName={workspace.sourceName}
              onRevealObject={revealObject}
            />
          </div>
        )}

        <div className={styles.bottom}>
          <Notices notices={notices} onDismiss={dismiss} />
          <MiniPlayer />
          <Dock
            onOpenFolder={() => setPaletteOpen(true)}
            onNewNote={() => addNote()}
            onFitAll={() => boardRef.current?.fitAll()}
            canFit={board.objects.length > 0}
          />
        </div>

        {session.status === "loading" && <div className={styles.loading}><Loading label="Opening board…" /></div>}
        {session.status === "error" && (
          <div className={styles.failure} role="alert">
            <h1>Folderplane couldn't start</h1>
            <p>{session.error}</p>
            <Button variant="primary" onClick={() => window.location.reload()}>Reload</Button>
          </div>
        )}

        {quickLook && (
          <QuickLook
            request={quickLook}
            onIndexChange={index => setQuickLook(current => current && { ...current, index })}
            onPin={(sourceId, entry) => {
              setQuickLook(null);
              openFile(sourceId, entry);
            }}
            onClose={() => setQuickLook(null)}
          />
        )}
        {paletteOpen && <CommandPalette items={palette} onClose={() => setPaletteOpen(false)} />}
        {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
        {info && (
          <InfoDialog
            request={info}
            source={sourcesById.get(info.sourceId)}
            sourceName={workspace.sourceName(info.sourceId)}
            onNotify={notify}
            onClose={() => setInfo(null)}
          />
        )}
        {locatingObject && (
          <LocateDialog
            object={locatingObject}
            sources={sources.status === "ready" ? sources.sources : []}
            sourceName={workspace.sourceName}
            onChoose={(sourceId, path) => {
              setLocating(null);
              // Back and forward history belongs to the old location.
              discardFrameState(locatingObject.id);
              updateObject(locatingObject.id, { sourceId, path });
            }}
            onClose={() => setLocating(null)}
          />
        )}
        {files.dialogs}
        {fileDrag.ghost}
      </div>
    </WorkspaceContext.Provider>
  );
}
