import type { ReactElement, Ref } from "react";

// Authored 24×24 stroke icons. Each entry is the SVG content only; <Icon>
// supplies the viewBox, stroke and accessibility attributes.
const fileOutline = <path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm8 0v5h5" />;

const icons = {
  folder: (
    <path
      d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.4a1.5 1.5 0 0 1 1 .4L11.5 7h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z"
      fill="currentColor"
      fillOpacity={0.2}
    />
  ),
  file: fileOutline,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="9.5" r="1.6" />
      <path d="m4 17 4.5-4.5 3.5 3.5 2.5-2.5L20 18.5" />
    </>
  ),
  video: (
    <>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10.5 5-3v9l-5-3" />
    </>
  ),
  audio: (
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
    </>
  ),
  archive: (
    <>
      <rect x="3.5" y="4" width="17" height="4.5" rx="1" />
      <path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4" />
    </>
  ),
  code: (
    <>
      {fileOutline}
      <path d="m10 12.5-2 2 2 2m4-4 2 2-2 2" />
    </>
  ),
  document: (
    <>
      {fileOutline}
      <path d="M9 12.5h6M9 16h6M9 9h1.5" />
    </>
  ),
  spreadsheet: (
    <>
      {fileOutline}
      <path d="M8.5 11.5h7v6h-7v-6Zm3.5 0v6m-3.5-3h7" />
    </>
  ),
  text: (
    <>
      {fileOutline}
      <path d="M9 12.5h6M9 16h4" />
    </>
  ),
  link: (
    <>
      {fileOutline}
      <path d="M9.5 16.5 14 12m-3.5 0H14v3.5" />
    </>
  ),
  special: (
    <>
      {fileOutline}
      <circle cx="12" cy="14.5" r="2.5" />
    </>
  ),
  drive: (
    <>
      <path d="M3.5 13 6 6.5a1 1 0 0 1 1-.5h10a1 1 0 0 1 1 .5l2.5 6.5v5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-5Zm0 0h17" />
      <path d="M7 16h.01M10 16h.01" />
    </>
  ),
  alert: <path d="M10.3 4.6a2 2 0 0 1 3.4 0l7 12A2 2 0 0 1 19 19.5H5a2 2 0 0 1-1.7-2.9l7-12ZM12 9.5v4m0 3h.01" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m7 7 10 10M17 7 7 17" />,
  arrowLeft: <path d="M19 12H5m6-6-6 6 6 6" />,
  arrowRight: <path d="M5 12h14m-6-6 6 6-6 6" />,
  arrowUp: <path d="M12 19V5m-6 6 6-6 6 6" />,
  chevronRight: <path d="m9.5 6 6 6-6 6" />,
  chevronUp: <path d="m7 14.5 5-5 5 5" />,
  chevronDown: <path d="m7 9.5 5 5 5-5" />,
  refresh: <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9M19.5 4.5V9H15m4.5 3a7.5 7.5 0 0 1-12.8 5.3L4.5 15m0 4.5V15H9" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4" />
    </>
  ),
  list: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  trash: <path d="M4.5 6.5h15M9.5 6.5V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M6.5 6.5l.8 12.1a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12.1M10.5 10.5v6m3-6v6" />,
  newFolder: (
    <>
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.4a1.5 1.5 0 0 1 1 .4L11.5 7h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z" />
      <path d="M12 10.5v5m-2.5-2.5h5" />
    </>
  ),
  moveTo: (
    <>
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.4a1.5 1.5 0 0 1 1 .4L11.5 7h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z" />
      <path d="M8.5 13h7m-2.5-2.5L15.5 13 13 15.5" />
    </>
  ),
  copyTo: (
    <>
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.4a1.5 1.5 0 0 1 1 .4L11.5 7h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z" />
      <path d="M10.5 10.5H14a1 1 0 0 1 1 1V15M9 12.5h3.2a.8.8 0 0 1 .8.8v2.4a.8.8 0 0 1-.8.8H9a.8.8 0 0 1-.8-.8v-2.4a.8.8 0 0 1 .8-.8Z" />
    </>
  ),
  undo: <path d="M8.5 5.5 4.5 9.5l4 4M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3" />,
  rename: <path d="m4.5 19.5 1-4.2L15.6 5.2a1.7 1.7 0 0 1 2.4 0l.8.8a1.7 1.7 0 0 1 0 2.4L8.7 18.5l-4.2 1ZM13.6 7.2l3.2 3.2" />,
  group: <path d="M4.5 8V6a1.5 1.5 0 0 1 1.5-1.5h2M16 4.5h2A1.5 1.5 0 0 1 19.5 6v2M19.5 16v2a1.5 1.5 0 0 1-1.5 1.5h-2M8 19.5H6A1.5 1.5 0 0 1 4.5 18v-2M10.5 4.5h3M10.5 19.5h3M4.5 10.5v3M19.5 10.5v3" />,
  maximize: <path d="M9 4.5H5.5a1 1 0 0 0-1 1V9M15 4.5h3.5a1 1 0 0 1 1 1V9M9 19.5H5.5a1 1 0 0 1-1-1V15m10.5 4.5h3.5a1 1 0 0 0 1-1V15" />,
  restore: <path d="M4.5 9H8a1 1 0 0 0 1-1V4.5M19.5 9H16a1 1 0 0 1-1-1V4.5M4.5 15H8a1 1 0 0 1 1 1v3.5m10.5-4.5H16a1 1 0 0 0-1 1v3.5" />,
  openWindow: <path d="M14 4.5h5.5V10m0-5.5-8 8M18 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H10" />,
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  tidy: (
    <>
      <rect x="4" y="4" width="7" height="9" rx="1.5" />
      <rect x="13" y="4" width="7" height="5" rx="1.5" />
      <rect x="13" y="11" width="7" height="9" rx="1.5" />
      <rect x="4" y="15" width="7" height="5" rx="1.5" />
    </>
  ),
  reset: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9m0-4.5V9H9" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="3.75" />
      <path d="M12 3v1.5M12 19.5V21M5.6 5.6l1.1 1.1m10.6 10.6 1.1 1.1M3 12h1.5m15 0H21M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1" />
    </>
  ),
  moon: <path d="M19.5 14.6A7.5 7.5 0 0 1 9.4 4.5a7.5 7.5 0 1 0 10.1 10.1Z" />,
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="11.5" rx="1.5" />
      <path d="M9 20h6m-3-4v4" />
    </>
  ),
  check: <path d="m5.5 12.5 4 4 9-9" />,
  minus: <path d="M5 12h14" />,
  chevronLeft: <path d="m14.5 6-6 6 6 6" />,
  fit: <path d="M9 4.5H5.5a1 1 0 0 0-1 1V9M15 4.5h3.5a1 1 0 0 1 1 1V9M9 19.5H5.5a1 1 0 0 1-1-1V15m10.5 4.5h3.5a1 1 0 0 0 1-1V15M9 9h6v6H9z" />,
  map: <path d="M9 5 4 7v12l5-2 6 2 5-2V5l-5 2-6-2Zm0 0v12m6-10v12" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth={2.6} />,
  pin: <path d="M14.5 4.5 19.5 9.5l-2.5 1-3.5 3.5-.5 3.5-2.5-2.5L6 19.5l4.5-4.5L8 12.5l3.5-.5L15 8.5l-.5-4Z" />,
  download: <path d="M12 4.5v11m-4.5-4.5L12 15.5l4.5-4.5M5 19.5h14" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
    </>
  ),
  duplicate: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5M14 11.5v5m-2.5-2.5h5" />
    </>
  ),
  paste: (
    <>
      <path d="M9 5.5H7A1.5 1.5 0 0 0 5.5 7v11.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V7A1.5 1.5 0 0 0 17 5.5h-2" />
      <path d="M9 4.8A.8.8 0 0 1 9.8 4h4.4a.8.8 0 0 1 .8.8v1.4a.8.8 0 0 1-.8.8H9.8a.8.8 0 0 1-.8-.8V4.8ZM12 10.5v6m-2.5-2.5 2.5 2.5 2.5-2.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 11v5m0-8h.01" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
    </>
  ),
  external: <path d="M14 4.5h5.5V10m0-5.5-8 8M18 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H10" />,
  play: <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />,
  pause: <path d="M8 5.5v13m8-13v13" strokeWidth={2.4} />,
  skipNext: <path d="M6.5 6v12l8.5-6-8.5-6Zm11 0v12" />,
  skipPrevious: <path d="M17.5 6v12L9 12l8.5-6ZM6.5 6v12" />,
  volume: <path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3v-5Zm11.5-.5a4.5 4.5 0 0 1 0 6m2.5-8.5a8 8 0 0 1 0 11" />,
  mute: <path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3v-5Zm11.5.5 4 4m0-4-4 4" />,
  captions: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="M10.5 10.3a2 2 0 1 0 0 3.4m6-3.4a2 2 0 1 0 0 3.4" />
    </>
  ),
  pictureInPicture: (
    <>
      <path d="M20.5 11V7a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 7v10A1.5 1.5 0 0 0 5 18.5h5" />
      <rect x="13" y="13.5" width="7.5" height="5" rx="1" fill="currentColor" fillOpacity={0.25} />
    </>
  ),
  loop: <path d="M4.5 11V9.5A2.5 2.5 0 0 1 7 7h12.5L17 4.5M19.5 13v1.5A2.5 2.5 0 0 1 17 17H4.5L7 19.5" />,
  speed: <path d="M5.3 17.5a8 8 0 1 1 13.4 0M12 13l3.5-4" />,
  rewind: <path d="M11 6.5 5.5 12l5.5 5.5m7-11L12.5 12l5.5 5.5" />,
  fastForward: <path d="m13 6.5 5.5 5.5-5.5 5.5m-7-11 5.5 5.5L6 17.5" />,
  note: <path d="M5.5 4.5h13a1 1 0 0 1 1 1v9l-5 5h-9a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Zm9 15v-4a1 1 0 0 1 1-1h4M8.5 9h7m-7 3.5h4" />,
  board: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M7 8.5h4v3.5H7zm6 0h4v7h-4zM7 14.5h4" />
    </>
  ),
  hidden: <path d="M4 4.5 20 19.5M10 6c.6-.1 1.3-.2 2-.2 6 0 9.5 6.2 9.5 6.2s-1 1.8-2.9 3.5m-3.2 2.1A9 9 0 0 1 12 18.2C6 18.2 2.5 12 2.5 12s1.3-2.3 3.6-4.2m3.8 2.2a2.75 2.75 0 0 0 3.9 3.9" />,
  command: <path d="M9 9V6.5A2.5 2.5 0 1 0 6.5 9H9Zm0 0h6m-6 0v6m6-6V6.5A2.5 2.5 0 1 1 17.5 9H15Zm0 0v6m0 0h-6m6 0v2.5a2.5 2.5 0 1 0 2.5-2.5H15Zm-6 0v2.5A2.5 2.5 0 1 1 6.5 15H9Z" />,
  sidebar: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
    </>
  ),
  rotate: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9m0-4.5V9H15" />,
  zoomIn: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4M11 8v6m-3-3h6" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4M8 11h6" />
    </>
  ),
  logo: (
    <>
      <rect x="3" y="3" width="13" height="11" rx="2.5" />
      <rect x="8" y="10" width="13" height="11" rx="2.5" fill="currentColor" fillOpacity={0.25} />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5.5 19.5c.8-3.4 3.3-5.25 6.5-5.25s5.7 1.85 6.5 5.25" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.25" />
      <path d="M3.5 19c.6-3 2.8-4.75 5.5-4.75s4.9 1.75 5.5 4.75M15.5 5.6a3.25 3.25 0 0 1 0 5.8M17.5 14.6c1.6.6 2.7 2.1 3 4.4" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="16" r="3.5" />
      <path d="m10.5 13.5 9-9M16.5 7.5 19 10M14 10l2 2" />
    </>
  ),
  shield: <path d="M12 3.5 5 6.5v5c0 4.3 2.9 7.5 7 9 4.1-1.5 7-4.7 7-9v-5l-7-3Zm-3 8.5 2 2 4-4" />,
  pulse: <path d="M3.5 12h4l2.5-6 4 12 2.5-6h4" />,
  signOut: <path d="M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14M10 12h10m-3.5-3.5L20 12l-3.5 3.5" />,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof icons;

/** Named sizes, so icons line up across the app. */
const ICON_SIZES = { xs: 12, sm: 14, md: 16, lg: 18, xl: 20 } as const;
export type IconSize = keyof typeof ICON_SIZES;

const STROKES = { regular: 1.6, bold: 2 } as const;

interface IconProps {
  name: IconName;
  size?: IconSize;
  stroke?: keyof typeof STROKES;
  className?: string | undefined;
  ref?: Ref<SVGSVGElement> | undefined;
}

export function Icon({ name, size = "md", stroke = "regular", className, ref }: IconProps) {
  const pixels = ICON_SIZES[size];
  return (
    <svg
      ref={ref}
      className={className}
      width={pixels}
      height={pixels}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKES[stroke]}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {icons[name]}
    </svg>
  );
}
