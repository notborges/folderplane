import type { DetailLevel, FolderObject } from "../board/model";
import { ObjectFrame } from "../board/ObjectFrame";
import { folderName, ROOT_PATH } from "../files/paths";
import { IconButton } from "../ui/Button";
import { FileIcon } from "../files/FileIcon";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { folderMenu } from "./folderMenus";
import { FolderOverview } from "./FolderOverview";
import { FolderView } from "./FolderView";
import { useFolderController } from "./useFolderController";

interface FolderFrameProps {
  object: FolderObject;
  detail: DetailLevel;
  selected: boolean;
  onChange: (id: string, patch: Partial<FolderObject>) => void;
  onClose: (id: string) => void;
}

export function FolderFrame({ object, detail, selected, onChange, onClose }: FolderFrameProps) {
  const workspace = useWorkspace();
  const change = (patch: Partial<FolderObject>) => onChange(object.id, patch);
  const controller = useFolderController(object, change);
  const sourceName = workspace.sourceName(object.sourceId);
  const title = folderName(object.path, sourceName);

  return (
    <ObjectFrame
      object={object}
      selected={selected}
      detail={detail}
      icon={<FileIcon entry={{ name: title, kind: "directory" }} size={15} />}
      title={title}
      subtitle={object.path === ROOT_PATH ? undefined : sourceName}
      actions={<IconButton icon="close" label="Close frame" size="small" onClick={() => onClose(object.id)} />}
      menu={() => folderMenu(controller, workspace, change)}
      removeLabel="Close frame"
      bodyProps={{ "data-drop-zone": "folder", "data-source-id": object.sourceId, "data-path": object.path }}
    >
      {detail === "full"
        ? <FolderView controller={controller} onChange={change} onClose={() => onClose(object.id)} />
        : <FolderOverview controller={controller} detail={detail} title={title} />}
    </ObjectFrame>
  );
}
