import { createContext, useCallback, useContext, useId, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { cx } from "../lib/cx";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import styles from "./Auth.module.css";

export interface ModalHostValue {
  /** Where dialogs opened from inside the modal render: after it, outside its clipped, blurred panel. */
  layer: HTMLElement | null;
  /** Keeps the modal open while `element` shows something that is lost on close. Returns the release. */
  hold: (element: HTMLElement) => () => void;
}

export const ModalHost = createContext<ModalHostValue | null>(null);

export function ChildDialog({ children }: { children: ReactNode }) {
  const host = useContext(ModalHost);
  if (!host) return children;
  return host.layer ? createPortal(children, host.layer) : null;
}

/** Keeps the account modal from closing while the returned ref's element shows. Does nothing outside it. */
export function useKeepOpen<T extends HTMLElement>(): Ref<T> {
  const host = useContext(ModalHost);
  const hold = host?.hold;
  return useCallback(
    (element: T | null) => {
      if (element && hold) return hold(element);
    },
    [hold],
  );
}

export function Page({
  title,
  description,
  actions,
  back,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { label: string; onClick: () => void };
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.page} aria-labelledby={id}>
      <header className={styles.pageHeader}>
        <div className={styles.intro}>
          {back && (
            <Button autoFocus variant="ghost" size="small" icon="chevronLeft" className={styles.back} onClick={back.onClick}>
              {back.label}
            </Button>
          )}
          <h2 id={id} className={styles.pageTitle}>
            {title}
          </h2>
          {description && <p className={styles.pageDescription}>{description}</p>}
        </div>
        {actions && <div className={styles.pageActions}>{actions}</div>}
      </header>
      <div className={styles.pageBody}>{children}</div>
    </section>
  );
}

export function Group({
  title,
  aside,
  footer,
  className,
  ref,
  children,
}: {
  title?: string;
  aside?: ReactNode;
  footer?: ReactNode;
  className?: string | undefined;
  ref?: Ref<HTMLElement> | undefined;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section ref={ref} className={styles.groupSection} aria-labelledby={title ? id : undefined}>
      {(title || aside) && (
        <div className={styles.groupHead}>
          {title && (
            <h3 id={id} className={styles.groupTitle}>
              {title}
            </h3>
          )}
          {aside}
        </div>
      )}
      <div className={cx(styles.group, className)}>{children}</div>
      {footer && <p className={styles.groupFooter}>{footer}</p>}
    </section>
  );
}

export function Row({
  title,
  description,
  leading,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={styles.row}>
      {leading}
      <div className={styles.rowText}>
        <div className={styles.rowTitle}>{title}</div>
        {description && <div className={styles.rowDescription}>{description}</div>}
      </div>
      {children && <div className={styles.rowControls}>{children}</div>}
    </div>
  );
}

export function RowLink({
  title,
  description,
  leading,
  onClick,
  ...data
}: {
  title: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  onClick: () => void;
  [data: `data-${string}`]: string;
}) {
  return (
    <button type="button" className={cx(styles.row, styles.rowLink)} onClick={onClick} {...data}>
      {leading}
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{title}</span>
        {description && <span className={styles.rowDescription}>{description}</span>}
      </span>
      <Icon name="chevronRight" size="sm" className={styles.rowChevron} />
    </button>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "success" | "warning"; children: ReactNode }) {
  return (
    <span className={styles.badge} data-tone={tone}>
      {children}
    </span>
  );
}

export function Initial({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return (
    <span className={styles.initial} data-size={size} aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function RowIcon({ name, tone }: { name: IconName; tone?: "warning" | undefined }) {
  return (
    <span className={styles.rowIcon} data-tone={tone}>
      <Icon name={name} size="md" />
    </span>
  );
}

export const formatTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
