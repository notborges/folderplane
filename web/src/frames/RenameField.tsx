import { useLayoutEffect, useRef, useState } from "react";
import { nameProblem, stemLength } from "../operations/names";
import styles from "./RenameField.module.css";

interface RenameFieldProps {
  name: string;
  isFolder: boolean;
  /** "list" sits in a row; "grid" centres under a thumbnail. */
  variant: "list" | "grid";
  /** Resolves with the reason a name was refused, or null once it's renamed. */
  onSubmit: (name: string) => Promise<string | null>;
  onCancel: () => void;
}

/**
 * Edits a name where it's shown. It opens with the name selected up to its
 * extension. Enter or clicking away saves, Escape cancels. A name the server
 * would refuse is caught while typing; one it refuses anyway (taken, say)
 * shows the same way, and the field stays open to try again.
 */
export function RenameField({ name, isFolder, variant, onSubmit, onCancel }: RenameFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(name);
  const [refused, setRefused] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const finished = useRef(false);
  const problem = value === name ? null : nameProblem(value) ?? refused;

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    element.setSelectionRange(0, stemLength(name, isFolder));
  }, [isFolder, name]);

  async function submit() {
    if (finished.current || pending) return;
    if (value === name) {
      finished.current = true;
      onCancel();
      return;
    }
    if (nameProblem(value)) return;
    setPending(true);
    const reason = await onSubmit(value);
    setPending(false);
    if (reason === null) finished.current = true;
    else {
      setRefused(reason);
      input.current?.focus({ preventScroll: true });
    }
  }

  return (
    <span className={styles.wrap} data-variant={variant}>
      <input
        ref={input}
        className={styles.field}
        value={value}
        aria-label={`Rename ${name}`}
        aria-invalid={problem !== null || undefined}
        spellCheck={false}
        autoComplete="off"
        disabled={pending}
        onChange={event => {
          setValue(event.target.value);
          setRefused(null);
        }}
        onKeyDown={event => {
          // The list's own keys (typeahead, arrows, Space) must not act while typing.
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            finished.current = true;
            onCancel();
          }
        }}
        onBlur={() => {
          // A name that can't be used is dropped rather than leaving a stuck field.
          if (problem !== null && !pending) {
            finished.current = true;
            onCancel();
          } else void submit();
        }}
        onPointerDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => event.stopPropagation()}
      />
      {problem && <span className={styles.problem} role="alert">{problem}</span>}
    </span>
  );
}
