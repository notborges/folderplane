import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type Dispatch } from "react";
import {
  BoardConflict,
  createBoard,
  deleteBoard,
  getBoard,
  listBoards,
  saveBoard,
  type BoardSummary,
} from "../api/boards";
import { errorMessage } from "../api/http";
import { uniqueBoardName } from "./boardNames";
import { emptyDocument, parseDocument } from "./document";
import { type BoardDocument } from "./model";
import { currentGeneration } from "../api/session";
import { boardReducer, type BoardAction } from "./reducer";

export type SaveState = "saved" | "saving" | "unsaved" | "error";

export interface BoardSession {
  status: "loading" | "ready" | "error";
  error: string | null;
  boards: BoardSummary[];
  current: BoardSummary | null;
  document: BoardDocument;
  dispatch: Dispatch<BoardAction>;
  saveState: SaveState;
  /** Set when another tab or device changed the board and we reloaded it. */
  notice: string | null;
  switchTo: (id: string) => void;
  create: (name: string, document?: BoardDocument) => Promise<void>;
  /** Copies a board, with a name like "Home copy", and opens the copy. */
  duplicate: (id: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const SAVE_DELAY_MS = 700;

export function useBoardSession(seed: () => BoardDocument | null): BoardSession {
  const identityGeneration = useRef(currentGeneration());
  const cameras = useRef(new Map<string, BoardDocument["camera"]>());
  const [document, dispatch] = useReducer(boardReducer, undefined, emptyDocument);
  const [status, setStatus] = useState<BoardSession["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [current, setCurrent] = useState<BoardSummary | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [notice, setNotice] = useState<string | null>(null);

  // The objects as last loaded from or saved to the server; changes beyond them
  // are unsaved. The camera is not compared: where each window looks is its own
  // business (kept in local storage), so panning never causes a save conflict.
  const persisted = useRef<BoardDocument["objects"] | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const [needsSeed, setNeedsSeed] = useState(false);
  const latest = useRef({ document, current });
  const seedRef = useRef(seed);
  useLayoutEffect(() => {
    latest.current = { document, current };
    seedRef.current = seed;
  });

  const show = useCallback((board: BoardSummary, document: BoardDocument) => {
    const parsed = { ...document, camera: cameras.current.get(board.id) ?? document.camera };
    persisted.current = parsed.objects;
    dispatch({ type: "replace", document: parsed });
    setCurrent({ id: board.id, name: board.name, version: board.version, updatedAt: board.updatedAt });
    setSaveState("saved");
    setStatus("ready");
  }, []);

  const open = useCallback(
    async (id: string) => {
      setStatus("loading");
      try {
        const board = await getBoard(id);
        show(board, parseDocument(board.document));
      } catch (failure) {
        setError(errorMessage(failure, "Couldn't open the board."));
        setStatus("error");
      }
    },
    [show],
  );

  const create = useCallback(
    async (name: string, initial?: BoardDocument) => {
      const board = await createBoard(name, initial ?? emptyDocument());
      setBoards((list) => [...list, board]);
      await open(board.id);
    },
    [open],
  );

  useEffect(() => {
    let cancelled = false;
    listBoards().then(
      (list) => {
        if (cancelled) return;
        setBoards(list);
        const target = list.find((board) => board.id === latest.current.current?.id) ?? list[0];
        if (target && (target.id !== latest.current.current?.id || target.version !== latest.current.current.version))
          void open(target.id);
        else if (target) setStatus("ready");
        else setNeedsSeed(true);
      },
      (failure) => {
        if (cancelled) return;
        setError(errorMessage(failure, "Could not load boards."));
        setStatus("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!needsSeed) return;
    const starter = seed();
    if (!starter) return;
    setNeedsSeed(false);
    create("Home", starter).catch((failure) => {
      setError(errorMessage(failure, "Couldn't create a board."));
      setStatus("error");
    });
  }, [needsSeed, seed, create]);

  const save = useCallback(async function saveCurrent(): Promise<void> {
    if (identityGeneration.current !== currentGeneration()) return;
    if (saving.current) {
      await saving.current;
      await saveCurrent();
      return;
    }
    const { document: snapshot, current: board } = latest.current;
    if (!board || snapshot.objects === persisted.current) return;
    setSaveState("saving");
    const work = (async () => {
      try {
        const saved = await saveBoard(board.id, board.name, snapshot, board.version);
        persisted.current = snapshot.objects;
        setCurrent({ id: saved.id, name: saved.name, version: saved.version, updatedAt: saved.updatedAt });
        latest.current.current = { id: saved.id, name: saved.name, version: saved.version, updatedAt: saved.updatedAt };
        setSaveState(latest.current.document.objects === snapshot.objects ? "saved" : "unsaved");
      } catch (failure) {
        if (failure instanceof BoardConflict) {
          const parsed = { ...parseDocument(failure.current.document), camera: latest.current.document.camera };
          persisted.current = parsed.objects;
          dispatch({ type: "replace", document: parsed });
          const resolved = {
            id: failure.current.id,
            name: failure.current.name,
            version: failure.current.version,
            updatedAt: failure.current.updatedAt,
          };
          latest.current = { document: parsed, current: resolved };
          setCurrent(resolved);
          setNotice("This board changed in another window, so the latest version was loaded.");
          setSaveState("saved");
        } else {
          setSaveState("error");
        }
      }
    })();
    saving.current = work;
    try {
      await work;
    } finally {
      if (saving.current === work) saving.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      void save();
    },
    [save],
  );

  // Debounced autosave; reschedules itself while a save is in flight.
  useEffect(() => {
    if (status !== "ready" || document.objects === persisted.current) return;
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
    const timer = setTimeout(() => void save(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [document.objects, status, save, saveState]);

  useEffect(() => {
    if (current) cameras.current.set(current.id, document.camera);
  }, [current, document.camera]);

  useEffect(() => {
    const flush = () => {
      if (window.document.visibilityState === "hidden") void save();
    };
    window.document.addEventListener("visibilitychange", flush);
    return () => window.document.removeEventListener("visibilitychange", flush);
  }, [save]);

  const switchTo = useCallback(
    (id: string) => {
      void save().then(() => open(id));
    },
    [open, save],
  );

  const rename = useCallback(
    async (id: string, name: string) => {
      const board = latest.current.current;
      if (board?.id === id) {
        const renamed = { ...board, name };
        setCurrent(renamed);
        latest.current.current = renamed;
        setBoards((list) => list.map((item) => (item.id === id ? renamed : item)));
        persisted.current = null; // force the next autosave to carry the new name
        await save();
        return;
      }
      // Another board: rewrite it with only the name changed.
      const stored = await getBoard(id);
      const saved = await saveBoard(id, name, stored.document, stored.version);
      setBoards((list) =>
        list.map((item) =>
          item.id === id ? { id, name: saved.name, version: saved.version, updatedAt: saved.updatedAt } : item,
        ),
      );
    },
    [save],
  );

  const duplicate = useCallback(
    async (id: string) => {
      const { document: shown, current: board } = latest.current;
      const source =
        board?.id === id
          ? { name: board.name, document: shown }
          : await getBoard(id).then((stored) => ({ name: stored.name, document: parseDocument(stored.document) }));
      const copy = await createBoard(uniqueBoardName(`${source.name} copy`, boards), {
        ...source.document,
        camera: cameras.current.get(id) ?? source.document.camera,
      });
      setBoards((list) => [...list, copy]);
      await save();
      await open(copy.id);
    },
    [boards, open, save],
  );

  const remove = useCallback(
    async (id: string) => {
      await deleteBoard(id);
      const remaining = boards.filter((board) => board.id !== id);
      setBoards(remaining);
      if (latest.current.current?.id === id) {
        const next = remaining[0];
        if (next) await open(next.id);
        else await create("Home", seedRef.current() ?? emptyDocument());
      }
    },
    [boards, create, open],
  );

  return {
    status,
    error,
    boards,
    current,
    document,
    dispatch,
    saveState,
    notice,
    switchTo,
    create,
    duplicate,
    rename,
    remove,
  };
}
