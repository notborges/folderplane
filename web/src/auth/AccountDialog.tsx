import { useCallback, useMemo, useRef, useState } from "react";
import { cx } from "../lib/cx";
import { IconButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon, type IconName } from "../ui/Icon";
import { useAccount } from "./AccountContext";
import { Initial, ModalHost } from "./AccountFrame";
import { SecurityPage, SessionsPage } from "./AccountPage";
import { ActivityPage, PolicyPage, SourcesPage, UsersPage, useDirectory } from "./AdminPage";
import { ErrorMessage, useTask } from "./controls";
import styles from "./Auth.module.css";

export type AccountView = "account" | "admin";
type Section = "security" | "sessions" | "users" | "sources" | "policy" | "activity";

const NAVIGATION: readonly {
  title: string;
  admin: boolean;
  items: readonly { id: Section; label: string; icon: IconName }[];
}[] = [
  {
    title: "Account",
    admin: false,
    items: [
      { id: "security", label: "Sign-in and security", icon: "key" },
      { id: "sessions", label: "Sessions", icon: "monitor" },
    ],
  },
  {
    title: "Administration",
    admin: true,
    items: [
      { id: "users", label: "Users", icon: "users" },
      { id: "sources", label: "Sources", icon: "drive" },
      { id: "policy", label: "Two-factor policy", icon: "shield" },
      { id: "activity", label: "Activity", icon: "pulse" },
    ],
  },
];

const ADMIN_SECTIONS: ReadonlySet<Section> = new Set(["users", "sources", "policy", "activity"]);

/** Keep visited pages mounted to preserve one-time codes until the user saves them. */
export function AccountDialog({ view, onClose }: { view: AccountView; onClose: () => void }) {
  const account = useAccount();
  const user = account.session.user;
  const admin = user.role === "admin";
  const [requested, setSection] = useState<Section>(view === "admin" && admin ? "users" : "security");
  const section: Section = !admin && ADMIN_SECTIONS.has(requested) ? "security" : requested;
  const [visited, setVisited] = useState<ReadonlySet<Section>>(() => new Set([section]));
  if (!visited.has(section)) setVisited(new Set([...visited, section]));
  const directory = useDirectory(admin && [...visited].some((id) => ADMIN_SECTIONS.has(id)));
  const signOut = useTask();

  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const holds = useRef(new Set<HTMLElement>());
  const pages = useRef(new Map<Section, HTMLElement>());
  const hold = useCallback((element: HTMLElement) => {
    holds.current.add(element);
    return () => void holds.current.delete(element);
  }, []);
  const host = useMemo(() => ({ layer, hold }), [layer, hold]);

  const requestClose = () => {
    const held = [...holds.current].at(-1);
    if (!held) {
      onClose();
      return;
    }
    for (const [id, page] of pages.current) if (page.contains(held)) setSection(id);
    requestAnimationFrame(() => {
      held.scrollIntoView({ block: "nearest", behavior: "smooth" });
      const buttons = held.querySelectorAll<HTMLElement>("button:not(:disabled)");
      buttons[buttons.length - 1]?.focus({ preventScroll: true });
    });
  };

  const page = (id: Section) => {
    switch (id) {
      case "security":
        return <SecurityPage />;
      case "sessions":
        return <SessionsPage />;
      case "users":
        return <UsersPage directory={directory} onOpenSecurity={() => setSection("security")} />;
      case "sources":
        return <SourcesPage directory={directory} />;
      case "policy":
        return <PolicyPage />;
      case "activity":
        return <ActivityPage directory={directory} />;
    }
  };

  return (
    <ModalHost.Provider value={host}>
      <div ref={setLayer} className={styles.layer}>
        <Dialog label="Settings" onClose={requestClose} className={cx(styles.modal, admin && styles.modalWide)}>
          <div className={styles.settings}>
            <nav className={styles.sidebar} aria-label="Settings">
              <div className={styles.whoami}>
                <Initial name={user.username} size="lg" />
                <div className={styles.whoamiText}>
                  <span className={styles.whoamiName}>{user.username}</span>
                  <span className={styles.whoamiRole}>{admin ? "Administrator" : "User"}</span>
                </div>
              </div>
              {NAVIGATION.filter((group) => admin || !group.admin).map((group) => (
                <div key={group.title} className={styles.navGroup}>
                  <span className={styles.navTitle}>{group.title}</span>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.navRow}
                      aria-current={section === item.id ? "page" : undefined}
                      onClick={() => setSection(item.id)}
                    >
                      <Icon name={item.icon} size="md" className={styles.navIcon} />
                      <span className={styles.navLabel}>{item.label}</span>
                    </button>
                  ))}
                </div>
              ))}
              <div className={styles.sidebarFooter}>
                {signOut.error && <ErrorMessage>{signOut.error}</ErrorMessage>}
                <button
                  type="button"
                  className={styles.navRow}
                  disabled={signOut.busy}
                  onClick={() => void signOut.run(account.logout)}
                >
                  <Icon name="signOut" size="md" className={styles.navIcon} />
                  <span className={styles.navLabel}>{signOut.busy ? "Signing out…" : "Sign out"}</span>
                </button>
              </div>
            </nav>
            <div className={styles.content}>
              {[...visited]
                .filter((id) => admin || !ADMIN_SECTIONS.has(id))
                .map((id) => (
                  <div
                    key={id}
                    ref={(element) => {
                      if (!element) return;
                      pages.current.set(id, element);
                      return () => void pages.current.delete(id);
                    }}
                    className={styles.pageSlot}
                    hidden={id !== section}
                  >
                    {page(id)}
                  </div>
                ))}
            </div>
            <IconButton icon="close" label="Close" shortcut="Esc" className={styles.close} onClick={requestClose} />
          </div>
        </Dialog>
      </div>
    </ModalHost.Provider>
  );
}
