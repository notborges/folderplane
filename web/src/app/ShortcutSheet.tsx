import { useRestoreFocus } from "../lib/useRestoreFocus";
import { Dialog } from "../ui/Dialog";
import { Kbd } from "../ui/Kbd";
import styles from "./ShortcutSheet.module.css";

/** One shortcut: its keys (each drawn as a chip; "or" separates alternatives) and what it does. */
type Shortcut = readonly [keys: readonly string[], action: string];

const SECTIONS: ReadonlyArray<{ title: string; shortcuts: readonly Shortcut[] }> = [
  {
    title: "Board",
    shortcuts: [
      [["Space", "drag"], "Pan, from anywhere"],
      [["⌘", "scroll"], "Zoom around the pointer"],
      [["⌘", "+", "or", "⌘", "−"], "Zoom in or out"],
      [["⇧", "0"], "Zoom to 100%"],
      [["⇧", "1"], "Fit everything"],
      [["⇧", "2"], "Fit the selection"],
      [["⇧", "drag"], "Select with a marquee"],
      [["⌘", "A"], "Select every object"],
      [["⌫"], "Remove the selection"],
      [["esc"], "Deselect, or leave focus"],
    ],
  },
  {
    title: "Objects",
    shortcuts: [
      [["↵", "or", "double-click"], "Focus the object"],
      [["←", "→", "↑", "↓"], "Nudge (⇧ for further)"],
      [["⇧", "click"], "Add to the selection"],
      [["⌘", "drag"], "Move without snapping"],
      [["⇧", "F10"], "Open the object's menu"],
    ],
  },
  {
    title: "Folders",
    shortcuts: [
      [["↵"], "Open"],
      [["⌘", "↵", "or", "middle-click"], "Open in a new frame"],
      [["Space"], "Quick Look"],
      [["⌘", "I"], "Get Info"],
      [["⌘", "↑", "or", "⌫"], "Enclosing folder"],
      [["⌘", "[", "or", "⌘", "]"], "Back or forward"],
      [["⌘", "F", "or", "/"], "Filter"],
      [["⇧", "⌘", "G"], "Type a path"],
      [["⌥", "⌘", "1", "or", "2"], "List or thumbnails"],
      [["a–z"], "Jump to a name"],
    ],
  },
  {
    title: "Changing files",
    shortcuts: [
      [["F2", "or", "click the name"], "Rename"],
      [["⌥", "⌘", "N"], "New folder"],
      [["⌘", "C"], "Copy files"],
      [["⌘", "V"], "Paste copies here"],
      [["⌥", "⌘", "V"], "Move the copied files here"],
      [["⌘", "D"], "Duplicate"],
      [["drag"], "Move within a source, copy to another"],
      [["⌥", "drag"], "Copy within a source"],
      [["⇧", "drag"], "Move to another source"],
      [["⌘", "⌫", "or", "Delete"], "Move to the Trash"],
      [["⌘", "Z"], "Undo the last change"],
    ],
  },
  {
    title: "Video",
    shortcuts: [
      [["Space", "or", "K"], "Play or pause"],
      [["J", "or", "L"], "Back or forward 10 seconds"],
      [["←", "→"], "Back or forward 5 seconds (not in Quick Look)"],
      [["↑", "↓"], "Volume (not in Quick Look)"],
      [[",", "or", "."], "Step a frame while paused"],
      [["<", "or", ">"], "Slower or faster"],
      [["0–9"], "Jump to 0–90%"],
      [["M"], "Mute"],
      [["C"], "Subtitles on or off"],
      [["F", "or", "double-click"], "Full screen"],
    ],
  },
  {
    title: "Quick Look",
    shortcuts: [
      [["←", "→"], "Previous or next file"],
      [["I"], "Show or hide info"],
      [["+", "or", "−"], "Zoom a picture or PDF"],
      [["0"], "Fit again"],
      [["R"], "Turn a picture"],
    ],
  },
  {
    title: "Everywhere",
    shortcuts: [
      [["⌘", "K"], "Search and commands"],
      [["⌘", "\\"], "Show or hide places"],
      [["?"], "These shortcuts"],
    ],
  },
];

/** Every keyboard shortcut, grouped by where it works. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  useRestoreFocus();
  return (
    <Dialog label="Keyboard shortcuts" onClose={onClose} className={styles.sheet}>
      <header className={styles.header}>
        <h2>Keyboard shortcuts</h2>
        <Kbd>esc</Kbd>
      </header>
      <div className={styles.sections} data-scroll-area="">
        {SECTIONS.map(section => (
          <section key={section.title} className={styles.section}>
            <h3 className={styles.title}>{section.title}</h3>
            <dl className={styles.list}>
              {section.shortcuts.map(([keys, action]) => (
                <div key={action} className={styles.row}>
                  <dt className={styles.action}>{action}</dt>
                  <dd className={styles.keys}>
                    {keys.map((key, index) => key === "or"
                      ? <span key={index} className={styles.or}>or</span>
                      : <Kbd key={index}>{key}</Kbd>)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className={styles.note}>
        The browser keeps ⌘N, ⌘T, ⌘W and ⌘1–9 for itself; use ⌘K to make boards, and ⌥⌘1 / ⌥⌘2 for folder views.
      </p>
    </Dialog>
  );
}
