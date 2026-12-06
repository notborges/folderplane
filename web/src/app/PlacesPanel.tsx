import { useState, type PointerEvent, type ReactNode } from "react";
import type { BoardSummary } from "../api/boards";
import type { Source } from "../api/sources";
import type { BoardObject } from "../board/model";
import { formatSize } from "../files/format";
import { folderName, parentPath, ROOT_PATH } from "../files/paths";
import { isContextMenuKey, useContextMenu } from "../menus/ContextMenu";
import { action, separator, submenu } from "../menus/types";
import { IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { SegmentedControl } from "../ui/SegmentedControl";
import { BOARD_NAME_MAX, boardNameProblem } from "../board/boardNames";
import { useWorkspace } from "../workspace/WorkspaceContext";
import type { ThemePreference } from "./theme";
import type { SourcesState } from "./useSources";
import styles from "./PlacesPanel.module.css";

interface PlacesPanelProps {
  /** The board header, which moves into the panel while it is open. */
  header: ReactNode;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  sources: SourcesState;
  onRetrySources: () => void;
  onOpenSource: (source: Source) => void;
  onOpenSourceInNewFrame: (source: Source) => void;
  onOpenTrash: (source: Source) => void;
  boards: readonly BoardSummary[];
  currentBoardId: string | null;
  onSwitchBoard: (id: string) => void;
  onCreateBoard: () => void;
  onRenameBoard: (id: string, name: string) => void;
  onDuplicateBoard: (id: string) => void;
  onDeleteBoard: (id: string) => void;
  objects: readonly BoardObject[];
  sourceName: (id: string) => string;
  onRevealObject: (id: string) => void;
}

const THEME_OPTIONS = [
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "system", label: "Match system", icon: "monitor" },
] as const;

/** Sources, boards and what is on the current board. */
export function PlacesPanel(props: PlacesPanelProps) {
  const { sources, boards, currentBoardId, objects } = props;
  const workspace = useWorkspace();
  const contextMenu = useContextMenu();
  const [renaming, setRenaming] = useState<string | null>(null);
  const shownSources = sources.status === "ready" ? sources.sources.filter(source => source.status !== "disabled") : [];

  function boardMenu(board: BoardSummary) {
    return [
      action("open", "Open", () => props.onSwitchBoard(board.id), { disabled: board.id === currentBoardId }),
      action("rename", "Rename…", () => setRenaming(board.id), { icon: "rename" }),
      action("duplicate", "Duplicate", () => props.onDuplicateBoard(board.id), { icon: "copy" }),
      separator("s"),
      submenu("delete", "Delete board", [
        action("confirm", `Delete “${board.name}” permanently`, () => props.onDeleteBoard(board.id), { danger: true }),
      ], { disabled: boards.length === 1 ? "It's the only board" : false }),
    ];
  }

  return (
    <nav className={styles.panel} aria-label="Places">
      <div className={styles.header}>{props.header}</div>

      <div className={styles.body}>
        <Section title="Sources">
          {sources.status === "loading" && <p className={styles.hint}>Loading…</p>}
          {sources.status === "error" && (
            <div className={styles.hint}>
              {sources.message} <button type="button" className={styles.link} onClick={props.onRetrySources}>Try again</button>
            </div>
          )}
          {sources.status === "ready" && shownSources.length === 0 && <p className={styles.hint}>No sources are configured.</p>}
          {shownSources.map(source => (
            <SourceRow
              key={source.id}
              source={source}
              onOpen={() => props.onOpenSource(source)}
              onDragStart={event => workspace.beginFileDrag(event, () => ({
                sourceId: source.id,
                fromPath: "",
                entries: [{ name: source.name, path: ROOT_PATH, kind: "directory", size: 0, modifiedAt: "" }],
              }))}
              onMenu={at => contextMenu.open(at, [
                action("open", "Show on board", () => props.onOpenSource(source), { icon: "folder", disabled: source.status !== "ok" ? "Offline" : false }),
                action("new", "Open in new frame", () => props.onOpenSourceInNewFrame(source), { icon: "board", disabled: source.status !== "ok" ? "Offline" : false }),
                ...(source.readOnly ? [] : [separator("trash-separator"), action("trash", "Open Trash", () => props.onOpenTrash(source), { icon: "trash", disabled: source.status !== "ok" ? "Offline" : false })]),
              ], source.name)}
            />
          )).flatMap((row, index) => {
            const source = shownSources[index]!;
            if (source.readOnly || source.status !== "ok") return [row];
            return [row, (
              <button key={`${source.id}-trash`} type="button" className={styles.trashRow} onClick={() => props.onOpenTrash(source)}>
                <Icon name="trash" size="sm" className={styles.rowIcon} />
                <span className={styles.rowLabel}>Trash</span>
              </button>
            )];
          })}
        </Section>

        <Section
          title="Boards"
          action={<IconButton icon="plus" label="New board" size="small" onClick={props.onCreateBoard} />}
        >
          {boards.map(board => renaming === board.id ? (
            <RenameField
              key={board.id}
              initial={board.name}
              problem={name => (name === board.name ? null : boardNameProblem(name, boards, board.id))}
              onDone={name => {
                setRenaming(null);
                if (name !== null && name !== board.name) props.onRenameBoard(board.id, name);
              }}
            />
          ) : (
            <Row
              key={board.id}
              icon="board"
              label={board.name}
              current={board.id === currentBoardId}
              onClick={() => props.onSwitchBoard(board.id)}
              onDoubleClick={() => setRenaming(board.id)}
              onMenu={at => contextMenu.open(at, boardMenu(board), board.name)}
            />
          ))}
        </Section>

        {objects.length > 0 && (
          <Section title="On this board" grow>
            {[...objects].reverse().map(object => (
              <Row
                key={object.id}
                {...describeObject(object, props.sourceName)}
                onClick={() => props.onRevealObject(object.id)}
              />
            ))}
          </Section>
        )}
      </div>

      <footer className={styles.footer}>
        <span>Theme</span>
        <SegmentedControl label="Theme" value={props.theme} options={THEME_OPTIONS} onChange={props.onThemeChange} />
      </footer>
    </nav>
  );
}

/** How an object on the board reads in the list: notes by their first line, groups by name, the rest by location. */
function describeObject(object: BoardObject, sourceName: (id: string) => string): { icon: IconName; label: string; detail?: string | undefined } {
  switch (object.kind) {
    case "note": return { icon: "note", label: object.text.split("\n", 1)[0]?.trim() || "Note" };
    case "group": return { icon: "group", label: object.name || "Group" };
    case "trash": return { icon: "trash", label: "Trash", detail: sourceName(object.sourceId) };
    case "folder":
    case "file":
      return {
        icon: object.kind,
        label: folderName(object.path, sourceName(object.sourceId)),
        detail: objectLocation(object.sourceId, object.path, sourceName),
      };
  }
}

function objectLocation(sourceId: string, path: string, sourceName: (id: string) => string): string {
  const parent = parentPath(path);
  return path === "." ? "Source" : parent === "." ? sourceName(sourceId) : folderName(parent, "");
}

function Section({ title, action: headerAction, grow = false, children }: { title: string; action?: ReactNode; grow?: boolean; children: ReactNode }) {
  return (
    <section className={styles.section} data-grow={grow || undefined}>
      <header className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {headerAction}
      </header>
      <div className={styles.rows}>{children}</div>
    </section>
  );
}

interface RowProps {
  icon: IconName;
  label: string;
  detail?: string | undefined;
  current?: boolean;
  onClick: () => void;
  onDoubleClick?: () => void;
  onMenu?: (at: { x: number; y: number } | Element) => void;
}

function Row({ icon, label, detail, current = false, onClick, onDoubleClick, onMenu }: RowProps) {
  return (
    <button
      type="button"
      className={styles.row}
      aria-current={current || undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onMenu && (event => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      })}
      onKeyDown={onMenu && (event => {
        if (isContextMenuKey(event)) {
          event.preventDefault();
          onMenu(event.currentTarget);
        }
      })}
    >
      <Icon name={icon} size="md" className={styles.rowIcon} />
      <span className={styles.rowLabel}>{label}</span>
      {detail && <span className={styles.rowDetail}>{detail}</span>}
    </button>
  );
}

interface SourceRowProps {
  source: Source;
  onOpen: () => void;
  /** Dragging a source onto the board opens it there, like dragging a folder out of a frame. */
  onDragStart: (event: PointerEvent) => void;
  onMenu: (at: { x: number; y: number }) => void;
}

function SourceRow({ source, onOpen, onDragStart, onMenu }: SourceRowProps) {
  const offline = source.status !== "ok";
  const used = source.totalBytes && source.freeBytes !== null ? 1 - source.freeBytes / source.totalBytes : null;
  return (
    <button
      type="button"
      className={styles.source}
      data-offline={offline || undefined}
      onClick={onOpen}
      onPointerDown={event => {
        if (event.button === 0 && !offline) onDragStart(event);
      }}
      disabled={offline}
      title={offline ? `${source.name} is offline or not mounted` : undefined}
      onContextMenu={event => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <span className={styles.sourceLine}>
        <Icon name={offline ? "alert" : "drive"} size="md" className={styles.rowIcon} />
        <span className={styles.rowLabel}>{source.name}</span>
        {source.readOnly && <Icon name="lock" size="xs" className={styles.lock} />}
      </span>
      {offline ? (
        <span className={styles.capacity}>Offline</span>
      ) : used !== null && (
        <>
          <span className={styles.meter} aria-hidden="true">
            <span style={{ width: `${Math.round(used * 100)}%` }} data-high={used > 0.9 || undefined} />
          </span>
          <span className={styles.capacity}>{formatSize(source.freeBytes!)} free of {formatSize(source.totalBytes!)}</span>
        </>
      )}
    </button>
  );
}

interface RenameFieldProps {
  initial: string;
  /** Why a name can't be used, shown under the field while typing. */
  problem: (name: string) => string | null;
  /** The new name, or null when renaming was cancelled or the name can't be used. */
  onDone: (name: string | null) => void;
}

function RenameField({ initial, problem, onDone }: RenameFieldProps) {
  const [value, setValue] = useState(initial);
  const error = problem(value);
  const finish = () => onDone(error ? null : value.trim());
  return (
    <div className={styles.renameField}>
      <input
        className={styles.rename}
        value={value}
        autoFocus
        aria-label="Board name"
        aria-invalid={error !== null || undefined}
        aria-describedby={error ? "board-name-problem" : undefined}
        maxLength={BOARD_NAME_MAX + 20}
        onFocus={event => event.currentTarget.select()}
        onChange={event => setValue(event.target.value)}
        onBlur={finish}
        onKeyDown={event => {
          event.stopPropagation();
          // Enter on a name that can't be used keeps the field open so it can be fixed.
          if (event.key === "Enter" && !error) finish();
          else if (event.key === "Escape") onDone(null);
        }}
      />
      {error && <p id="board-name-problem" className={styles.renameProblem} role="alert">{error}</p>}
    </div>
  );
}
