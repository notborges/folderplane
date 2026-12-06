import type { KeyboardEvent, MouseEvent } from "react";
import { cx } from "../lib/cx";
import { check } from "../menus/types";
import { usePopupMenu } from "../menus/usePopupMenu";
import { Icon } from "./Icon";
import styles from "./Select.module.css";

export interface SelectOption<Value extends string> {
  value: Value;
  label: string;
  /** `true`, or a short reason shown beside the option. */
  disabled?: boolean | string;
}

export interface SelectProps<Value extends string> {
  value: Value;
  options: readonly SelectOption<Value>[];
  onChange: (value: Value) => void;
  /** The accessible name when no visible label names it through `labelledBy`. */
  label?: string;
  labelledBy?: string;
  describedBy?: string | undefined;
  /** "field" matches text inputs in forms; "small" sits in a row of small buttons. */
  size?: "field" | "small";
  disabled?: boolean;
  className?: string;
}

export function Select<Value extends string>({
  value,
  options,
  onChange,
  label,
  labelledBy,
  describedBy,
  size = "field",
  disabled = false,
  className,
}: SelectProps<Value>) {
  const menu = usePopupMenu();
  const selected = options.find((option) => option.value === value);
  const open = (trigger: HTMLElement) =>
    menu.toggle(trigger, {
      label: label ?? selected?.label ?? "Options",
      activeId: value,
      matchWidth: true,
      items: options.map((option) => ({
        ...check(option.value, option.label, option.value === value, () => {
          if (option.value !== value) onChange(option.value);
        }),
        ...(option.disabled ? { disabled: option.disabled } : {}),
      })),
    });
  return (
    <>
      <button
        type="button"
        className={cx(styles.select, size === "small" && styles.small, className)}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={(event: MouseEvent<HTMLButtonElement>) => open(event.currentTarget)}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !menu.open) {
            event.preventDefault();
            open(event.currentTarget);
          }
        }}
      >
        <span className={styles.value}>{selected?.label ?? "Choose…"}</span>
        <Icon name="chevronDown" size="sm" className={styles.chevron} />
      </button>
      {menu.element}
    </>
  );
}
