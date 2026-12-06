import { tooltip } from "./Button";
import { Icon, type IconName } from "./Icon";
import styles from "./SegmentedControl.module.css";

export interface SegmentOption<Value extends string> {
  value: Value;
  label: string;
  icon: IconName;
  shortcut?: string;
  /** `true`, or why the option isn't available, shown as its tooltip. */
  disabled?: boolean | string;
}

interface SegmentedControlProps<Value extends string> {
  label: string;
  value: Value;
  options: readonly SegmentOption<Value>[];
  onChange: (value: Value) => void;
  /** Show the options' labels instead of their icons. */
  text?: boolean;
  disabled?: boolean;
}

export function SegmentedControl<Value extends string>({ label, value, options, onChange, text = false, disabled = false }: SegmentedControlProps<Value>) {
  return (
    <div
      className={styles.group}
      data-text={text || undefined}
      role="group"
      aria-label={label}
      style={{ ["--index" as string]: Math.max(0, options.findIndex(option => option.value === value)) }}
    >
      <span className={styles.indicator} aria-hidden="true" />
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className={styles.option}
          aria-label={option.label}
          aria-pressed={option.value === value}
          title={typeof option.disabled === "string" ? option.disabled : text ? undefined : tooltip(option.label, option.shortcut)}
          disabled={disabled || Boolean(option.disabled)}
          onClick={() => onChange(option.value)}
        >
          {text ? option.label : <Icon name={option.icon} size="sm" />}
        </button>
      ))}
    </div>
  );
}
