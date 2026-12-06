import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getJson, invalidResponse, requestJson } from "../api/http";
import { invalidateSession } from "../api/session";
import { parseSources, type Source } from "../api/sources";
import { isRecord } from "../lib/guards";
import { Button, IconButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { SegmentedControl } from "../ui/SegmentedControl";
import { useAccount } from "./AccountContext";
import { Badge, ChildDialog, formatTime, Group, Initial, Page, Row, RowIcon, RowLink, useKeepOpen } from "./AccountFrame";
import { parseUser, type User } from "./api";
import {
  Confirmation,
  CopyButton,
  ErrorMessage,
  Field,
  Form,
  Pending,
  SelectField,
  useTask,
  type PendingConfirmation,
} from "./controls";
import styles from "./Auth.module.css";

interface SecurityEvent {
  id: number;
  at: string;
  actorId: string;
  targetId: string;
  kind: string;
}

export interface Directory {
  users: User[] | null;
  sources: Source[] | null;
  error: string | null;
  reload: () => Promise<void>;
}

const ROLES = [
  { value: "user", label: "User" },
  { value: "admin", label: "Administrator" },
] as const;

export function useDirectory(enabled: boolean): Directory {
  const [users, setUsers] = useState<User[] | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const reload = useCallback(async () => {
    const [userBody, sourceBody] = await Promise.all([getJson("/api/v1/admin/users"), getJson("/api/v1/admin/sources")]);
    if (!isRecord(userBody) || !Array.isArray(userBody.users)) throw invalidResponse("users");
    setUsers(userBody.users.map(parseUser));
    setSources(parseSources(sourceBody));
    setError(null);
  }, []);
  useEffect(() => {
    if (!enabled || started.current) return;
    started.current = true;
    reload().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Couldn’t load accounts."));
  }, [enabled, reload]);
  return { users, sources, error, reload };
}

export function UsersPage({ directory, onOpenSecurity }: { directory: Directory; onOpenSecurity: () => void }) {
  const account = useAccount();
  const self = account.session.user.id;
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [activation, setActivation] = useState<{ username: string; token: string } | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirmation | null>(null);
  const keepOpen = useKeepOpen<HTMLElement>();
  const activationTitle = useId();
  const returnTo = useRef<string | null>(null);
  const { users } = directory;
  const open = users?.find((user) => user.id === openId) ?? null;

  useEffect(() => {
    if (openId || !returnTo.current) return;
    document.querySelector<HTMLElement>(`[data-user-row="${CSS.escape(returnTo.current)}"]`)?.focus({ preventScroll: true });
    returnTo.current = null;
  }, [openId]);

  const notice = activation && (
    <section ref={keepOpen} className={styles.notice} aria-labelledby={activationTitle}>
      <div className={styles.intro}>
        <h3 id={activationTitle} className={styles.sectionTitle}>
          Activation code for {activation.username}
        </h3>
        <p className={styles.subtitle}>Give it to them privately. It works once, expires in 30 minutes, and won’t be shown again.</p>
      </div>
      <code className={styles.code}>{activation.token}</code>
      <div className={styles.formActions} data-submit="end">
        <CopyButton text={activation.token} label="Copy code" />
        <Button variant="primary" onClick={() => setActivation(null)}>
          Done
        </Button>
      </div>
    </section>
  );
  const dialogs = (
    <>
      {creating && (
        <ChildDialog>
          <NewUser
            onClose={() => setCreating(false)}
            onCreated={async (user, token) => {
              setCreating(false);
              setActivation({ username: user.username, token });
              await directory.reload();
              setOpenId(user.id);
            }}
          />
        </ChildDialog>
      )}
      {confirm && (
        <ChildDialog>
          <Confirmation confirmation={confirm} onClose={() => setConfirm(null)} />
        </ChildDialog>
      )}
    </>
  );

  if (open)
    return (
      <Page
        back={{
          label: "Users",
          onClick: () => {
            returnTo.current = open.id;
            setOpenId(null);
          },
        }}
        title={open.username}
        description={
          <span className={styles.titleMeta}>
            {open.role === "admin" ? "Administrator" : "User"} · {open.mfa ? "Two-factor on" : "Password only"}
            {open.status === "pending" && <Badge tone="warning">Awaiting activation</Badge>}
            {open.status === "disabled" && <Badge>Disabled</Badge>}
          </span>
        }
      >
        {notice}
        {open.id === self ? (
          <SelfAccount onOpenSecurity={onOpenSecurity} />
        ) : (
          <UserAccount
            key={open.id}
            user={open}
            directory={directory}
            confirm={setConfirm}
            onActivation={(token) => setActivation({ username: open.username, token })}
          />
        )}
        {dialogs}
      </Page>
    );

  return (
    <Page
      title="Users"
      description="Who can sign in, and what each person can open."
      actions={
        <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
          New user
        </Button>
      }
    >
      {directory.error && <ErrorMessage>{directory.error}</ErrorMessage>}
      {notice}
      <Group title={users ? `${users.length} ${users.length === 1 ? "account" : "accounts"}` : "Accounts"}>
        {users ? (
          users.map((user) => (
            <RowLink
              key={user.id}
              data-user-row={user.id}
              leading={<Initial name={user.username} />}
              title={
                <>
                  <span className={styles.name}>{user.username}</span>
                  {user.id === self && <Badge>You</Badge>}
                  {user.status === "pending" && <Badge tone="warning">Awaiting activation</Badge>}
                  {user.status === "disabled" && <Badge>Disabled</Badge>}
                </>
              }
              description={
                user.role === "admin" ? "Administrator · every source" : `User · ${user.mfa ? "two-factor on" : "password only"}`
              }
              onClick={() => setOpenId(user.id)}
            />
          ))
        ) : (
          <div className={styles.rowPanel}>
            <Pending>Loading accounts…</Pending>
          </div>
        )}
      </Group>
      {dialogs}
    </Page>
  );
}

function SelfAccount({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  return (
    <>
      <Group title="This is you">
        <Row
          leading={<RowIcon name="user" />}
          title="Your own account"
          description="Change your password, authenticator and sessions in Sign-in and security. Only another administrator can change your role or turn your account off."
        >
          <Button onClick={onOpenSecurity}>Open</Button>
        </Row>
      </Group>
      <AdminAccess />
    </>
  );
}

function AdminAccess() {
  return (
    <Group title="Source access">
      <Row
        leading={<RowIcon name="drive" />}
        title="Every source"
        description="Administrators open every source, and can change files wherever the source allows it."
      />
    </Group>
  );
}

const ROLE_CHOICES = [
  { value: "user", label: "User", description: "Opens only the sources you choose below." },
  { value: "admin", label: "Administrator", description: "Opens every source, and manages people, sources and policy." },
] as const;

const ACCESS = [
  { value: "none", label: "None", icon: "minus" },
  { value: "read", label: "Read", icon: "eye" },
  { value: "write", label: "Write", icon: "rename" },
] as const;

function UserAccount({
  user,
  directory,
  confirm,
  onActivation,
}: {
  user: User;
  directory: Directory;
  confirm: (confirmation: PendingConfirmation) => void;
  onActivation: (token: string) => void;
}) {
  const task = useTask();
  const [grants, setGrants] = useState<Record<string, "read" | "write"> | null>(null);
  const sources = directory.sources;

  async function loadGrants() {
    const body = await getJson(`/api/v1/admin/users/${user.id}/grants`);
    if (!isRecord(body) || !isRecord(body.grants)) throw invalidResponse("permissions");
    const next: Record<string, "read" | "write"> = {};
    for (const [id, value] of Object.entries(body.grants)) {
      if (value !== "read" && value !== "write") throw invalidResponse("permission");
      next[id] = value;
    }
    setGrants(next);
  }
  useEffect(() => {
    if (user.role === "user") void task.run(loadGrants);
  }, [user.id, user.role]);

  const update = (change: { role?: User["role"]; disabled?: boolean }) =>
    requestJson("PUT", `/api/v1/admin/users/${user.id}`, {
      body: { role: change.role ?? user.role, disabled: change.disabled ?? user.status === "disabled" },
    }).then(directory.reload);
  const reset = async () => {
    const body = await requestJson("POST", `/api/v1/admin/users/${user.id}/reset`, { body: {} });
    if (!isRecord(body) || typeof body.activation !== "string") throw invalidResponse("activation credential");
    onActivation(body.activation);
    await directory.reload();
  };
  const signedIn = user.status !== "pending";

  return (
    <>
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      <Group title="Role">
        <div role="radiogroup" aria-label={`Role for ${user.username}`}>
          {ROLE_CHOICES.map((role) => {
            const selected = user.role === role.value;
            return (
              <button
                key={role.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={task.busy}
                className={styles.choice}
                onClick={() => {
                  if (selected) return;
                  confirm({
                    title: role.value === "admin" ? `Make ${user.username} an administrator?` : `Make ${user.username} a user?`,
                    description:
                      role.value === "admin"
                        ? "They’ll open and change every source, and manage everyone’s accounts. Their sessions end, so they sign in again."
                        : "They’ll keep only the source access set for them here. Their sessions end, so they sign in again.",
                    label: role.value === "admin" ? "Make administrator" : "Make user",
                    run: () => update({ role: role.value }),
                  });
                }}
              >
                <span className={styles.choiceMark} aria-hidden="true">
                  {selected && <Icon name="check" size="sm" stroke="bold" />}
                </span>
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>{role.label}</span>
                  <span className={styles.rowDescription}>{role.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Group>

      {user.role === "admin" ? (
        <AdminAccess />
      ) : (
        <Group title="Source access" footer="Write includes reading, and lets them rename, move, copy into and Trash. Read-only sources stay read-only.">
          {!sources || !grants ? (
            <div className={styles.rowPanel}>
              <Pending>Loading access…</Pending>
            </div>
          ) : sources.length === 0 ? (
            <div className={styles.rowPanel}>
              <p className={styles.empty}>No sources are configured.</p>
            </div>
          ) : (
            sources.map((source) => (
              <Row
                key={source.id}
                leading={<RowIcon name="drive" />}
                title={source.name}
                description={source.readOnly ? "Read-only source" : source.status === "ok" ? undefined : "Not available right now"}
              >
                <SegmentedControl
                  label={`Access to ${source.name}`}
                  text
                  disabled={task.busy}
                  value={grants[source.id] ?? "none"}
                  options={ACCESS.map((option) =>
                    option.value === "write" && source.readOnly ? { ...option, disabled: "This source is read-only" } : option,
                  )}
                  onChange={(permission) => {
                    if (permission === (grants[source.id] ?? "none")) return;
                    void task.run(async () => {
                      await requestJson("PUT", `/api/v1/admin/users/${user.id}/grants/${encodeURIComponent(source.id)}`, {
                        body: { permission },
                      });
                      await loadGrants();
                    });
                  }}
                />
              </Row>
            ))
          )}
        </Group>
      )}

      <Group title="Account">
        {user.status === "pending" ? (
          <Row
            leading={<RowIcon name="key" />}
            title="Waiting for activation"
            description="They haven’t used their activation code yet. If it expired or got lost, make a new one; the old one stops working."
          >
            <Button disabled={task.busy} onClick={() => void task.run(reset)}>
              New code
            </Button>
          </Row>
        ) : (
          <Row
            leading={<RowIcon name={user.status === "disabled" ? "minus" : "check"} />}
            title={user.status === "disabled" ? "Turned off" : "Can sign in"}
            description={
              user.status === "disabled"
                ? "They can’t sign in until you turn the account back on."
                : "Turning the account off signs them out and stops them signing in, without deleting anything."
            }
          >
            {user.status === "disabled" ? (
              <Button disabled={task.busy} onClick={() => void task.run(() => update({ disabled: false }))}>
                Turn on
              </Button>
            ) : (
              <Button
                disabled={task.busy}
                onClick={() =>
                  confirm({
                    title: `Turn off ${user.username}’s account?`,
                    description: "Their sessions end and they can’t sign in until you turn it back on.",
                    label: "Turn off",
                    run: () => update({ disabled: true }),
                  })
                }
              >
                Turn off…
              </Button>
            )}
          </Row>
        )}
        {signedIn && (
          <Row
            leading={<RowIcon name="signOut" />}
            title="Sessions"
            description="End every session they have open. Their unfinished transfers stop."
          >
            <Button
              disabled={task.busy}
              onClick={() =>
                confirm({
                  title: `Sign ${user.username} out everywhere?`,
                  description: "Every session for this account ends, and its unfinished transfers stop.",
                  label: "Sign out",
                  run: () => requestJson("POST", `/api/v1/admin/users/${user.id}/revoke`, { body: {} }).then(() => {}),
                })
              }
            >
              Sign out everywhere…
            </Button>
          </Row>
        )}
        {signedIn && (
          <Row
            leading={<RowIcon name="reset" />}
            title="Locked out?"
            description="Reset clears their password and authenticator and ends their sessions. They activate again with a new code."
          >
            <Button
              disabled={task.busy}
              onClick={() =>
                confirm({
                  title: `Reset ${user.username}’s credentials?`,
                  description: "Their password and authenticator are cleared and their sessions end. You’ll get a new activation code to give them.",
                  label: "Reset",
                  run: reset,
                })
              }
            >
              Reset…
            </Button>
          </Row>
        )}
      </Group>
    </>
  );
}

function NewUser({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (user: User, token: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<User["role"]>("user");
  return (
    <Dialog label="New user" onClose={onClose} className={styles.dialog}>
      <section className={styles.dialogBody}>
        <div className={styles.intro}>
          <h2 className={styles.dialogTitle}>New user</h2>
          <p className={styles.subtitle}>They activate the account with a one-time code that you give them.</p>
        </div>
        <Form
          label="Create user"
          busyLabel="Creating…"
          submit="end"
          secondary={
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          }
          action={async () => {
            const body = await requestJson("POST", "/api/v1/admin/users", { body: { username, role } });
            if (!isRecord(body) || typeof body.activation !== "string") throw invalidResponse("activation credential");
            await onCreated(parseUser(body.user), body.activation);
          }}
        >
          <Field
            label="Username"
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            minLength={3}
            maxLength={64}
            pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,63}"
            hint="3 to 64 letters, digits, dots, dashes or underscores."
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
          />
          <SelectField label="Role" value={role} options={ROLES} onChange={setRole} />
        </Form>
      </section>
    </Dialog>
  );
}

export function SourcesPage({ directory }: { directory: Directory }) {
  return (
    <Page
      title="Sources"
      description="Folders this server shares. Their roots come from the server configuration; give people access from Users."
    >
      {directory.error && <ErrorMessage>{directory.error}</ErrorMessage>}
      <Group title="Configured">
        {directory.sources ? (
          directory.sources.length ? (
            directory.sources.map((source) => (
              <Row
                key={source.id}
                leading={<RowIcon name="drive" />}
                title={source.name}
                description={<span className={styles.mono}>{source.id}</span>}
              >
                <Badge tone={source.status === "ok" ? "success" : source.status === "disabled" ? "neutral" : "warning"}>
                  {source.status === "ok" ? "Online" : source.status === "disabled" ? "Turned off" : "Unavailable"}
                </Badge>
                <Badge>{source.readOnly ? "Read-only" : "Writable"}</Badge>
              </Row>
            ))
          ) : (
            <div className={styles.rowPanel}>
              <p className={styles.empty}>No sources are configured.</p>
            </div>
          )
        ) : (
          <div className={styles.rowPanel}>
            <Pending>Loading sources…</Pending>
          </div>
        )}
      </Group>
    </Page>
  );
}

const POLICIES = [
  { value: "optional", label: "Optional", description: "Anyone can add an authenticator; nobody has to." },
  { value: "admins", label: "Required for administrators", description: "Administrators set one up before they can open files." },
  { value: "all", label: "Required for everyone", description: "Everyone sets one up before they can open files." },
] as const;

export function PolicyPage() {
  const account = useAccount();
  const [confirm, setConfirm] = useState<PendingConfirmation | null>(null);
  const ready = account.session.user.mfa;
  return (
    <Page title="Two-factor policy" description="Whether people must use an authenticator app to sign in.">
      <Group
        title="Require two-factor authentication"
        footer={
          ready
            ? "Changing the policy signs everyone out. People who must enroll do so at their next sign-in."
            : "Turn on two-factor authentication for your own account before requiring it of others."
        }
      >
        <div role="radiogroup" aria-label="Two-factor policy">
          {POLICIES.map((policy) => {
            const selected = account.mfaPolicy === policy.value;
            return (
              <button
                key={policy.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!ready && !selected}
                className={styles.choice}
                onClick={() => {
                  if (selected) return;
                  setConfirm({
                    title: "Change the two-factor policy?",
                    description: `${policy.label}. Everyone, including you, will need to sign in again.`,
                    label: "Change policy",
                    run: async () => {
                      await requestJson("PUT", "/api/v1/admin/policy", { body: { policy: policy.value } });
                      invalidateSession();
                    },
                  });
                }}
              >
                <span className={styles.choiceMark} aria-hidden="true">
                  {selected && <Icon name="check" size="sm" stroke="bold" />}
                </span>
                <span className={styles.rowText}>
                  <span className={styles.rowTitle}>{policy.label}</span>
                  <span className={styles.rowDescription}>{policy.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Group>
      {confirm && (
        <ChildDialog>
          <Confirmation confirmation={confirm} onClose={() => setConfirm(null)} />
        </ChildDialog>
      )}
    </Page>
  );
}

export function ActivityPage({ directory }: { directory: Directory }) {
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [more, setMore] = useState(true);
  const task = useTask();
  async function load(before?: number) {
    const body = await getJson(`/api/v1/admin/activity${before ? `?before=${before}` : ""}`);
    if (
      !isRecord(body) ||
      !Array.isArray(body.events) ||
      !body.events.every(
        (value) =>
          isRecord(value) &&
          typeof value.id === "number" &&
          typeof value.kind === "string" &&
          typeof value.at === "string" &&
          typeof value.actorId === "string" &&
          typeof value.targetId === "string",
      )
    )
      throw invalidResponse("security activity");
    const next = body.events as SecurityEvent[];
    setEvents((current) => (before ? [...current, ...next] : next));
    setMore(next.length === 100);
  }
  useEffect(() => {
    void task.run(() => load());
  }, []);
  const name = (id: string) =>
    directory.users?.find((user) => user.id === id)?.username ??
    (id === "operator" ? "Server operator" : id ? "Unknown account" : "Instance");
  return (
    <Page
      title="Activity"
      description="Sign-ins, account changes and policy changes, newest first."
      actions={
        <IconButton icon="refresh" label="Refresh" disabled={task.busy} spinning={task.busy} onClick={() => void task.run(() => load())} />
      }
    >
      {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
      <Group
        footer={
          more && events.length > 0 ? (
            <Button size="small" disabled={task.busy} onClick={() => void task.run(() => load(events.at(-1)?.id))}>
              {task.busy ? "Loading…" : "Show older events"}
            </Button>
          ) : undefined
        }
      >
        {events.length ? (
          events.map((event) => {
            const kind = event.kind.replaceAll("_", " ");
            return (
              <Row
                key={event.id}
                title={kind.charAt(0).toUpperCase() + kind.slice(1)}
                description={`${name(event.actorId)}${event.targetId ? ` → ${name(event.targetId)}` : ""}`}
              >
                <time className={styles.time} dateTime={event.at}>
                  {formatTime(event.at)}
                </time>
              </Row>
            );
          })
        ) : (
          <div className={styles.rowPanel}>
            {task.busy ? <Pending>Loading activity…</Pending> : !task.error && <p className={styles.empty}>No security events yet.</p>}
          </div>
        )}
      </Group>
    </Page>
  );
}
