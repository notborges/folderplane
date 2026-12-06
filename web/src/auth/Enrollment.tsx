import { useEffect, useState } from "react";
import { Button } from "../ui/Button";
import { confirmFactor, startFactor } from "./api";
import { ErrorMessage, Field, Form, Pending, QRCode, RecoveryCodes, useTask } from "./controls";
import styles from "./Auth.module.css";

export function Enrollment({
  onDone,
  onCancel,
  level = 2,
}: {
  onDone: () => void;
  onCancel: () => void;
  /** 1 when this is the page's only content, as during sign-in. */
  level?: 1 | 2;
}) {
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const task = useTask();
  useEffect(() => {
    void task.run(async () => setSetup(await startFactor()));
  }, []);
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} level={level} />;
  const Heading = level === 1 ? "h1" : "h2";
  const cancel = (
    <Button variant="ghost" onClick={onCancel}>
      Cancel
    </Button>
  );
  return (
    <section className={styles.stack}>
      <div className={styles.intro}>
        <Heading className={level === 1 ? styles.title : styles.sectionTitle}>Set up two-factor authentication</Heading>
        <p className={styles.subtitle}>Scan the code with your authenticator app, then enter the six-digit code it shows.</p>
      </div>
      {setup ? (
        <>
          <div className={styles.setup}>
            <QRCode uri={setup.uri} />
            <details className={styles.disclosure}>
              <summary>Can’t scan? Enter a setup key</summary>
              <code className={styles.code}>{setup.secret}</code>
              <span className={styles.hint}>SHA-256 · 6 digits · 30 seconds</span>
            </details>
          </div>
          <Form
            label="Enable two-factor authentication"
            submit="end"
            secondary={cancel}
            action={async () => {
              const result = await confirmFactor(code);
              setCodes(result.codes);
            }}
          >
            <Field
              label="Authenticator code"
              code
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
            />
          </Form>
        </>
      ) : (
        <>
          {task.error ? (
            <div className={styles.stack}>
              <ErrorMessage>{task.error}</ErrorMessage>
              <div className={styles.formActions} data-submit="end">
                {cancel}
                <Button
                  variant="primary"
                  disabled={task.busy}
                  onClick={() => void task.run(async () => setSetup(await startFactor()))}
                >
                  Try again
                </Button>
              </div>
            </div>
          ) : (
            <>
              <Pending>Preparing your authenticator…</Pending>
              <div className={styles.formActions} data-submit="end">
                {cancel}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
