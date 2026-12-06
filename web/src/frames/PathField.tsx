import { useMemo, useState, type KeyboardEvent } from "react";
import { baseName, pathSegments, resolveTypedPath, ROOT_PATH } from "../files/paths";
import { sortEntries, DEFAULT_SORT } from "../files/sort";
import { useListing } from "../files/useListing";
import { FileIcon } from "../files/FileIcon";
import styles from "./PathField.module.css";

interface PathFieldProps {
  sourceId: string;
  sourceName: string;
  path: string;
  onNavigate: (path: string) => void;
  onDone: () => void;
}

const MAX_SUGGESTIONS = 8;

/** "/Documents/Taxes" for "Documents/Taxes"; the root is "/". */
function displayPath(path: string): string {
  return `/${pathSegments(path).map(segment => segment.name).join("/")}${path === ROOT_PATH ? "" : "/"}`;
}

/**
 * The path bar as a text field, like Finder's Go to Folder: type a path,
 * pick from the folders that match what's typed so far, Tab completes and
 * Enter goes. A path that doesn't exist is reported instead of opened.
 */
export function PathField({ sourceId, sourceName, path, onNavigate, onDone }: PathFieldProps) {
  const [text, setText] = useState(() => displayPath(path));
  const [highlight, setHighlight] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);

  // Suggestions are the folders inside what's typed up to the last slash.
  const slash = text.lastIndexOf("/");
  const parentPath = resolveTypedPath(text.slice(0, slash + 1));
  const partial = text.slice(slash + 1).toLowerCase();
  const { listing } = useListing(sourceId, parentPath ?? ROOT_PATH);
  const suggestions = useMemo(() => parentPath === null ? [] : sortEntries(
    listing.entries.filter(entry => entry.kind === "directory" && !entry.name.startsWith(".") && entry.name.toLowerCase().startsWith(partial)),
    DEFAULT_SORT,
  ).slice(0, MAX_SUGGESTIONS), [listing.entries, parentPath, partial]);

  function edit(value: string) {
    setText(value);
    setHighlight(-1);
    setProblem(null);
  }

  function complete(name: string) {
    edit(`${text.slice(0, slash + 1)}${name}/`);
  }

  function go() {
    const chosen = suggestions[highlight];
    const target = chosen ? chosen.path : resolveTypedPath(text);
    if (target === null) {
      setProblem("That goes above the top of the source.");
      return;
    }
    if (target !== ROOT_PATH && !chosen) {
      // Only open folders that exist: the typed folder must be in its parent's listing.
      const name = baseName(target);
      const typedParent = resolveTypedPath(target.slice(0, target.length - name.length));
      const known = typedParent === parentPath && listing.status === "ready";
      const found = known ? listing.entries.find(entry => entry.path === target) : undefined;
      if (known && !found) {
        setProblem(`There's no folder “${name}” there.`);
        return;
      }
      if (found && found.kind !== "directory") {
        setProblem(`“${name}” is a file, not a folder.`);
        return;
      }
    }
    onNavigate(target);
    onDone();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.key === "Escape") onDone();
    else if (event.key === "Enter") go();
    else if (event.key === "ArrowDown") setHighlight(index => Math.min(suggestions.length - 1, index + 1));
    else if (event.key === "ArrowUp") setHighlight(index => Math.max(-1, index - 1));
    else if (event.key === "Tab" && suggestions.length > 0 && !event.shiftKey) complete(suggestions[Math.max(0, highlight)]!.name);
    else return;
    event.preventDefault();
  }

  return (
    <div className={styles.field}>
      <span className={styles.source}>{sourceName}</span>
      <input
        className={styles.input}
        value={text}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-label={`Go to folder in ${sourceName}`}
        aria-expanded={suggestions.length > 0}
        aria-controls="path-suggestions"
        aria-activedescendant={highlight >= 0 ? `path-suggestion-${highlight}` : undefined}
        aria-invalid={problem !== null || undefined}
        onFocus={event => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
        onChange={event => edit(event.target.value)}
        onBlur={onDone}
        onKeyDown={handleKeyDown}
      />
      {(suggestions.length > 0 || problem) && (
        <div className={styles.popup} id="path-suggestions" role="listbox" aria-label="Matching folders">
          {problem && <p className={styles.problem} role="alert">{problem}</p>}
          {!problem && suggestions.map((entry, index) => (
            <div
              key={entry.path}
              id={`path-suggestion-${index}`}
              role="option"
              aria-selected={index === highlight}
              className={styles.suggestion}
              // Keep focus in the field while picking.
              onPointerDown={event => event.preventDefault()}
              onClick={() => complete(entry.name)}
            >
              <FileIcon entry={entry} size={16} />
              <span className={styles.name}>{entry.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
