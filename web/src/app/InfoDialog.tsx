import type { ReactNode } from "react";
import type { Source } from "../api/sources";
import { kindLabel } from "../files/fileTypes";
import { FileIcon } from "../files/FileIcon";
import { formatCount, formatNumber, formatSize, formatTimestamp } from "../files/format";
import { describeLocation, describeParent, folderName, parentPath, ROOT_PATH } from "../files/paths";
import type { Entry } from "../files/types";
import { useListing } from "../files/useListing";
import { copyText } from "../lib/clipboard";
import { useRestoreFocus } from "../lib/useRestoreFocus";
import { FilePreview } from "../thumbnails/FilePreview";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Fact, Facts } from "../ui/Facts";
import { Kbd } from "../ui/Kbd";
import { Loading } from "../ui/Loading";
import { ImageFacts } from "../viewers/ImageFacts";
import { viewerKind } from "../viewers/viewerKind";
import styles from "./InfoDialog.module.css";

export interface InfoRequest {
  sourceId: string;
  /** Items in one folder, or the source root on its own. */
  paths: readonly string[];
}

interface InfoDialogProps {
  request: InfoRequest;
  source: Source | undefined;
  sourceName: string;
  onNotify: (message: string) => void;
  onClose: () => void;
}

/** Get Info: what the server knows about the selected items, like Finder's info window. */
export function InfoDialog({ request, source, sourceName, onNotify, onClose }: InfoDialogProps) {
  useRestoreFocus();
  const { sourceId, paths } = request;
  const atRoot = paths.length === 1 && paths[0] === ROOT_PATH;
  // Entries come from the folder that holds them, which frames have usually loaded already.
  const { listing } = useListing(sourceId, atRoot ? ROOT_PATH : parentPath(paths[0] ?? ROOT_PATH));
  const entries = atRoot ? [] : listing.entries.filter(entry => paths.includes(entry.path));
  const title = atRoot ? sourceName : paths.length === 1 ? folderName(paths[0]!, sourceName) : formatCount(paths.length, "item", "items");

  function copyPath() {
    void copyText(paths.map(path => describeLocation(sourceName, path)).join("\n"))
      .then(ok => onNotify(ok ? (paths.length === 1 ? "Path copied" : "Paths copied") : "Couldn't copy to the clipboard"));
  }

  let body: ReactNode;
  if (atRoot) body = <SourceInfo source={source} sourceId={sourceId} />;
  else if (listing.status === "loading" && entries.length === 0) body = <Loading />;
  else if (entries.length === 0) body = <p className={styles.empty}>{paths.length === 1 ? "This item is no longer here." : "These items are no longer here."}</p>;
  else if (entries.length === 1) body = <SingleInfo sourceId={sourceId} sourceName={sourceName} entry={entries[0]!} />;
  else body = <SelectionInfo sourceName={sourceName} entries={entries} />;

  return (
    <Dialog label={`Info: ${title}`} onClose={onClose} className={styles.dialog}>
      <header className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        <Kbd>esc</Kbd>
      </header>
      <div className={styles.body} data-scroll-area="">{body}</div>
      <footer className={styles.footer}>
        <Button variant="ghost" icon="copy" onClick={copyPath}>{paths.length === 1 ? "Copy path" : "Copy paths"}</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </footer>
    </Dialog>
  );
}

function SingleInfo({ sourceId, sourceName, entry }: { sourceId: string; sourceName: string; entry: Entry }) {
  const folder = entry.kind === "directory";
  return (
    <>
      <div className={styles.preview}>
        <FilePreview sourceId={sourceId} entry={entry} variant="tile" />
      </div>
      <Facts>
        <Fact label="Kind">{kindLabel(entry)}</Fact>
        {folder ? <FolderContents sourceId={sourceId} path={entry.path} /> : <Fact label="Size">{exactSize(entry.size)}</Fact>}
        <Fact label="Where">{describeParent(sourceName, entry.path)}</Fact>
        <Fact label="Modified">{formatTimestamp(entry.modifiedAt)}</Fact>
        {viewerKind(entry) === "image" && <ImageFacts sourceId={sourceId} entry={entry} />}
      </Facts>
    </>
  );
}

/** How many items a folder holds, from its listing (loaded on demand, and shared with frames). */
function FolderContents({ sourceId, path }: { sourceId: string; path: string }) {
  const { listing } = useListing(sourceId, path);
  const text = listing.status === "error" ? "Couldn't be read"
    : listing.status === "loading" ? "Counting…"
    : `${formatCount(listing.entries.length, "item", "items")}${listing.complete ? "" : " so far"}`;
  return <Fact label="Contains">{text}</Fact>;
}

function SelectionInfo({ sourceName, entries }: { sourceName: string; entries: readonly Entry[] }) {
  const folders = entries.filter(entry => entry.kind === "directory").length;
  const files = entries.filter(entry => entry.kind !== "directory");
  const kinds = [folders > 0 && formatCount(folders, "folder", "folders"), files.length > 0 && formatCount(files.length, "file", "files")].filter(Boolean).join(", ");
  const newest = Math.max(...entries.map(entry => Date.parse(entry.modifiedAt)).filter(Number.isFinite));
  return (
    <>
      <div className={styles.icons} aria-hidden="true">
        {entries.slice(0, 3).map(entry => <FileIcon key={entry.path} entry={entry} size={40} />)}
      </div>
      <Facts>
        <Fact label="Items">{kinds}</Fact>
        {files.length > 0 && <Fact label={folders > 0 ? "Files" : "Size"}>{exactSize(files.reduce((sum, entry) => sum + entry.size, 0))}</Fact>}
        <Fact label="Where">{describeParent(sourceName, entries[0]!.path)}</Fact>
        {Number.isFinite(newest) && <Fact label="Latest change">{formatTimestamp(new Date(newest).toISOString())}</Fact>}
      </Facts>
    </>
  );
}

function SourceInfo({ source, sourceId }: { source: Source | undefined; sourceId: string }) {
  return (
    <Facts>
      <Fact label="Kind">Source</Fact>
      <Fact label="Status">{!source ? "Not configured" : source.status === "ok" ? "Online" : source.status === "disabled" ? "Turned off" : "Offline"}</Fact>
      <Fact label="Access">{source?.readOnly === false ? "Read and write" : "Read-only"}</Fact>
      {source?.totalBytes != null && source.freeBytes != null && (
        <Fact label="Capacity">{formatSize(source.freeBytes)} free of {formatSize(source.totalBytes)}</Fact>
      )}
      <Fact label="ID">{sourceId}</Fact>
    </Facts>
  );
}

/** "3.8 KB (3,812 bytes)", as Finder reports it. */
function exactSize(bytes: number): string {
  return bytes < 1000 ? formatSize(bytes) : `${formatSize(bytes)} (${formatNumber(bytes)} bytes)`;
}
