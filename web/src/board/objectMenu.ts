import { action, separator, submenu, type MenuItem } from "../menus/types";
import type { Arrangement, BoardInteraction } from "./BoardContext";

/** The objects a command on `id` applies to: the whole selection if `id` is part of it. */
export function targetsOf(board: BoardInteraction, id: string): string[] {
  const selection = board.selection();
  return selection.has(id) && selection.size > 1 ? [...selection] : [id];
}

export function arrangeMenu(board: BoardInteraction, ids: readonly string[]): MenuItem {
  const arrange = (arrangement: Arrangement) => () => board.arrange(ids, arrangement);
  // Distributing needs something in between the outermost two.
  const distribute = ids.length >= 3 ? [
    separator("distribute"),
    action("distribute-x", "Distribute horizontally", arrange("distribute-x")),
    action("distribute-y", "Distribute vertically", arrange("distribute-y")),
  ] : [];
  return submenu("arrange", "Arrange", [
    action("left", "Align left edges", arrange("left")),
    action("center", "Align centres horizontally", arrange("center")),
    action("right", "Align right edges", arrange("right")),
    separator("align-y"),
    action("top", "Align top edges", arrange("top")),
    action("middle", "Align centres vertically", arrange("middle")),
    action("bottom", "Align bottom edges", arrange("bottom")),
    ...distribute,
    separator("tidy"),
    action("tidy", "Tidy up", arrange("tidy"), { icon: "tidy" }),
  ], { icon: "tidy" });
}

/**
 * Items every object's menu ends with: focus, arranging and grouping the
 * selection, and removing it. `removeLabel` names removal for this kind of
 * object, e.g. "Close frame" or "Delete note".
 */
export function objectMenu(board: BoardInteraction, id: string, focused: boolean, removeLabel: string): MenuItem[] {
  const ids = targetsOf(board, id);
  const many = ids.length > 1;
  return [
    action("focus", focused ? "Exit focus" : "Focus", () => board.toggleFocus(id), {
      icon: focused ? "restore" : "maximize",
      shortcut: focused ? "esc" : "↵",
    }),
    ...(many ? [arrangeMenu(board, ids)] : []),
    action("group", many ? `Group ${ids.length} objects` : "Put in a group", () => board.group(ids), { icon: "group" }),
    separator("remove"),
    action("remove", many ? `Remove ${ids.length} objects` : removeLabel, () => board.remove(ids), { icon: "close", shortcut: "⌫" }),
  ];
}
