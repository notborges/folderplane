import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SubtitleFile } from "../../api/subtitles";
import type { VideoInfo } from "../../api/video";
import { formatSize } from "../../files/format";
import type { Entry } from "../../files/types";
import { Icon, type IconName } from "../../ui/Icon";
import { subtitleLabel } from "./subtitles";
import { describeVideo } from "./videoFacts";
import styles from "./VideoPlayer.module.css";

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

interface PlayerMenuProps {
  entry: Entry;
  info: VideoInfo | null;
  speed: number;
  loop: boolean;
  subtitles: readonly SubtitleFile[];
  subtitle: SubtitleFile | null;
  /** Seconds of video left at the current speed, for "ends at". */
  remaining: number;
  muted: boolean;
  fullscreen: boolean;
  onSpeed: (speed: number) => void;
  onLoop: () => void;
  onSubtitle: (file: SubtitleFile | null) => void;
  onPictureInPicture: (() => void) | null;
  onMute: () => void;
  onFullscreen: () => void;
  onClose: () => void;
  /** Opened from the keyboard, so focus moves into the menu; a click leaves it on the player. */
  openedByKeyboard: boolean;
}

/**
 * The player's settings, over its bottom-right corner. It sits inside the
 * player, so it shows in full screen too. Controls a narrow player has no
 * room for in its bar (volume, full screen) appear here instead.
 */
export function PlayerMenu(props: PlayerMenuProps) {
  const { entry, info, speed, loop, subtitles, subtitle, remaining, onClose } = props;
  const panel = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<"main" | "subtitles">("main");
  const usingKeyboard = useRef(props.openedByKeyboard);

  useEffect(() => {
    if (usingKeyboard.current) panel.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [page]);

  // A press anywhere else closes the menu; one on the ⋯ button toggles it there.
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Element | null;
      if (panel.current?.contains(target) || target?.closest("[data-menu-button]")) return;
      onClose();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    usingKeyboard.current = true;
    if (event.key === "Escape") {
      if (page === "subtitles") setPage("main");
      else onClose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const items = [...(panel.current?.querySelectorAll<HTMLElement>("[data-item]:not(:disabled)") ?? [])];
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = items[(current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
      next?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      // Speed buttons step sideways; nothing here should step Quick Look's files.
      if (!(document.activeElement as HTMLElement | null)?.closest("[data-speeds]")) {
        event.stopPropagation();
        return;
      }
      const buttons = [...(panel.current?.querySelectorAll<HTMLElement>("[data-speeds] button") ?? [])];
      const current = buttons.indexOf(document.activeElement as HTMLElement);
      buttons[Math.min(buttons.length - 1, Math.max(0, current + (event.key === "ArrowRight" ? 1 : -1)))]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const facts = describeVideo(info);
  const endsAt = remaining > 0 && Number.isFinite(remaining)
    ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(Date.now() + remaining * 1000)
    : null;

  return (
    <div ref={panel} className={styles.menu} role="dialog" aria-label="Video settings" onKeyDown={handleKeyDown}
      onPointerDown={event => {
        usingKeyboard.current = false;
        event.stopPropagation();
      }}
    >
      {page === "main" ? (
        <>
          <div className={styles.narrowOnly}>
            <MenuButton icon={props.muted ? "volume" : "mute"} label={props.muted ? "Unmute" : "Mute"} shortcut="M" onClick={props.onMute} />
            <MenuButton icon={props.fullscreen ? "restore" : "maximize"} label={props.fullscreen ? "Exit full screen" : "Full screen"} shortcut="F" onClick={props.onFullscreen} />
            <div className={styles.menuDivider} />
          </div>
          <div className={styles.menuRow} aria-hidden="true">
            <Icon name="speed" size="md" />
            <span className={styles.menuLabel}>Speed</span>
            <span className={styles.menuValue}>{speed}×</span>
          </div>
          <div className={styles.speeds} role="radiogroup" aria-label="Speed" data-speeds="">
            {SPEEDS.map(value => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={value === speed}
                data-item={value === speed ? "" : undefined}
                onClick={() => props.onSpeed(value)}
              >
                {value}
              </button>
            ))}
          </div>
          <MenuButton
            icon="captions"
            label="Subtitles"
            value={subtitles.length === 0 ? "None found" : subtitle ? subtitleLabel(subtitle) : "Off"}
            disabled={subtitles.length === 0}
            onClick={() => setPage("subtitles")}
            more
          />
          <MenuButton icon="loop" label="Loop" value={loop ? "On" : "Off"} checked={loop} onClick={props.onLoop} />
          {props.onPictureInPicture && <MenuButton icon="pictureInPicture" label="Picture in picture" onClick={props.onPictureInPicture} />}
          {(facts || endsAt) && (
            <>
              <div className={styles.menuDivider} />
              <p className={styles.facts}>
                {facts && <span>{facts}</span>}
                <span>{formatSize(entry.size)}{endsAt && ` · ends at ${endsAt}`}</span>
              </p>
            </>
          )}
        </>
      ) : (
        <>
          <MenuButton icon="chevronLeft" label="Subtitles" onClick={() => setPage("main")} />
          <div className={styles.menuDivider} />
          <MenuButton label="Off" checked={subtitle === null} onClick={() => props.onSubtitle(null)} />
          {subtitles.map(file => (
            <MenuButton key={file.path} label={subtitleLabel(file)} title={file.name} checked={subtitle?.path === file.path} onClick={() => props.onSubtitle(file)} />
          ))}
        </>
      )}
    </div>
  );
}

interface MenuButtonProps {
  icon?: IconName;
  label: string;
  value?: string;
  title?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  more?: boolean;
  onClick: () => void;
}

function MenuButton({ icon, label, value, title, shortcut, checked, disabled, more, onClick }: MenuButtonProps): ReactNode {
  return (
    <button
      type="button"
      className={styles.menuRow}
      data-item=""
      title={title}
      disabled={disabled}
      aria-pressed={checked}
      aria-haspopup={more || undefined}
      onClick={onClick}
    >
      {icon ? <Icon name={icon} size="md" /> : <span className={styles.check}>{checked && <Icon name="check" size="md" />}</span>}
      <span className={styles.menuLabel}>{label}</span>
      {value && <span className={styles.menuValue}>{value}</span>}
      {shortcut && <kbd className={styles.menuValue}>{shortcut}</kbd>}
      {more && <Icon name="chevronRight" size="sm" className={styles.menuMore} />}
    </button>
  );
}
