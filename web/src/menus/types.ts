import type { IconName } from "../ui/Icon";

export interface ActionItem {
  type: "action";
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: string;
  /** `true`, or a short reason shown as the item's hint. */
  disabled?: boolean | string;
  danger?: boolean;
  onSelect: () => void;
}

export interface SubmenuItem {
  type: "submenu";
  id: string;
  label: string;
  icon?: IconName;
  items: MenuItem[];
  disabled?: boolean | string;
}

export interface CheckItem {
  type: "check";
  id: string;
  label: string;
  checked: boolean;
  shortcut?: string;
  /** `true`, or a short reason shown as the item's hint. */
  disabled?: boolean | string;
  onSelect: () => void;
}

export interface SeparatorItem {
  type: "separator";
  id: string;
}

export interface LabelItem {
  type: "label";
  id: string;
  label: string;
}

export type MenuItem = ActionItem | SubmenuItem | CheckItem | SeparatorItem | LabelItem;

export function isInteractive(item: MenuItem): item is ActionItem | SubmenuItem | CheckItem {
  return (item.type === "action" || item.type === "submenu" || item.type === "check") && !("disabled" in item && item.disabled);
}

// Small constructors keep menu definitions readable at call sites.
export const action = (id: string, label: string, onSelect: () => void, extra: Partial<Omit<ActionItem, "type" | "id" | "label" | "onSelect">> = {}): ActionItem =>
  ({ type: "action", id, label, onSelect, ...extra });
export const submenu = (id: string, label: string, items: MenuItem[], extra: Partial<Omit<SubmenuItem, "type" | "id" | "label" | "items">> = {}): SubmenuItem =>
  ({ type: "submenu", id, label, items, ...extra });
export const check = (id: string, label: string, checked: boolean, onSelect: () => void, shortcut?: string): CheckItem =>
  (shortcut ? { type: "check", id, label, checked, onSelect, shortcut } : { type: "check", id, label, checked, onSelect });
export const separator = (id: string): SeparatorItem => ({ type: "separator", id });
export const label = (id: string, text: string): LabelItem => ({ type: "label", id, label: text });
