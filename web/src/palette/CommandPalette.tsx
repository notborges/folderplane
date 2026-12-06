import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useRestoreFocus } from "../lib/useRestoreFocus";
import { Dialog } from "../ui/Dialog";
import { Icon, type IconName } from "../ui/Icon";
import { Kbd } from "../ui/Kbd";
import { matchScore } from "./match";
import styles from "./CommandPalette.module.css";

export interface PaletteItem {
  id: string;
  section: string;
  label: string;
  /** Secondary text, also searched (for example a folder's location). */
  detail?: string;
  icon: IconName | ReactNode;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  items: readonly PaletteItem[];
  onClose: () => void;
}

const LIMIT = 60;

/** ⌘K: one box to run commands and jump to sources, boards, frames and folders. */
export function CommandPalette({ items, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const focus = useRestoreFocus();

  const results = useMemo(() => {
    if (!query.trim()) return items.slice(0, LIMIT);
    const ranked = items
      .map(item => {
        const label = matchScore(item.label, query);
        const detail = item.detail ? matchScore(item.detail, query) : null;
        const score = label === null ? (detail === null ? null : detail - 50) : label;
        return { item, score };
      })
      .filter((result): result is { item: PaletteItem; score: number } => result.score !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, LIMIT)
      .map(result => result.item);
    // Keep sections together, ordered by their best match.
    const sections = [...new Set(ranked.map(item => item.section))];
    return sections.flatMap(section => ranked.filter(item => item.section === section));
  }, [items, query]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function run(item: PaletteItem | undefined) {
    if (!item) return;
    // Close first so focus returns before the command moves it somewhere new.
    onClose();
    focus.forget();
    item.run();
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") setActive(index => Math.min(results.length - 1, index + 1));
    else if (event.key === "ArrowUp") setActive(index => Math.max(0, index - 1));
    else if (event.key === "Enter") run(results[active]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  let lastSection = "";
  return (
    <Dialog label="Command palette" placement="top" onClose={onClose} onKeyDown={handleKeyDown}>
      <div className={styles.field}>
        <Icon name="search" size="md" />
        <input
          autoFocus
          value={query}
          placeholder="Search commands, folders and boards…"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          spellCheck={false}
          onChange={event => setQuery(event.target.value)}
        />
        <Kbd>esc</Kbd>
      </div>
      <div ref={listRef} id={listId} className={styles.results} role="listbox" aria-label="Results">
        {results.length === 0 && <p className={styles.empty}>No results for “{query}”.</p>}
        {results.map((item, index) => {
          const header = item.section !== lastSection ? item.section : null;
          lastSection = item.section;
          return (
            <div key={item.id} role="presentation">
              {header && <div className={styles.section} role="presentation">{header}</div>}
              <div
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                data-index={index}
                className={styles.item}
                onPointerMove={() => setActive(index)}
                onClick={() => run(item)}
              >
                <span className={styles.icon}>{typeof item.icon === "string" ? <Icon name={item.icon as IconName} size="md" /> : item.icon}</span>
                <span className={styles.label}>{item.label}</span>
                {item.detail && <span className={styles.detail}>{item.detail}</span>}
                {item.shortcut && <Kbd className={styles.shortcut}>{item.shortcut}</Kbd>}
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
