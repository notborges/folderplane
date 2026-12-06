import { useState, type RefObject } from "react";
import type { JobAction } from "../api/jobs";
import type { Entry } from "../files/types";
import { getCopiedFiles, setCopiedFiles } from "../operations/fileClipboard";
import { useWorkspace } from "../workspace/WorkspaceContext";
import type { RenameState } from "./entryView";
import type { FolderEdits } from "./folderMenus";
import type { FolderController } from "./useFolderController";

/** File actions and inline renaming for a folder, independent of its layout. */
export function useFolderEditing(controller: FolderController, scrollRef: RefObject<HTMLDivElement | null>) {
  const { object } = controller;
  const workspace = useWorkspace();
  const files = workspace.files;
  const blocked = files.readOnlyReason(object.sourceId);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);

  function refocus() {
    scrollRef.current?.focus({ preventScroll: true });
  }

  function refuse(reason: string) {
    workspace.notify(reason, { tone: "warning" });
  }

  function startRename(entry: Entry) {
    if (blocked) refuse(blocked);
    else setRenamingPath(entry.path);
  }

  function trashItems(targets: Entry[]) {
    if (targets.length === 0) return;
    if (blocked) refuse(blocked);
    else void files.trash(object.sourceId, targets);
  }

  async function newFolder() {
    if (blocked) {
      refuse(blocked);
      return;
    }
    const created = await files.createFolder(object.sourceId, object.path);
    if (!created) return;
    controller.selectPaths([created.path], created.path);
    setRenamingPath(created.path);
  }

  function copyItems(targets: Entry[]) {
    if (targets.length > 0) setCopiedFiles({ sourceId: object.sourceId, entries: targets });
  }

  function duplicateItems(targets: Entry[]) {
    if (blocked) refuse(blocked);
    else void files.duplicate(object.sourceId, targets);
  }

  function paste(action: JobAction) {
    const copied = getCopiedFiles();
    if (!copied) return;
    const reason = blocked ?? (action === "move" ? files.readOnlyReason(copied.sourceId) : null);
    if (reason) {
      refuse(reason);
      return;
    }
    // Moved files aren't where they were copied from any more.
    if (action === "move") setCopiedFiles(null);
    void files.transfer(action, copied.sourceId, copied.entries, { sourceId: object.sourceId, dir: object.path });
  }

  const edits: FolderEdits = {
    blocked, rename: startRename, trash: trashItems, newFolder: () => void newFolder(), copy: copyItems, duplicate: duplicateItems, paste,
  };

  const rename: RenameState | null = renamingPath === null ? null : {
    path: renamingPath,
    submit: async (entry, name) => {
      const result = await files.rename(object.sourceId, entry, name);
      if ("error" in result) return result.error;
      setRenamingPath(null);
      controller.selectPaths([result.entry.path], result.entry.path);
      refocus();
      return null;
    },
    cancel: () => {
      setRenamingPath(null);
      refocus();
    },
  };

  return { edits, rename };
}
