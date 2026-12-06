import type { BoardSummary } from "../api/boards";
import type { Source } from "../api/sources";
import type { BoardObject } from "../board/model";
import { FileIcon } from "../files/FileIcon";
import { describeParent, folderName, ROOT_PATH } from "../files/paths";
import type { Entry } from "../files/types";
import type { PaletteItem } from "../palette/CommandPalette";
import type { ThemePreference } from "./theme";

export interface PaletteCommands {
  openSource: (source: Source) => void;
  openFolder: (sourceId: string, path: string) => void;
  revealObject: (id: string) => void;
  switchBoard: (id: string) => void;
  newNote: () => void;
  newGroup: () => void;
  newBoard: () => void;
  fitAll: () => void;
  zoomToActual: () => void;
  showShortcuts: () => void;
  togglePlaces: () => void;
  setTheme: (theme: ThemePreference) => void;
}

interface PaletteContent {
  sources: readonly Source[];
  objects: readonly BoardObject[];
  /** Boards other than the open one. */
  boards: readonly BoardSummary[];
  /** Folders seen in loaded listings. */
  folders: ReadonlyArray<{ sourceId: string; entry: Entry }>;
  sourceName: (id: string) => string;
  placesOpen: boolean;
  theme: ThemePreference;
}

/** Everything ⌘K can jump to or run, in the order its sections appear. */
export function paletteItems(content: PaletteContent, commands: PaletteCommands): PaletteItem[] {
  const { sources, objects, boards, folders, sourceName, placesOpen, theme } = content;
  return [
    ...sources.map(source => ({ id: `source-${source.id}`, section: "Sources", label: source.name, detail: "Source", icon: "drive" as const, run: () => commands.openSource(source) })),
    ...objects.flatMap((object): PaletteItem[] => {
      if (object.kind === "note") return [];
      if (object.kind === "group") {
        return [{ id: `object-${object.id}`, section: "On this board", label: object.name || "Group", detail: "Group", icon: "group", run: () => commands.revealObject(object.id) }];
      }
      if (object.kind === "trash") {
        return [{ id: `object-${object.id}`, section: "On this board", label: "Trash", detail: sourceName(object.sourceId), icon: "trash", run: () => commands.revealObject(object.id) }];
      }
      return [{
        id: `object-${object.id}`,
        section: "On this board",
        label: folderName(object.path, sourceName(object.sourceId)),
        detail: object.path === ROOT_PATH ? "Source" : describeParent(sourceName(object.sourceId), object.path),
        icon: object.kind === "folder" ? "folder" : "file",
        run: () => commands.revealObject(object.id),
      }];
    }),
    { id: "cmd-note", section: "Commands", label: "New note", icon: "note", run: commands.newNote },
    { id: "cmd-group", section: "Commands", label: "New group", icon: "group", run: commands.newGroup },
    { id: "cmd-board", section: "Commands", label: "New board", icon: "board", run: commands.newBoard },
    { id: "cmd-fit", section: "Commands", label: "Zoom to fit", icon: "fit", shortcut: "⇧1", run: commands.fitAll },
    { id: "cmd-100", section: "Commands", label: "Zoom to 100%", icon: "zoomIn", shortcut: "⇧0", run: commands.zoomToActual },
    { id: "cmd-shortcuts", section: "Commands", label: "Keyboard shortcuts", icon: "command", shortcut: "?", run: commands.showShortcuts },
    { id: "cmd-places", section: "Commands", label: placesOpen ? "Hide places" : "Show places", icon: "sidebar", shortcut: "⌘\\", run: commands.togglePlaces },
    {
      id: "cmd-theme",
      section: "Commands",
      label: `Use ${theme === "dark" ? "light" : "dark"} theme`,
      icon: theme === "dark" ? "sun" : "moon",
      run: () => commands.setTheme(theme === "dark" ? "light" : "dark"),
    },
    ...boards.map(board => ({ id: `board-${board.id}`, section: "Boards", label: board.name, detail: "Board", icon: "board" as const, run: () => commands.switchBoard(board.id) })),
    ...folders.map(({ sourceId, entry }) => ({
      id: `folder-${sourceId}-${entry.path}`,
      section: "Folders",
      label: entry.name,
      detail: describeParent(sourceName(sourceId), entry.path),
      icon: <FileIcon entry={entry} size={16} />,
      run: () => commands.openFolder(sourceId, entry.path),
    })),
  ];
}
