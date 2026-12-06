import type { ComponentPropsWithoutRef } from "react";
import { cx } from "../lib/cx";
import { Icon, type IconName } from "./Icon";
import motion from "./motion.module.css";
import styles from "./Button.module.css";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "small" | "normal";

/** The tooltip for a control: its name, with the shortcut when there is one. */
export function tooltip(label: string, shortcut?: string): string {
  return shortcut ? `${label} (${shortcut})` : label;
}

interface ButtonLookProps {
  variant?: Variant | undefined;
  size?: Size | undefined;
  icon?: IconName | undefined;
}

function buttonClass({ variant = "secondary", size = "normal" }: ButtonLookProps, className?: string) {
  return cx(styles.button, styles[variant], size === "small" && styles.small, className);
}

interface ButtonProps extends ButtonLookProps, ComponentPropsWithoutRef<"button"> {
  shortcut?: string;
}

/** A labelled action. Primary is the one inverted button per surface; colour is for selection. */
export function Button({ type = "button", variant, size, icon, shortcut, className, children, title, ...props }: ButtonProps) {
  return (
    <button type={type} className={buttonClass({ variant, size }, className)} title={title ?? (shortcut ? tooltip(String(children), shortcut) : undefined)} {...props}>
      {icon && <Icon name={icon} size={size === "small" ? "sm" : "md"} />}
      {children}
    </button>
  );
}

interface LinkButtonProps extends ButtonLookProps, ComponentPropsWithoutRef<"a"> {
  href: string;
}

/** Looks like a Button, navigates or downloads like a link. */
export function LinkButton({ variant, size, icon, className, children, ...props }: LinkButtonProps) {
  return (
    <a className={buttonClass({ variant, size }, className)} {...props}>
      {icon && <Icon name={icon} size={size === "small" ? "sm" : "md"} />}
      {children}
    </a>
  );
}

interface IconLookProps {
  icon: IconName;
  /** Accessible name, also shown as the tooltip. */
  label: string;
  /** Keyboard shortcut appended to the tooltip, e.g. "Alt+←". */
  shortcut?: string;
  size?: "small" | "normal" | "large";
}

const ICON_SIZE = { small: "sm", normal: "md", large: "xl" } as const;

function iconButtonClass(size: IconLookProps["size"] = "normal", className?: string) {
  return cx(styles.iconButton, size !== "normal" && styles[size], className);
}

interface IconButtonProps extends IconLookProps, Omit<ComponentPropsWithoutRef<"button">, "type" | "children" | "title" | "aria-label"> {
  spinning?: boolean;
}

/**
 * A button that is only an icon. Its box follows `--icon-button-size` and
 * `--icon-button-radius`, so bars and tabs can make their controls concentric.
 */
export function IconButton({ icon, label, shortcut, size = "normal", spinning = false, className, ...props }: IconButtonProps) {
  return (
    <button type="button" className={iconButtonClass(size, className)} aria-label={label} title={tooltip(label, shortcut)} {...props}>
      <Icon name={icon} size={ICON_SIZE[size]} className={spinning ? motion.spin : undefined} />
    </button>
  );
}

interface IconLinkProps extends IconLookProps, Omit<ComponentPropsWithoutRef<"a">, "children" | "title" | "aria-label"> {
  href: string;
}

/** An IconButton that is a link, for downloads. */
export function IconLink({ icon, label, shortcut, size = "normal", className, ...props }: IconLinkProps) {
  return (
    <a className={iconButtonClass(size, className)} aria-label={label} title={tooltip(label, shortcut)} {...props}>
      <Icon name={icon} size={ICON_SIZE[size]} />
    </a>
  );
}
