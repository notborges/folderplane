import type { CSSProperties } from "react";
import styles from "./Slider.module.css";

interface SliderProps {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}

/** A compact range control, with small and large ends drawn as in Finder's status bar. */
export function Slider({ label, min, max, value, onChange }: SliderProps) {
  return (
    <span className={styles.slider}>
      <span className={styles.end} data-size="small" aria-hidden="true" />
      <input
        type="range"
        className={styles.input}
        aria-label={label}
        title={label}
        min={min}
        max={max}
        value={value}
        style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={event => onChange(Number(event.target.value))}
        onKeyDown={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
      />
      <span className={styles.end} data-size="large" aria-hidden="true" />
    </span>
  );
}
