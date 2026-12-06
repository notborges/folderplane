import { extensionOf, fileCategory, type FileCategory } from "./fileTypes";
import type { Entry } from "./types";
import styles from "./FileIcon.module.css";

interface FileIconProps {
  entry: Pick<Entry, "name" | "kind">;
  size?: number;
}

/** Below this size the band is just a colour; above it, it spells the extension. */
const LABEL_SIZE = 36;

/**
 * File-type glyphs drawn as objects rather than outlines: a two-tone folder,
 * and a sheet of paper with a band in the type's colour. Colour identifies
 * the kind at a glance; the extension label settles it at larger sizes.
 */
export function FileIcon({ entry, size = 16 }: FileIconProps) {
  const category = fileCategory(entry);
  if (category === "folder") return <FolderGlyph size={size} />;
  const label = size >= LABEL_SIZE ? bandLabel(entry, category) : "";
  return (
    <svg className={styles.icon} data-category={category} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path className={styles.paper} d="M6.3 2.5h7.5l5 5v12.2a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8V4.3a1.8 1.8 0 0 1 1.8-1.8Z" />
      <path className={styles.fold} d="M13.8 2.5v3.2a1.8 1.8 0 0 0 1.8 1.8h3.2Z" />
      <path className={styles.band} d="M4.5 14.2h14.3v5.5a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8Z" />
      {label && (
        <text className={styles.label} x="11.65" y="19.35" textAnchor="middle" fontSize={label.length > 3 ? 3.4 : 3.9}>
          {label}
        </text>
      )}
    </svg>
  );
}

export function FolderGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg className={styles.folder} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path className={styles.folderBack} d="M2.5 6.6a2.1 2.1 0 0 1 2.1-2.1h4.1c.6 0 1.1.2 1.5.6l1.3 1.3h7.9a2.1 2.1 0 0 1 2.1 2.1v9.4a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1Z" />
      <path className={styles.folderFront} d="M2.5 9.6a2.1 2.1 0 0 1 2.1-2.1h14.8a2.1 2.1 0 0 1 2.1 2.1v7.8a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1Z" />
      <path className={styles.folderShine} d="M2.5 9.6a2.1 2.1 0 0 1 2.1-2.1h14.8a2.1 2.1 0 0 1 2.1 2.1v.6H2.5Z" />
    </svg>
  );
}

function bandLabel(entry: Pick<Entry, "name" | "kind">, category: FileCategory): string {
  if (category === "link") return "LINK";
  const extension = extensionOf(entry.name);
  return extension.length > 0 && extension.length <= 4 ? extension.toUpperCase() : "";
}
