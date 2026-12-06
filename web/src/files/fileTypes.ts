import type { Entry } from "./types";

export type FileCategory =
  | "folder" | "link" | "special"
  | "image" | "video" | "audio" | "archive" | "code" | "document" | "spreadsheet" | "text"
  | "file";

type ExtensionCategory = Exclude<FileCategory, "folder" | "link" | "special" | "file">;

const EXTENSIONS: Record<ExtensionCategory, string[]> = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "svg", "bmp", "tif", "tiff", "dng", "cr2", "cr3", "nef", "arw", "raw"],
  video: ["mp4", "m4v", "mov", "mkv", "avi", "webm", "wmv", "mpg", "mpeg"],
  audio: ["mp3", "flac", "wav", "aac", "m4a", "ogg", "opus", "aif", "aiff", "alac"],
  archive: ["zip", "tar", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar", "dmg", "iso"],
  code: ["js", "mjs", "ts", "tsx", "jsx", "go", "py", "rs", "rb", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "sh", "zsh", "html", "css", "json", "yaml", "yml", "toml", "xml", "sql"],
  document: ["pdf", "doc", "docx", "odt", "rtf", "pages", "epub", "ppt", "pptx", "key", "odp"],
  spreadsheet: ["xls", "xlsx", "ods", "csv", "tsv", "numbers"],
  text: ["txt", "md", "markdown", "log", "ini", "conf", "cfg"],
};

const CATEGORY_BY_EXTENSION = new Map<string, ExtensionCategory>(
  Object.entries(EXTENSIONS).flatMap(([category, extensions]) =>
    extensions.map(extension => [extension, category as ExtensionCategory] as const)),
);

const LABELS: Record<FileCategory, string> = {
  folder: "Folder",
  link: "Symbolic link",
  special: "Special file",
  image: "Image",
  video: "Video",
  audio: "Audio",
  archive: "Archive",
  code: "Source code",
  document: "Document",
  spreadsheet: "Spreadsheet",
  text: "Text",
  file: "File",
};

/** Lower-case extension without the dot. Dotfiles like ".env" have none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

export function fileCategory(entry: Pick<Entry, "name" | "kind">): FileCategory {
  switch (entry.kind) {
    case "directory": return "folder";
    case "symlink": return "link";
    case "other": return "special";
    case "file": return CATEGORY_BY_EXTENSION.get(extensionOf(entry.name)) ?? "file";
  }
}

export function kindLabel(entry: Pick<Entry, "name" | "kind">): string {
  const category = fileCategory(entry);
  if (category === "file") {
    const extension = extensionOf(entry.name);
    return extension ? `${extension.toUpperCase()} file` : LABELS.file;
  }
  return LABELS[category];
}
