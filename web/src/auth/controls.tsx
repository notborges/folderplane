import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { errorMessage } from "../api/http";
import { cx } from "../lib/cx";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import motion from "../ui/motion.module.css";
import { Select, type SelectProps } from "../ui/Select";
import { useKeepOpen } from "./AccountFrame";
import styles from "./Auth.module.css";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string | undefined;
  code?: boolean;
};

export function Field({ label, hint, code = false, className, ...props }: FieldProps) {
  const hintId = useId();
  const describedBy = [props["aria-describedby"], hint ? hintId : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <input {...props} aria-describedby={describedBy} className={cx(styles.input, code && styles.codeInput, className)} />
      {hint && (
        <span id={hintId} className={styles.hint}>
          {hint}
        </span>
      )}
    </label>
  );
}

export function SelectField<Value extends string>({
  label,
  hint,
  ...props
}: Omit<SelectProps<Value>, "label" | "labelledBy" | "describedBy" | "size"> & { label: string; hint?: string | undefined }) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className={styles.field}>
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      <Select {...props} labelledBy={labelId} describedBy={hint ? hintId : undefined} />
      {hint && (
        <span id={hintId} className={styles.hint}>
          {hint}
        </span>
      )}
    </div>
  );
}

export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (error) {
      setError(errorMessage(error, "The action could not be completed."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function ErrorMessage({ children }: { children: ReactNode }) {
  return (
    <p className={styles.error} role="alert">
      <Icon name="alert" size="sm" />
      <span>{children}</span>
    </p>
  );
}

export function Form({
  action,
  label,
  busyLabel = "Please wait…",
  submit = "start",
  secondary,
  children,
}: {
  action: () => Promise<void>;
  label: string;
  busyLabel?: string;
  submit?: "start" | "end" | "block";
  secondary?: ReactNode;
  children: ReactNode;
}) {
  const task = useTask();
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void task.run(action);
      }}
      aria-busy={task.busy}
    >
      <fieldset disabled={task.busy} className={styles.fields}>
        {children}
      </fieldset>
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      <div className={styles.formActions} data-submit={submit}>
        {secondary}
        <Button type="submit" variant="primary" disabled={task.busy} className={styles.submit}>
          {task.busy ? busyLabel : label}
        </Button>
      </div>
    </form>
  );
}

export function Pending({ children }: { children: ReactNode }) {
  return (
    <p className={cx(styles.pending, motion.revealLater)} role="status">
      <span className={cx(styles.ring, motion.spin)} aria-hidden="true" />
      {children}
    </p>
  );
}

export function QRCode({ uri }: { uri: string }) {
  const qr = qrcode(0, "M");
  qr.addData(uri);
  qr.make();
  const size = qr.getModuleCount();
  const path: string[] = [];
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) if (qr.isDark(row, col)) path.push(`M${col + 4} ${row + 4}h1v1h-1z`);
  return (
    <svg
      className={styles.qr}
      viewBox={`0 0 ${size + 8} ${size + 8}`}
      role="img"
      aria-label="Scan to set up your authenticator"
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="var(--page)" />
      <path d={path.join("")} fill="var(--page-ink)" />
    </svg>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const task = useTask();
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const copied = copiedText === text;
  if (!navigator.clipboard) return null;
  return (
    <>
      <Button
        icon={copied ? "check" : "copy"}
        disabled={task.busy}
        onClick={() =>
          void task.run(async () => {
            await navigator.clipboard.writeText(text);
            setCopiedText(text);
          })
        }
      >
        {copied ? "Copied" : label}
      </Button>
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
    </>
  );
}

export function RecoveryCodes({
  codes,
  onDone,
  level = 2,
}: {
  codes: readonly string[];
  onDone: () => void;
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  const keepOpen = useKeepOpen<HTMLElement>();
  return (
    <section ref={keepOpen} className={styles.stack}>
      <div className={styles.intro}>
        <Heading className={level === 1 ? styles.title : styles.sectionTitle}>Save your recovery codes</Heading>
        <p className={styles.subtitle}>
          Each code replaces your authenticator once. Keep them somewhere private. They won’t be shown again.
        </p>
      </div>
      <ol className={styles.codes} aria-label="Recovery codes">
        {codes.map((code, index) => (
          <li key={code}>
            <span className={styles.codeIndex} aria-hidden="true">
              {index + 1}
            </span>
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <div className={styles.formActions} data-submit="end">
        <CopyButton text={codes.join("\n")} label="Copy codes" />
        <Button variant="primary" onClick={onDone}>
          I’ve saved my codes
        </Button>
      </div>
    </section>
  );
}

export interface PendingConfirmation {
  title: string;
  description: string;
  label: string;
  run: () => Promise<void>;
}

/** Keep the dialog open on failure so the user can retry the same action. */
export function Confirmation({ confirmation, onClose }: { confirmation: PendingConfirmation; onClose: () => void }) {
  const task = useTask();
  return (
    <Dialog label={confirmation.title} onClose={() => !task.busy && onClose()} className={styles.dialog}>
      <section className={styles.dialogBody}>
        <div className={styles.intro}>
          <h2 className={styles.dialogTitle}>{confirmation.title}</h2>
          <p className={styles.subtitle}>{confirmation.description}</p>
        </div>
        {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
        <div className={styles.formActions} data-submit="end">
          <Button variant="ghost" onClick={onClose} disabled={task.busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                await confirmation.run();
                onClose();
              })
            }
          >
            {task.busy ? "Working…" : confirmation.label}
          </Button>
        </div>
      </section>
    </Dialog>
  );
}
