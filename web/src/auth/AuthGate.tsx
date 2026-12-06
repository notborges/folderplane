import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import folderplaneIcon from "../assets/folderplane.png";
import { errorMessage, requestJson } from "../api/http";
import { invalidateSession, onSessionLost, setVerificationHandler } from "../api/session";
import { applyTheme, readThemePreference } from "../app/theme";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Account, type AccountActions } from "./AccountContext";
import { accountContext, authenticate, type AccountContext as Context } from "./api";
import { AccountDialog, type AccountView } from "./AccountDialog";
import { ErrorMessage, Field, Form, Pending, useTask } from "./controls";
import { Enrollment } from "./Enrollment";
import { useSessionActivity } from "./useSessionActivity";
import styles from "./Auth.module.css";

function coverAndReload() {
  const root = document.getElementById("root");
  if (root) root.style.visibility = "hidden";
  window.location.replace(window.location.pathname);
}

function clearLegacyStorage() {
  try {
    for (const key of Object.keys(localStorage))
      if (
        key === "filecanvas.boardCache" ||
        key === "filecanvas.lastBoard" ||
        key === "filecanvas.sources" ||
        key === "filecanvas.resume" ||
        key.startsWith("filecanvas.camera.")
      )
        localStorage.removeItem(key);
  } catch {
    /* Storage can be disabled by browser policy. */
  }
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [context, setContext] = useState<Context | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<AccountView | null>(null);
  const [verification, setVerification] = useState(false);
  const verificationQueue = useRef<
    { action: () => Promise<unknown>; resolve: (value: unknown) => void; reject: (reason: Error) => void }[]
  >([]);
  const previous = useRef<Context | null>(null);
  const task = useTask();
  useSessionActivity(context?.session.kind === "full");

  const refresh = useCallback(async () => {
    const next = await accountContext();
    const before = previous.current;
    if (
      before?.session.kind === "full" &&
      (next.session.kind !== "full" ||
        next.session.user?.id !== before.session.user?.id ||
        JSON.stringify(next.grants) !== JSON.stringify(before.grants))
    ) {
      invalidateSession();
      return;
    }
    previous.current = next;
    setContext(next);
    setError(null);
  }, []);

  useEffect(() => {
    applyTheme(readThemePreference());
    clearLegacyStorage();
    const lost = onSessionLost(coverAndReload);
    setVerificationHandler(
      (action) =>
        new Promise((resolve, reject) => {
          if (verificationQueue.current.length >= 8) {
            reject(new Error("Finish account verification before trying another change."));
            return;
          }
          verificationQueue.current.push({ action, resolve, reject });
          setVerification(true);
        }),
    );
    void refresh().catch((error) => setError(errorMessage(error, "Couldn’t load your account.")));
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && previous.current?.session.kind === "full")
        void refresh().catch(() => {});
    }, 15_000);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("folderplane-auth") : null;
    if (channel) channel.onmessage = () => invalidateSession();
    const onFocus = () => {
      if (previous.current?.session.kind !== "enroll") void refresh().catch(() => {});
    };
    const hide = () => {
      const root = document.getElementById("root");
      if (root) root.style.visibility = "hidden";
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) coverAndReload();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      lost();
      setVerificationHandler(null);
      clearInterval(timer);
      channel?.close();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [refresh]);

  // Inert does not stop window-level workspace shortcuts. If disabling a
  // control drops focus outside the dialogs, return focus before handling keys.
  const overlay = view !== null || verification;
  useEffect(() => {
    if (!overlay) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"], [role="menu"]')) return;
      event.stopPropagation();
      if (event.key === "Tab") return;
      const dialogs = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')];
      dialogs.filter((dialog) => !dialog.closest("[inert]")).at(-1)?.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [overlay]);

  const logout = useCallback(async () => {
    await requestJson("POST", "/api/v1/auth/logout", { body: {} });
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("folderplane-auth") : null;
    channel?.postMessage("signed-out");
    channel?.close();
    invalidateSession();
  }, []);

  if (!context)
    return (
      <AuthScreen>
        {error ? (
          <AuthCard title="Couldn’t reach Folderplane">
            <ErrorMessage>{task.error ?? error}</ErrorMessage>
            <Button variant="primary" className={styles.submit} disabled={task.busy} onClick={() => void task.run(refresh)}>
              {task.busy ? "Trying again…" : "Try again"}
            </Button>
          </AuthCard>
        ) : (
          <div className={styles.connecting}>
            <img src={folderplaneIcon} className={styles.mark} alt="Folderplane" />
            <Pending>Connecting to Folderplane…</Pending>
          </div>
        )}
      </AuthScreen>
    );

  if (context.session.kind !== "full" || !context.session.user)
    return (
      <AuthScreen encrypted={context.encrypted}>
        {context.session.kind === "enroll" ? (
          <AuthCard wide>
            <Enrollment level={1} onDone={coverAndReload} onCancel={() => void task.run(logout)} />
            {task.error && <ErrorMessage>{task.error}</ErrorMessage>}
          </AuthCard>
        ) : (
          <Login context={context} onCancel={logout} onChange={refresh} />
        )}
      </AuthScreen>
    );

  const cancelVerification = () => {
    for (const pending of verificationQueue.current.splice(0)) pending.reject(new Error("Verification cancelled."));
    setVerification(false);
  };
  const value: AccountActions = {
    ...context,
    session: { ...context.session, user: context.session.user },
    openAccount: () => setView("account"),
    openAdmin: () => setView("admin"),
    logout,
    refresh,
  };
  return (
    <Account.Provider value={value}>
      {children}
      <div className={styles.layer} onKeyDown={(event) => event.stopPropagation()}>
        {view && <AccountDialog view={view} onClose={() => setView(null)} />}
        {verification && (
          <Dialog label="Verify your account" onClose={cancelVerification} className={styles.dialog}>
            <Reauthentication
              mfa={context.session.user.mfa}
              onCancel={cancelVerification}
              onDone={async () => {
                setVerification(false);
                for (const pending of verificationQueue.current.splice(0)) {
                  try {
                    pending.resolve(await pending.action());
                  } catch (error) {
                    pending.reject(error instanceof Error ? error : new Error("The action failed."));
                  }
                }
              }}
            />
          </Dialog>
        )}
      </div>
    </Account.Provider>
  );
}

function AuthScreen({ encrypted, children }: { encrypted?: boolean; children: ReactNode }) {
  return (
    <main className={styles.center}>
      <div className={styles.authColumn}>
        {children}
        {encrypted !== undefined && (
          <p className={styles.connection} data-encrypted={encrypted}>
            <Icon name={encrypted ? "lock" : "alert"} size="xs" />
            {encrypted ? "HTTPS connection" : "HTTP connection · traffic is unencrypted"}
          </p>
        )}
      </div>
    </main>
  );
}

function AuthCard({
  title,
  subtitle,
  footer,
  wide = false,
  children,
}: {
  title?: string;
  subtitle?: string | undefined;
  footer?: ReactNode | undefined;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.card} data-wide={wide || undefined}>
      <img src={folderplaneIcon} className={styles.mark} alt="Folderplane" />
      {title && (
        <div className={styles.intro}>
          <h1 className={styles.title}>{title}</h1>
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
        </div>
      )}
      {children}
      {footer && <div className={styles.cardFooter}>{footer}</div>}
    </section>
  );
}

function Login({
  context,
  onChange,
  onCancel,
}: {
  context: Context;
  onChange: () => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const cancel = useTask();
  const [activation, setActivation] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  if (context.session.kind === "mfa")
    return (
      <AuthCard
        title="Verify it’s you"
        subtitle={
          recovery
            ? "Enter one of the recovery codes you saved when you set up two-factor authentication."
            : "Enter the six-digit code from your authenticator app."
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="small"
              onClick={() => {
                setRecovery((value) => !value);
                setCode("");
              }}
            >
              {recovery ? "Use authenticator instead" : "Use a recovery code"}
            </Button>
            <Button variant="ghost" size="small" disabled={cancel.busy} onClick={() => void cancel.run(onCancel)}>
              Use another account
            </Button>
            {cancel.error && <ErrorMessage>{cancel.error}</ErrorMessage>}
          </>
        }
      >
        <Form
          label="Continue"
          busyLabel="Verifying…"
          submit="block"
          action={async () => {
            const session = await authenticate("mfa", { code: code.trim() });
            if (session.kind === "full") coverAndReload();
            else await onChange();
          }}
        >
          <Field
            key={recovery ? "recovery" : "authenticator"}
            label={recovery ? "Recovery code" : "Authenticator code"}
            code
            autoFocus
            autoComplete={recovery ? "off" : "one-time-code"}
            autoCapitalize="none"
            spellCheck={false}
            inputMode={recovery ? "text" : "numeric"}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
        </Form>
      </AuthCard>
    );
  return (
    <AuthCard
      title={activation ? "Activate your account" : "Sign in to Folderplane"}
      subtitle={
        activation ? "Enter the activation code from your administrator and choose a password." : undefined
      }
      footer={
        <>
          <span className={styles.footerNote}>{activation ? "Already activated?" : "Have an activation code?"}</span>
          <Button
            variant="ghost"
            size="small"
            onClick={() => {
              setActivation((value) => !value);
              setPassword("");
              setToken("");
            }}
          >
            {activation ? "Sign in" : "Activate account"}
          </Button>
        </>
      }
    >
      <Form
        key={activation ? "activate" : "login"}
        label={activation ? "Activate account" : "Sign in"}
        busyLabel={activation ? "Activating…" : "Signing in…"}
        submit="block"
        action={async () => {
          const session = await authenticate(
            activation ? "activate" : "login",
            activation ? { token: token.trim(), password } : { username, password },
          );
          setPassword("");
          setToken("");
          if (session.kind === "full") coverAndReload();
          else await onChange();
        }}
      >
        {activation ? (
          <Field
            label="Activation code"
            code
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={token}
            onChange={(event) => setToken(event.target.value)}
            required
          />
        ) : (
          <Field
            label="Username"
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
          />
        )}
        <Field
          label={activation ? "Choose a password" : "Password"}
          type="password"
          autoComplete={activation ? "new-password" : "current-password"}
          hint={activation ? "Use a unique password of 15 to 128 characters." : undefined}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </Form>
    </AuthCard>
  );
}

function Reauthentication({
  mfa,
  onDone,
  onCancel,
}: {
  mfa: boolean;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  return (
    <section className={styles.dialogBody}>
      <div className={styles.intro}>
        <h2 className={styles.dialogTitle}>Verify your account</h2>
        <p className={styles.subtitle}>Confirm your credentials to complete this change.</p>
      </div>
      <Form
        label="Verify and continue"
        busyLabel="Verifying…"
        submit="end"
        secondary={
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        }
        action={async () => {
          await authenticate("reauthenticate", { password, code });
          setPassword("");
          setCode("");
          await onDone();
        }}
      >
        <Field
          label="Current password"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {mfa && (
          <Field
            label="Authenticator code"
            code
            autoComplete="one-time-code"
            inputMode="numeric"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
        )}
      </Form>
    </section>
  );
}
