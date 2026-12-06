import { Fragment } from "react";
import { pathSegments, ROOT_PATH } from "../files/paths";
import { useContextMenu } from "../menus/ContextMenu";
import { action } from "../menus/types";
import { Icon } from "../ui/Icon";
import { PathField } from "./PathField";
import styles from "./PathBar.module.css";

interface PathBarProps {
  sourceId: string;
  sourceName: string;
  path: string;
  onNavigate: (path: string) => void;
  /** Typing a path instead: clicking the bar's empty end, or ⇧⌘G. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}

// Deep paths keep the source, the parent and the current folder visible and
// fold everything between into a menu.
const MAX_VISIBLE = 4;

export function PathBar({ sourceId, sourceName, path, onNavigate, editing, onEditingChange }: PathBarProps) {
  const contextMenu = useContextMenu();
  if (editing) {
    return <PathField sourceId={sourceId} sourceName={sourceName} path={path} onNavigate={onNavigate} onDone={() => onEditingChange(false)} />;
  }
  const crumbs = [{ name: sourceName, path: ROOT_PATH }, ...pathSegments(path)];
  const folded = crumbs.length > MAX_VISIBLE ? crumbs.slice(1, -2) : [];
  const visible = folded.length > 0 ? [crumbs[0]!, null, ...crumbs.slice(-2)] : crumbs;

  return (
    <nav
      className={styles.bar}
      aria-label="Folder path"
      title="Click to type a path (⇧⌘G)"
      onClick={event => event.target === event.currentTarget && onEditingChange(true)}
    >
      {visible.map((crumb, index) => (
        <Fragment key={crumb?.path ?? "folded"}>
          {index > 0 && <Icon name="chevronRight" size="xs" className={styles.separator} />}
          {crumb === null ? (
            <button
              type="button"
              className={styles.crumb}
              aria-label={`${folded.length} more folders`}
              onClick={event => contextMenu.open(
                event.currentTarget,
                folded.map(item => action(item.path, item.name, () => onNavigate(item.path), { icon: "folder" })),
                "Enclosing folders",
              )}
            >
              …
            </button>
          ) : (
            <button
              type="button"
              className={styles.crumb}
              aria-current={crumb.path === path ? "page" : undefined}
              data-drop-path={crumb.path}
              title={crumb.name}
              onClick={() => onNavigate(crumb.path)}
            >
              {crumb.name}
            </button>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
