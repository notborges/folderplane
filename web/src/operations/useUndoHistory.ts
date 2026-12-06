import { useCallback, useRef } from "react";
import { errorMessage } from "../api/http";
import type { NoticeAction, NoticeOptions } from "../workspace/WorkspaceContext";

export interface UndoStep {
  label: string;
  run: () => Promise<void>;
  /** Clears the step's notice, so its Undo isn't offered twice. */
  dismiss?: () => void;
}

const UNDO_LIMIT = 50;

type Notify = (message: string, options?: NoticeOptions) => () => void;

/** Keeps Undo from the keyboard, notices and transfers on the same history. */
export function useUndoHistory(notify: Notify, warn: (message: string) => void) {
  const history = useRef<UndoStep[]>([]);
  const busy = useRef(false);

  /** Undoes one step: ⌘Z takes the latest, a notice's Undo takes its own, wherever it sits. */
  const undoStep = useCallback((step: UndoStep) => {
    if (busy.current) return;
    busy.current = true;
    history.current = history.current.filter(other => other !== step);
    step.dismiss?.();
    step.run().catch(error => warn(errorMessage(error, `Couldn't undo ${step.label}.`))).finally(() => {
      busy.current = false;
    });
  }, [warn]);

  const undo = useCallback(() => {
    const step = history.current.at(-1);
    if (step) undoStep(step);
    else notify("Nothing to undo");
  }, [notify, undoStep]);

  /** Adds a step to the history and, given a message, reports it with its own Undo (after any other actions). */
  const record = useCallback((step: UndoStep, message?: string, actions: readonly NoticeAction[] = []) => {
    history.current = [...history.current, step].slice(-UNDO_LIMIT);
    if (message) step.dismiss = notify(message, { actions: [...actions, { label: "Undo", run: () => undoStep(step) }] });
  }, [notify, undoStep]);

  const hasStep = useCallback((step: UndoStep) => history.current.includes(step), []);
  return { record, undo, undoStep, hasStep };
}
