import { useCallback, useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../ui/Button";
import type { NoticeOptions } from "../workspace/WorkspaceContext";
import styles from "./Notices.module.css";

interface Notice extends NoticeOptions {
  id: number;
  message: string;
}

const VISIBLE_MS = 3200;
/** Long enough to read the change and reach for Undo. */
const ACTION_VISIBLE_MS = 6000;

/** Brief confirmations ("Path copied"), some with an action. Only the latest few are kept. */
export function useNotices() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(1);

  const notify = useCallback((message: string, options: NoticeOptions = {}) => {
    const id = nextId.current++;
    setNotices(current => [...current.filter(notice => notice.message !== message), { id, message, ...options }].slice(-3));
    return () => setNotices(current => current.filter(notice => notice.id !== id));
  }, []);

  const dismiss = useCallback((id: number) => setNotices(current => current.filter(notice => notice.id !== id)), []);
  return { notices, notify, dismiss };
}

export function Notices({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: number) => void }) {
  return (
    <div className={styles.stack} role="status" aria-live="polite">
      {notices.map(notice => <NoticeItem key={notice.id} notice={notice} onDismiss={onDismiss} />)}
    </div>
  );
}

function NoticeItem({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const actions = notice.actions ?? (notice.action ? [notice.action] : []);
  // A notice with an action stays while the pointer rests on it.
  useEffect(() => {
    if (hovered) return;
    const timer = setTimeout(() => onDismiss(notice.id), actions.length > 0 ? ACTION_VISIBLE_MS : VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [hovered, actions.length, notice.id, onDismiss]);

  if (actions.length === 0 && !notice.tone) return <div className={styles.notice}>{notice.message}</div>;
  return (
    <div
      className={styles.actionable}
      data-tone={notice.tone}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      // Clicking a notice must not take the keyboard from the board or a frame.
      onMouseDown={event => event.preventDefault()}
    >
      <span className={styles.message}>{notice.message}</span>
      {actions.map(action => (
        <Button
          key={action.label}
          variant="ghost"
          className={styles.action}
          onClick={() => {
            onDismiss(notice.id);
            action.run();
          }}
        >
          {action.label}
        </Button>
      ))}
      <IconButton icon="close" label="Dismiss" onClick={() => onDismiss(notice.id)} />
    </div>
  );
}
