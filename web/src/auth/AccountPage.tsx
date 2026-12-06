import { useEffect, useState } from "react";
import { getJson, invalidResponse, requestJson } from "../api/http";
import { invalidateSession } from "../api/session";
import { isRecord } from "../lib/guards";
import { Button, IconButton } from "../ui/Button";
import { useAccount } from "./AccountContext";
import { Badge, ChildDialog, formatTime, Group, Page, Row, RowIcon } from "./AccountFrame";
import { Confirmation, ErrorMessage, Field, Form, Pending, RecoveryCodes, useTask, type PendingConfirmation } from "./controls";
import { Enrollment } from "./Enrollment";
import styles from "./Auth.module.css";

interface SessionInfo {
  id: string;
  createdAt: string;
  activeAt: string;
  expiresAt: string;
}

export function SecurityPage() {
  const account = useAccount();
  const task = useTask();
  const [changing, setChanging] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirmation | null>(null);

  const user = account.session.user;
  const required = account.mfaPolicy === "all" || (account.mfaPolicy === "admins" && user.role === "admin");
  const stopChanging = () => {
    setChanging(false);
    setPassword("");
    setConfirmation("");
  };
  const newCodes = () =>
    void task.run(async () => {
      const body = await requestJson("POST", "/api/v1/auth/factor/recovery-codes", { body: {} });
      if (!isRecord(body) || !Array.isArray(body.codes) || !body.codes.every((code) => typeof code === "string"))
        throw invalidResponse("recovery codes");
      setCodes(body.codes as string[]);
    });

  return (
    <Page title="Sign-in and security" description="How you prove it’s you when you sign in to Folderplane.">
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      <Group title="Password">
        <Row
          leading={<RowIcon name="key" />}
          title="Password"
          description="Changing it signs out every session, including this one."
        >
          {!changing && <Button onClick={() => setChanging(true)}>Change password</Button>}
        </Row>
        {changing && (
          <div className={styles.rowPanel}>
            <Form
              label="Change password"
              busyLabel="Changing…"
              submit="end"
              secondary={
                <Button variant="ghost" onClick={stopChanging}>
                  Cancel
                </Button>
              }
              action={async () => {
                if (password.normalize("NFC") !== confirmation.normalize("NFC"))
                  throw new Error("The passwords don’t match.");
                await requestJson("POST", "/api/v1/account/password", { body: { password } });
                stopChanging();
                invalidateSession();
              }}
            >
              <div className={styles.fieldPair}>
                <Field
                  label="New password"
                  type="password"
                  autoFocus
                  autoComplete="new-password"
                  hint="15 to 128 characters, used nowhere else."
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <Field
                  label="Confirm new password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  required
                />
              </div>
            </Form>
          </div>
        )}
      </Group>

      {codes ? (
        <section className={styles.notice}>
          <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
        </section>
      ) : (
        <Group
          title="Two-factor authentication"
          footer={required ? "Your administrator requires two-factor authentication for your account." : undefined}
        >
          {enrolling ? (
            <div className={styles.rowPanel}>
              <Enrollment
                onDone={() => {
                  setEnrolling(false);
                  void task.run(account.refresh);
                }}
                onCancel={() => setEnrolling(false)}
              />
            </div>
          ) : (
            <>
              <Row
                leading={<RowIcon name="shield" />}
                title={
                  <>
                    Authenticator app
                    {user.mfa ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
                  </>
                }
                description={
                  user.mfa
                    ? "A code from your app is needed each time you sign in."
                    : "Require an authenticator code alongside your password when signing in."
                }
              >
                {user.mfa ? (
                  <Button onClick={() => setEnrolling(true)}>Replace…</Button>
                ) : (
                  <Button variant="primary" onClick={() => setEnrolling(true)}>
                    Set up
                  </Button>
                )}
              </Row>
              {user.mfa && (
                <Row
                  leading={<RowIcon name="key" />}
                  title="Recovery codes"
                  description="Use a recovery code if you lose access to your authenticator. New codes replace the old ones."
                >
                  <Button disabled={task.busy} onClick={newCodes}>
                    New codes
                  </Button>
                </Row>
              )}
              {user.mfa && !required && (
                <Row
                  leading={<RowIcon name="minus" />}
                  title="Turn off"
                  description="Use your password alone to sign in. Turning this off signs you out of all sessions."
                >
                  <Button
                    disabled={task.busy}
                    onClick={() =>
                      setConfirm({
                        title: "Turn off two-factor authentication?",
                        description: "You’ll use your password alone to sign in. This signs you out of all sessions, including this one.",
                        label: "Turn off",
                        run: async () => {
                          await requestJson("POST", "/api/v1/auth/factor/remove", { body: {} });
                          invalidateSession();
                        },
                      })
                    }
                  >
                    Turn off…
                  </Button>
                </Row>
              )}
            </>
          )}
        </Group>
      )}
      {confirm && (
        <ChildDialog>
          <Confirmation confirmation={confirm} onClose={() => setConfirm(null)} />
        </ChildDialog>
      )}
    </Page>
  );
}

export function SessionsPage() {
  const account = useAccount();
  const task = useTask();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);

  async function load() {
    const body = await getJson("/api/v1/account/sessions");
    if (
      !isRecord(body) ||
      !Array.isArray(body.sessions) ||
      !body.sessions.every(
        (value) =>
          isRecord(value) &&
          typeof value.id === "string" &&
          typeof value.createdAt === "string" &&
          typeof value.activeAt === "string" &&
          typeof value.expiresAt === "string",
      )
    )
      throw invalidResponse("sessions");
    const list = body.sessions as SessionInfo[];
    list.sort(
      (a, b) =>
        Number(b.id === account.session.sessionId) - Number(a.id === account.session.sessionId) ||
        b.createdAt.localeCompare(a.createdAt),
    );
    setSessions(list);
  }
  useEffect(() => {
    void task.run(load);
  }, []);

  return (
    <Page
      title="Sessions"
      description="Active sign-ins to your account. One browser can create more than one session."
      actions={<IconButton icon="refresh" label="Refresh" disabled={task.busy} spinning={task.busy} onClick={() => void task.run(load)} />}
    >
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      <Group
        title="Active sessions"
        footer="Sessions expire after seven days without use. Using Folderplane renews that window. Signing out stops unfinished transfers."
      >
        {sessions ? (
          sessions.map((session) => {
            const current = session.id === account.session.sessionId;
            return (
              <Row
                key={session.id}
                leading={<RowIcon name="monitor" />}
                title={
                  <>
                    {current ? "This session" : "Other session"}
                    {current && <Badge tone="success">Current</Badge>}
                  </>
                }
                description={`Signed in ${formatTime(session.createdAt)} · Last active ${formatTime(session.activeAt)} · Expires ${formatTime(session.expiresAt)}`}
              >
                <Button
                  size="small"
                  disabled={task.busy}
                  aria-label={current ? "Sign out this session" : undefined}
                  onClick={() =>
                    void task.run(async () => {
                      await requestJson("DELETE", `/api/v1/account/sessions/${encodeURIComponent(session.id)}`);
                      if (current) invalidateSession();
                      else await load();
                    })
                  }
                >
                  Sign out
                </Button>
              </Row>
            );
          })
        ) : (
          <div className={styles.rowPanel}>
            <Pending>Loading sessions…</Pending>
          </div>
        )}
      </Group>
      <Group title="Connection">
        <Row
          leading={<RowIcon name={account.encrypted ? "lock" : "alert"} tone={account.encrypted ? undefined : "warning"} />}
          title={account.encrypted ? "HTTPS connection" : "HTTP connection"}
          description={
            account.encrypted
              ? "Your browser connection uses HTTPS."
              : "This browser reaches Folderplane over plain HTTP. Passwords, codes and files cross the network unencrypted."
          }
        />
      </Group>
    </Page>
  );
}
