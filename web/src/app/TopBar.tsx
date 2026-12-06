import type { SaveState } from "../board/useBoardSession";
import folderplaneIcon from "../assets/folderplane.png";
import { Button, IconButton } from "../ui/Button";
import { useAccount } from "../auth/AccountContext";
import { Icon } from "../ui/Icon";
import { Kbd } from "../ui/Kbd";
import styles from "./TopBar.module.css";

interface BoardHeaderProps {
  boardName: string;
  saveState: SaveState;
  placesOpen: boolean;
  onTogglePlaces: () => void;
}

const SAVE_LABELS: Record<SaveState, string> = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Unsaved changes",
  error: "Couldn't save",
};

/**
 * The app icon, places toggle and board name. It sits on its own in the top bar
 * while places are hidden and heads the places panel while they are shown,
 * with the toggle in the same spot either way.
 */
export function BoardHeader({ boardName, saveState, placesOpen, onTogglePlaces }: BoardHeaderProps) {
  return (
    <>
      <IconButton
        icon="sidebar"
        label={placesOpen ? "Hide places" : "Show places"}
        shortcut="⌘\"
        aria-pressed={placesOpen}
        onClick={onTogglePlaces}
      />
      <img
        className={styles.brand}
        src={folderplaneIcon}
        alt="Folderplane"
        title="Folderplane"
        width={28}
        height={28}
      />
      <span className={styles.board}>{boardName}</span>
      <span className={styles.save} data-state={saveState} title={SAVE_LABELS[saveState]}>
        <span className={styles.saveDot} />
        <span className={styles.saveLabel}>{SAVE_LABELS[saveState]}</span>
      </span>
    </>
  );
}

interface TopBarProps extends BoardHeaderProps {
  onOpenPalette: () => void;
}

/** Floating controls over the top of the board: the board header and search. */
export function TopBar({ onOpenPalette, ...header }: TopBarProps) {
  const account = useAccount();
  return (
    <header className={styles.bar}>
      {header.placesOpen ? (
        <span />
      ) : (
        <div className={styles.header}>
          <BoardHeader {...header} />
        </div>
      )}

      <button type="button" className={styles.search} onClick={onOpenPalette} aria-keyshortcuts="Meta+K Control+K">
        <Icon name="search" size="md" />
        <span className={styles.searchLabel}>Search folders, boards and commands</span>
        <span className={styles.keys} aria-hidden="true">
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <div className={styles.account}>
        <Button variant="ghost" onClick={account.openAccount} title="Your account">
          {account.session.user.username}
        </Button>
      </div>
    </header>
  );
}
