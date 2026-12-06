import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, RequestError } from "../api/http";
import { formatSize } from "../files/format";
import type { Entry } from "../files/types";
import { Button } from "../ui/Button";
import { Loading } from "../ui/Loading";
import { SegmentedControl } from "../ui/SegmentedControl";
import { HIGHLIGHT_LIMIT, highlight, languageFor } from "./highlight";
import { renderMarkdown } from "./markdown";
import { ViewerMessage } from "./ViewerMessage";
import { ViewerTools } from "./ViewerTools";
import { useTextParts } from "./useTextParts";
import markdownStyles from "./markdown.module.css";
import styles from "./TextViewer.module.css";

interface TextViewerProps {
  sourceId: string;
  entry: Entry;
  markdown?: boolean;
}

export function TextViewer({ sourceId, entry, markdown = false }: TextViewerProps) {
  const { parts: text, loadMore } = useTextParts(sourceId, entry);
  const [mode, setMode] = useState<"rendered" | "source">("rendered");
  const [wrap, setWrap] = useState(false);

  if (text.status === "loading") return <Loading />;
  if (text.status === "failed") {
    const notText = text.error instanceof RequestError && text.error.code === "not_text";
    const reason = notText ? "This file isn't text, and the browser can't preview it." : errorMessage(text.error, "Couldn't read this file.");
    return <ViewerMessage sourceId={sourceId} entry={entry} reason={reason} />;
  }

  const preview = text;
  const showRendered = markdown && mode === "rendered";
  return (
    <div className={styles.text}>
      <ViewerTools>
        {markdown && (
          <SegmentedControl
            label="Markdown view"
            value={mode}
            options={[{ value: "rendered", label: "Formatted", icon: "document" }, { value: "source", label: "Source", icon: "code" }]}
            onChange={setMode}
          />
        )}
        {!showRendered && (
          <Button variant="ghost" size="small" aria-pressed={wrap} onClick={() => setWrap(value => !value)}>
            Wrap
          </Button>
        )}
      </ViewerTools>
      <div className={styles.scroll} data-scroll-area="">
        {showRendered ? <MarkdownBody text={preview.text} /> : <SourceText text={preview.text} wrap={wrap} language={markdown ? null : languageFor(entry.name)} />}
        {preview.nextOffset !== null && (
          <MoreText
            loaded={preview.nextOffset}
            size={preview.size}
            stopped={preview.stopped}
            loading={preview.loadingMore}
            failed={preview.moreFailed}
            onLoadMore={loadMore}
          />
        )}
      </div>
    </div>
  );
}

interface MoreTextProps {
  loaded: number;
  size: number;
  stopped: "limit" | "notText" | null;
  loading: boolean;
  failed: boolean;
  onLoadMore: () => void;
}

/** The end of what's loaded: it asks for the next part as it scrolls into view. */
function MoreText({ loaded, size, stopped, loading, failed, onLoadMore }: MoreTextProps) {
  const element = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const target = element.current;
    if (!target || stopped || failed) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && onLoadMore(), {
      root: target.closest("[data-scroll-area]"),
      rootMargin: "0px 0px 1200px 0px",
    });
    observer.observe(target);
    return () => observer.disconnect();
    // A new observer after each part reports at once if the end is still in view.
  }, [loaded, stopped, failed, onLoadMore]);

  const progress = `${formatSize(loaded)} of ${formatSize(size)}`;
  return (
    <p ref={element} className={styles.more} role="status">
      {stopped === "limit" ? `Showing the first ${progress}. Download the file to see all of it.`
        : stopped === "notText" ? `The rest of this file isn't text. Showing the first ${progress}.`
        : failed ? <>Couldn't load the rest. <Button variant="ghost" size="small" onClick={onLoadMore}>Try again</Button></>
        : loading ? `Loading more… ${progress}`
        : progress}
    </p>
  );
}

function MarkdownBody({ text }: { text: string }) {
  const content = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div className={markdownStyles.page}>
      <article className={markdownStyles.markdown}>{content}</article>
    </div>
  );
}

/** Line numbers live in their own column so copying the text never includes them. */
function SourceText({ text, wrap, language }: { text: string; wrap: boolean; language: string | null }) {
  const numbers = useMemo(() => {
    const count = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    return Array.from({ length: Math.max(1, count) }, (_, index) => index + 1).join("\n");
  }, [text]);
  const tokens = useMemo(
    () => (language && text.length <= HIGHLIGHT_LIMIT ? highlight(text, language) : null),
    [text, language],
  );
  return (
    <div className={styles.source} data-wrap={wrap || undefined}>
      {!wrap && <pre className={styles.gutter} aria-hidden="true">{numbers}</pre>}
      <pre className={styles.code}>
        {tokens ? tokens.map((token, index) => (token.kind === "plain" ? token.text : <span key={index} className={styles[token.kind]}>{token.text}</span>)) : text}
      </pre>
    </div>
  );
}
