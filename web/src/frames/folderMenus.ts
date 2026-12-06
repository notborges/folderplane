import { downloadUrl } from "../api/content";
import type { JobAction } from "../api/jobs";
import { DEFAULT_LIST_COLUMNS, LIST_COLUMNS, type FolderObject, type ListColumn, type ViewMode } from "../board/model";
import { getDateStyle, setDateStyle } from "../files/dateStyle";
import { describeLocation } from "../files/paths";
import { nextSort, type SortKey } from "../files/sort";
import type { Entry } from "../files/types";
import { copyText } from "../lib/clipboard";
import { getCopiedFiles } from "../operations/fileClipboard";
import { action, check, label, separator, submenu, type MenuItem } from "../menus/types";
import type { Workspace } from "../workspace/WorkspaceContext";
import { COLUMN_LABELS } from "./entryLayout";
import type { FolderController } from "./useFolderController";

const SORT_OPTIONS: ReadonlyArray<{ key: SortKey; label: string }> = [
  { key: "name", label: "Name" },
  { key: "modified", label: "Date modified" },
  { key: "size", label: "Size" },
  { key: "kind", label: "Kind" },
];

function download(sourceId: string, entry: Entry) {
  const link = document.createElement("a");
  link.href = downloadUrl(sourceId, entry.path);
  link.download = entry.name;
  link.click();
}

/** Changes a folder frame offers, which need its rename field and selection. */
export interface FolderEdits {
  /** Why nothing here can be changed, or null. */
  blocked: string | null;
  rename: (entry: Entry) => void;
  trash: (entries: Entry[]) => void;
  newFolder: () => void;
  copy: (entries: Entry[]) => void;
  duplicate: (entries: Entry[]) => void;
  paste: (action: JobAction) => void;
}

/** Menu for one or more entries in a folder frame. */
export function entryMenu(controller: FolderController, workspace: Workspace, entries: Entry[], edits: FolderEdits): MenuItem[] {
  const { object } = controller;
  const [first] = entries;
  if (!first) return [];
  const single = entries.length === 1;
  const folders = entries.filter(entry => entry.kind === "directory");
  const files = entries.filter(entry => entry.kind !== "directory");
  const sourceName = workspace.sourceName(object.sourceId);

  return [
    action("open", single && first.kind === "directory" ? "Open" : single ? "Open on board" : `Open ${entries.length} items`, () => controller.openSelection(), { icon: first.kind === "directory" ? "folder" : "external", shortcut: "↵" }),
    ...(folders.length > 0 ? [action("open-frame", folders.length === 1 ? "Open in new frame" : `Open ${folders.length} folders in new frames`, () => folders.forEach(folder => controller.open(folder, { newFrame: true })), { icon: "board", shortcut: "⌘↵" })] : []),
    ...(files.length > 0 ? [action("quick-look", "Quick Look", () => controller.quickLook(files[0]), { icon: "eye", shortcut: "Space" })] : []),
    action("info", "Get Info", () => workspace.getInfo(object.sourceId, entries.map(entry => entry.path)), { icon: "info", shortcut: "⌘I" }),
    separator("s1"),
    action("download", files.length > 1 ? `Download ${files.length} files` : "Download", () => files.forEach(file => download(object.sourceId, file)), {
      icon: "download",
      disabled: files.length === 0 ? "Folder downloads come with ZIP support" : false,
    }),
    action("copy-path", single ? "Copy path" : "Copy paths", () => {
      void copyText(entries.map(entry => describeLocation(sourceName, entry.path)).join("\n"))
        .then(ok => workspace.notify(ok ? "Path copied" : "Couldn't copy to the clipboard"));
    }, { icon: "link" }),
    separator("s2"),
    action("copy", single ? "Copy" : `Copy ${entries.length} items`, () => edits.copy(entries), { icon: "copy", shortcut: "⌘C" }),
    action("duplicate", "Duplicate", () => edits.duplicate(entries), { icon: "duplicate", shortcut: "⌘D", disabled: edits.blocked ?? false }),
    action("copy-to", "Copy to…", () => workspace.files.chooseDestination(object.sourceId, entries, "copy"), { icon: "copyTo" }),
    action("move-to", "Move to…", () => workspace.files.chooseDestination(object.sourceId, entries, "move"), { icon: "moveTo", disabled: edits.blocked ?? false }),
    separator("s3"),
    action("rename", "Rename", () => edits.rename(first), { icon: "rename", shortcut: "F2", disabled: edits.blocked ?? (single ? false : "Rename one item at a time") }),
    action("trash", "Move to Trash", () => edits.trash(entries), { icon: "trash", shortcut: "⌘⌫", danger: edits.blocked === null, disabled: edits.blocked ?? false }),
  ];
}

/** Which list columns show, from the header's context menu or the folder menu. */
export function columnsMenu(object: FolderObject, onChange: (patch: Partial<FolderObject>) => void): MenuItem[] {
  const toggle = (column: ListColumn) => {
    const shown = object.columns.shown.includes(column)
      ? object.columns.shown.filter(item => item !== column)
      : LIST_COLUMNS.filter(item => item === column || object.columns.shown.includes(item));
    onChange({ columns: { ...object.columns, shown } });
  };
  return [
    label("name", "Name always shows"),
    ...LIST_COLUMNS.map(column => check(`column-${column}`, COLUMN_LABELS[column], object.columns.shown.includes(column), () => toggle(column))),
    separator("columns-sep"),
    action("reset-columns", "Reset column widths", () => onChange({ columns: { ...object.columns, widths: DEFAULT_LIST_COLUMNS.widths } })),
  ];
}

/** What ⌘C copied, named so it's clear what pasting will do. */
function pasteItems(edits: FolderEdits, workspace: Workspace): MenuItem[] {
  const copied = getCopiedFiles();
  if (!copied) return [];
  const what = copied.entries.length === 1 ? `“${copied.entries[0]!.name}”` : `${copied.entries.length} items`;
  const stuck = edits.blocked ?? workspace.files.readOnlyReason(copied.sourceId);
  return [
    action("paste", `Paste ${what}`, () => edits.paste("copy"), { icon: "paste", shortcut: "⌘V", disabled: edits.blocked ?? false }),
    action("paste-move", `Move ${what} here`, () => edits.paste("move"), { icon: "moveTo", shortcut: "⌥⌘V", disabled: stuck ?? false }),
  ];
}

/** Menu for a folder frame's empty space and its "more" button. */
export function folderMenu(controller: FolderController, workspace: Workspace, onChange: (patch: Partial<FolderObject>) => void, edits?: FolderEdits): MenuItem[] {
  const exactDates = getDateStyle() === "exact";
  const { object } = controller;
  const sourceName = workspace.sourceName(object.sourceId);
  const viewItem = (view: ViewMode, label: string, shortcut: string) =>
    check(`view-${view}`, label, object.view === view, () => onChange({ view }), shortcut);

  return [
    ...(edits ? [
      action("new-folder", "New folder", edits.newFolder, { icon: "newFolder", shortcut: "⌥⌘N", disabled: edits.blocked ?? false }),
      ...pasteItems(edits, workspace),
      separator("s0"),
    ] : []),
    submenu("view", "View as", [viewItem("list", "List", "⌥⌘1"), viewItem("grid", "Thumbnails", "⌥⌘2")], { icon: "grid" }),
    submenu("sort", "Sort by", [
      ...SORT_OPTIONS.map(option => check(`sort-${option.key}`, option.label, object.sort.key === option.key, () => onChange({ sort: nextSort(object.sort, option.key) }))),
      separator("sort-sep"),
      check("sort-asc", "Ascending", object.sort.direction === "asc", () => onChange({ sort: { ...object.sort, direction: "asc" } })),
      check("sort-desc", "Descending", object.sort.direction === "desc", () => onChange({ sort: { ...object.sort, direction: "desc" } })),
    ], { icon: "list" }),
    ...(object.view === "list" ? [submenu("columns", "Columns", columnsMenu(object, onChange), { icon: "list" })] : []),
    check("hidden", "Show hidden files", object.showHidden, () => onChange({ showHidden: !object.showHidden })),
    check("exact-dates", "Show exact dates", exactDates, () => setDateStyle(exactDates ? "relative" : "exact")),
    separator("s1"),
    action("info", "Get Info", () => workspace.getInfo(object.sourceId, [object.path]), { icon: "info" }),
    action("refresh", "Refresh", controller.refresh, { icon: "refresh" }),
    action("duplicate-frame", "Open in new frame", () => workspace.openFolder(object.sourceId, object.path, object.id), { icon: "board" }),
    action("copy-path", "Copy path", () => {
      void copyText(describeLocation(sourceName, object.path)).then(ok => workspace.notify(ok ? "Path copied" : "Couldn't copy to the clipboard"));
    }, { icon: "link" }),
  ];
}
