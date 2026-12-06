import { useEffect, useState } from "react";
import { readStorage, writeStorage } from "../lib/storage";

export type ThemePreference = "dark" | "light" | "system";
type Theme = "dark" | "light";

const STORAGE_KEY = "filecanvas.theme";
// Approximates --board in tokens.css; theme-color is read before CSS loads.
const BROWSER_CHROME_COLOR: Record<Theme, string> = { dark: "#0e0f12", light: "#e8e9ec" };

export function readThemePreference(): ThemePreference {
  const stored = readStorage(STORAGE_KEY);
  return stored === "light" || stored === "system" ? stored : "dark";
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(preference: ThemePreference): void {
  const theme = preference === "system" ? systemTheme() : preference;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BROWSER_CHROME_COLOR[theme]);
}

export function useTheme(): [ThemePreference, (preference: ThemePreference) => void] {
  const [preference, setPreference] = useState(readThemePreference);

  useEffect(() => {
    writeStorage(STORAGE_KEY, preference);
    applyTheme(preference);
    if (preference !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const follow = () => applyTheme("system");
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [preference]);

  return [preference, setPreference];
}
