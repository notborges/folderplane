import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { contentUrl, downloadUrl } from "../api/content";
import { kindLabel } from "../files/fileTypes";
import { FileIcon } from "../files/FileIcon";
import { formatSize, formatTimestamp } from "../files/format";
import type { Entry } from "../files/types";
import { motionDuration, motionEasing } from "../lib/motion";
import { FilePreview } from "../thumbnails/FilePreview";
import { Button, IconButton, IconLink } from "../ui/Button";
import chrome from "../ui/chrome.module.css";
import { Viewer } from "../viewers/Viewer";
import { viewerKind } from "../viewers/viewerKind";
import { ViewerToolsSlot } from "../viewers/ViewerTools";
import { QuickLookInfo } from "./QuickLookInfo";
import styles from "./QuickLook.module.css";

export interface QuickLookRequest {
  sourceId: string;
  entries: readonly Entry[];
  index: number;
}

interface QuickLookProps {
  request: QuickLookRequest;
  onIndexChange: (index: number) => void;
  onPin: (sourceId: string, entry: Entry) => void;
  onClose: () => void;
}

/** Thumbnails on each side of the current file in the strip. */
const STRIP_REACH = 12;

/**
 * A large, temporary look at a file. It grows out of the thumbnail it was
 * opened from and shrinks back into it, steps through the folder with the
 * arrow keys or the strip of thumbnails, and closes with Space or Escape.
 */
export function QuickLook({ request, onIndexChange, onPin, onClose }: QuickLookProps) {
  const { sourceId, entries, index } = request;
  const entry = entries[index];
  const dialog = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<Element | null>(null);
  const [closing, setClosing] = useState(false);
  const [toolsSlot, setToolsSlot] = useState<HTMLSpanElement | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const direction = useStepDirection(index);

  useEffect(() => {
    dialog.current?.focus();
    return () => {
      if (restoreFocus.current instanceof HTMLElement) restoreFocus.current.focus({ preventScroll: true });
    };
  }, []);

  // Grow out of the thumbnail (measured before the dialog takes focus).
  useLayoutEffect(() => {
    restoreFocus.current = document.activeElement;
    const element = content.current;
    if (!element || !entry) return;
    const origin = findOrigin(entry);
    element.animate(origin ? flipFrom(origin, element.getBoundingClientRect()) : popIn(), {
      duration: motionDuration("--duration-spring", 520),
      easing: motionEasing("--ease-spring"),
    });
    // Only on open; stepping between files has its own transition.
  }, []);

  if (!entry) return null;
  const hasPrevious = index > 0;
  const hasNext = index < entries.length - 1;
  const kind = viewerKind(entry);
  const media = kind === "image" || kind === "video";
  // The browser renders these itself, in a tab the server sandboxes.
  const opensInTab = media || kind === "audio";

  function requestClose() {
    if (closing) return;
    setClosing(true);
    const element = content.current;
    const origin = entry ? findOrigin(entry) : null;
    const duration = motionDuration("--duration-normal", 200);
    if (element) {
      element.animate(origin ? flipFrom(origin, element.getBoundingClientRect()).reverse() : popIn().reverse(), {
        duration,
        easing: motionEasing("--ease-in-out"),
        fill: "forwards",
      });
    }
    window.setTimeout(onClose, duration);
  }

  function handleKeyDown(event: KeyboardEvent) {
    const inMedia = event.target instanceof HTMLMediaElement || event.target instanceof HTMLInputElement;
    if (event.key === "Escape") requestClose();
    else if (event.key === " " && !inMedia) requestClose();
    else if ((event.key === "ArrowLeft" || event.key === "ArrowUp") && !inMedia && hasPrevious) onIndexChange(index - 1);
    else if ((event.key === "ArrowRight" || event.key === "ArrowDown") && !inMedia && hasNext) onIndexChange(index + 1);
    else if (event.key === "i" && !event.metaKey && !event.ctrlKey && !event.altKey && !inMedia) setInfoOpen(open => !open);
    else if (event.key === "Tab") {
      trapFocus(event);
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function trapFocus(event: KeyboardEvent) {
    const focusable = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], video, input, [tabindex="0"]');
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const stripStart = Math.max(0, index - STRIP_REACH);
  const strip = entries.slice(stripStart, index + STRIP_REACH + 1);

  return (
    <div
      ref={dialog}
      className={styles.quickLook}
      data-closing={closing || undefined}
      data-strip={entries.length > 1 || undefined}
      data-info={infoOpen || undefined}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${entry.name}`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.veil} onPointerDown={requestClose} />

      <header className={styles.header}>
        <FileIcon entry={entry} size={18} />
        <div className={styles.title}>
          <span className={styles.name}>{entry.name}</span>
          <small className={styles.meta}>{kindLabel(entry)} · {formatSize(entry.size)} · {formatTimestamp(entry.modifiedAt)}</small>
        </div>
        {entries.length > 1 && <span className={styles.position}>{index + 1} of {entries.length}</span>}
        <span className={chrome.divider} />
        <span ref={setToolsSlot} className={styles.tools} />
        <IconButton icon="info" label="Info" shortcut="I" aria-pressed={infoOpen} onClick={() => setInfoOpen(open => !open)} />
        {opensInTab && <IconLink icon="external" label="Open in new tab" className={styles.openInTab} href={contentUrl(sourceId, entry.path)} target="_blank" rel="noopener noreferrer" />}
        <IconLink icon="download" label="Download" href={downloadUrl(sourceId, entry.path)} download={entry.name} />
        <Button variant="primary" icon="pin" className={styles.pin} onClick={() => onPin(sourceId, entry)}>Pin to board</Button>
        <IconButton icon="close" label="Close" shortcut="Esc" onClick={requestClose} />
      </header>

      <div className={styles.stage}>
        <div
          ref={content}
          className={styles.content}
          data-kind={media ? "media" : kind === "audio" ? "audio" : "document"}
        >
          <div key={entry.path} className={styles.step} data-direction={direction}>
            <ViewerToolsSlot value={toolsSlot}>
              <Viewer sourceId={sourceId} entry={entry} siblings={entries} focused />
            </ViewerToolsSlot>
          </div>
        </div>
      </div>

      {infoOpen && <QuickLookInfo sourceId={sourceId} entry={entry} />}

      {hasPrevious && (
        <IconButton icon="chevronLeft" label="Previous file" shortcut="←" size="large" className={styles.arrow} data-side="previous" onClick={() => onIndexChange(index - 1)} />
      )}
      {hasNext && (
        <IconButton icon="chevronRight" label="Next file" shortcut="→" size="large" className={styles.arrow} data-side="next" onClick={() => onIndexChange(index + 1)} />
      )}

      {entries.length > 1 && (
        <nav className={styles.strip} aria-label="Files in this folder">
          {strip.map((item, offset) => {
            const itemIndex = stripStart + offset;
            return (
              <StripItem
                key={item.path}
                sourceId={sourceId}
                entry={item}
                current={itemIndex === index}
                onSelect={() => onIndexChange(itemIndex)}
              />
            );
          })}
        </nav>
      )}
    </div>
  );
}

function StripItem({ sourceId, entry, current, onSelect }: { sourceId: string; entry: Entry; current: boolean; onSelect: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [current]);
  return (
    <button
      ref={ref}
      type="button"
      className={styles.stripItem}
      aria-current={current || undefined}
      aria-label={entry.name}
      title={entry.name}
      tabIndex={-1}
      onClick={onSelect}
    >
      <FilePreview sourceId={sourceId} entry={entry} variant="overview" />
    </button>
  );
}

/** Which way the last step went, so the next file slides in from that side. */
function useStepDirection(index: number): "next" | "previous" | undefined {
  const previous = useRef(index);
  const direction = index > previous.current ? "next" : index < previous.current ? "previous" : undefined;
  useEffect(() => {
    previous.current = index;
  }, [index]);
  return direction;
}

/** The thumbnail or icon this file was opened from, if it's on screen. */
function findOrigin(entry: Entry): DOMRect | null {
  const selector = `[data-entry-path="${CSS.escape(entry.path)}"] [data-thumb]`;
  const scope = document.activeElement?.closest("[data-scroll-area]") ?? document;
  const element = scope.querySelector(selector) ?? document.querySelector(selector);
  const rect = element?.getBoundingClientRect();
  if (!rect || rect.width === 0 || rect.bottom < 0 || rect.top > window.innerHeight) return null;
  return rect;
}

/** Keyframes from the origin to the content's resting place, scaled uniformly about the centres. */
function flipFrom(origin: DOMRect, target: DOMRect): Keyframe[] {
  const scale = Math.max(0.04, Math.min(origin.width / target.width, origin.height / target.height));
  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
  return [
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2 },
    { opacity: 1, offset: 0.25 },
    { transform: "none", opacity: 1 },
  ];
}

function popIn(): Keyframe[] {
  return [{ transform: "scale(0.94)", opacity: 0 }, { transform: "none", opacity: 1 }];
}
