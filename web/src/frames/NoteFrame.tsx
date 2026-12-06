import { useEffect, useRef } from "react";
import { takeFresh } from "../board/fresh";
import type { DetailLevel, NoteObject } from "../board/model";
import { ObjectFrame } from "../board/ObjectFrame";
import { useZoomScale } from "../board/zoomScale";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import styles from "./NoteFrame.module.css";

interface NoteFrameProps {
  object: NoteObject;
  detail: DetailLevel;
  selected: boolean;
  onChange: (id: string, patch: Partial<NoteObject>) => void;
  onClose: (id: string) => void;
}

/** A plain-text note. Notes live in the board document, never on disk. */
export function NoteFrame({ object, detail, selected, onChange, onClose }: NoteFrameProps) {
  const firstLine = object.text.split("\n", 1)[0]?.trim();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const zoomScale = useZoomScale();
  useEffect(() => {
    // A note created a moment ago takes the keyboard so you can start typing.
    if (takeFresh(object.id)) textRef.current?.focus({ preventScroll: true });
  }, [object.id]);
  return (
    <ObjectFrame
      object={object}
      selected={selected}
      detail={detail}
      icon={<Icon name="note" size="md" />}
      title={firstLine || "Note"}
      actions={<IconButton icon="close" label="Delete note" size="small" onClick={() => onClose(object.id)} />}
      menu={() => []}
      removeLabel="Delete note"
    >
      {detail === "full" ? (
        <textarea
          className={styles.text}
          value={object.text}
          placeholder="Write a note…"
          aria-label="Note"
          spellCheck
          ref={textRef}
          data-scroll-area=""
          onChange={event => onChange(object.id, { text: event.target.value })}
          onKeyDown={event => event.stopPropagation()}
        />
      ) : (
        <div ref={zoomScale} className={styles.preview}>{object.text}</div>
      )}
    </ObjectFrame>
  );
}
