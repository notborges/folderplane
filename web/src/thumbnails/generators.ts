import { contentUrl, readText } from "../api/content";
import { listEntries } from "../api/entries";
import type { Entry } from "../files/types";
import { loadPdfjs } from "../viewers/pdfjs";
import { PreviewCache } from "./cache";
import { createLimit } from "./limit";

// Previews the server doesn't make are generated here from the file itself
// and kept for the session, keyed by path and modification time so a changed
// file gets a fresh one.

const limit = createLimit(2);
const key = (sourceId: string, entry: Entry) => `${sourceId}\n${entry.path}\n${entry.modifiedAt}`;

/** PDFs above this size aren't worth downloading for a thumbnail. */
const PDF_LIMIT = 64 * 1024 * 1024;
const PDF_WIDTH = 320;

const pdfCovers = new PreviewCache<Promise<string>>(120, cover => void cover.then(URL.revokeObjectURL, () => {}));

/** The first page of a PDF as an image URL. */
export function pdfCover(sourceId: string, entry: Entry): Promise<string> {
  if (entry.size > PDF_LIMIT) return Promise.reject(new Error("too large"));
  const cacheKey = key(sourceId, entry);
  const cached = pdfCovers.get(cacheKey);
  if (cached) return cached;
  const cover = limit(async () => {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ url: contentUrl(sourceId, entry.path), enableXfa: false, disableAutoFetch: true });
    try {
      const document = await task.promise;
      const page = await document.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PDF_WIDTH / base.width });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob) throw new Error("couldn't encode the page");
      return URL.createObjectURL(blob);
    } finally {
      void task.destroy();
    }
  });
  cover.catch(() => {});
  pdfCovers.set(cacheKey, cover);
  return cover;
}

const SNIPPET_BYTES = 1536;
const SNIPPET_LINES = 18;
const snippets = new PreviewCache<Promise<string>>(300);

/** The first lines of a text file, for a page-shaped preview. */
export function textSnippet(sourceId: string, entry: Entry): Promise<string> {
  const cacheKey = key(sourceId, entry);
  const cached = snippets.get(cacheKey);
  if (cached) return cached;
  const snippet = limit(async () => {
    const preview = await readText(sourceId, entry.path, new AbortController().signal, 0, SNIPPET_BYTES);
    return preview.text.split("\n", SNIPPET_LINES).join("\n");
  });
  snippet.catch(() => {});
  snippets.set(cacheKey, snippet);
  return snippet;
}

const FOLDER_SAMPLE = 120;
const folderSamples = new PreviewCache<Promise<readonly Entry[]>>(200);

/**
 * The first entries of a folder, for its cover. Only one small page: a cover
 * must not page through a folder of a hundred thousand files.
 */
export function folderSample(sourceId: string, entry: Entry): Promise<readonly Entry[]> {
  const cacheKey = key(sourceId, entry);
  const cached = folderSamples.get(cacheKey);
  if (cached) return cached;
  const sample = limit(async () => (await listEntries(sourceId, entry.path, null, new AbortController().signal, FOLDER_SAMPLE)).entries);
  sample.catch(() => {});
  folderSamples.set(cacheKey, sample);
  return sample;
}
