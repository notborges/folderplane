import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { applyTheme, readThemePreference } from "./app/theme";
import "./styles/tokens.css";
import "./styles/base.css";

// Apply the stored theme before the first render to avoid a flash.
applyTheme(readThemePreference());

// Video frames used to be taken in the browser and kept here; the server makes
// them now, so the old store is only taking up space.
try {
  indexedDB.deleteDatabase("filecanvas-frames");
} catch {
  // Storage not available: nothing to clear.
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
