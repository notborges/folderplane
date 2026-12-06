import type { ReactNode } from "react";
import { decideJob, type Job, type JobAction, type JobDecision } from "../api/jobs";
import { errorMessage } from "../api/http";
import type { Source } from "../api/sources";
import type { Entry } from "../files/types";
import { baseName, folderName } from "../files/paths";
import { ConfirmDialog, ConflictDialog } from "./ConflictDialog";
import { upsertJob } from "./jobsStore";
import { MoveDialog } from "./MoveDialog";
import type { FileOperations } from "./types";

export type OperationPrompt =
  | { kind: "confirm"; title: string; message: string; action: string; resolve: (ok: boolean) => void }
  | { kind: "move"; sourceId: string; entries: readonly Entry[]; action: JobAction }
  | { kind: "job"; job: Job };

interface OperationDialogsProps {
  prompt: OperationPrompt | null;
  operations: FileOperations;
  sources: readonly Source[];
  sourceName: (id: string) => string;
  warn: (message: string) => void;
  onClose: () => void;
}

export function OperationDialogs({ prompt, operations, sources, sourceName, warn, onClose }: OperationDialogsProps) {
  let dialogs: ReactNode = null;
  if (prompt?.kind === "confirm") {
    dialogs = <ConfirmDialog title={prompt.title} message={prompt.message} action={prompt.action} onAnswer={prompt.resolve} />;
  } else if (prompt?.kind === "move") {
    dialogs = (
      <MoveDialog
        sourceId={prompt.sourceId}
        entries={prompt.entries}
        initialAction={prompt.action}
        sources={sources}
        sourceName={sourceName}
        readOnlyReason={operations.readOnlyReason}
        onCreateFolder={operations.createFolder}
        onChoose={(action, to) => {
          onClose();
          void operations.transfer(action, prompt.sourceId, prompt.entries, to);
        }}
        onClose={onClose}
      />
    );
  } else if (prompt?.kind === "job" && prompt.job.conflict) {
    const { job } = prompt;
    const conflict = job.conflict!;
    const item = job.items[conflict.item]!;
    const folder = folderName(item.to.path, sourceName(item.to.sourceId));
    const verb = job.action === "copy" ? "Copying" : "Moving";
    const count = job.items.length;
    const decide = (decision: JobDecision, all: boolean) => {
      onClose();
      decideJob(job.id, conflict.id, decision, all).then(upsertJob, error => warn(errorMessage(error, "Couldn't answer that.")));
    };
    dialogs = (
      <ConflictDialog
        sourceId={item.from.sourceId}
        existingSourceId={item.to.sourceId}
        moving={{ name: baseName(item.from.path), path: item.from.path, kind: conflict.incoming.kind, size: conflict.incoming.size, modifiedAt: conflict.incoming.modifiedAt }}
        movingLabel={verb}
        existing={conflict.existing}
        folder={folder}
        remaining={conflict.remaining}
        canReplace={conflict.canReplace}
        context={count > 1 ? `${verb} ${count} items to ${folder} · item ${conflict.item + 1} of ${count}` : undefined}
        onChoose={(choice, all) => decide(choice === "keepBoth" ? "keep_both" : choice === "cancel" ? "stop" : choice, all)}
        onDismiss={onClose}
      />
    );
  }
  return dialogs;
}
