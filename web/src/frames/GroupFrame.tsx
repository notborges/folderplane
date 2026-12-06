import { useState } from "react";
import { takeFresh } from "../board/fresh";
import { GROUP_NAME_MAX, type DetailLevel, type GroupObject } from "../board/model";
import { ObjectFrame } from "../board/ObjectFrame";
import { action } from "../menus/types";
import { Icon } from "../ui/Icon";

interface GroupFrameProps {
  object: GroupObject;
  detail: DetailLevel;
  selected: boolean;
  onChange: (id: string, patch: Partial<GroupObject>) => void;
}

/**
 * A labelled region behind other objects. Its empty area is board: drag it to
 * pan, Shift-drag to select. Move the group by its label and whatever sits
 * inside it comes along.
 */
export function GroupFrame({ object, detail, selected, onChange }: GroupFrameProps) {
  // A group created a moment ago starts with its name field open.
  const [renaming, setRenaming] = useState(() => takeFresh(object.id));
  const title = object.name || "Group";

  return (
    <ObjectFrame
      object={object}
      selected={selected}
      detail={detail}
      icon={<Icon name="group" size="md" />}
      title={title}
      menu={() => [action("rename", "Rename group", () => setRenaming(true), { icon: "rename" })]}
      removeLabel="Ungroup"
      editing={renaming ? {
        value: object.name,
        placeholder: "Group name",
        onCommit: name => {
          setRenaming(false);
          onChange(object.id, { name: name.trim().slice(0, GROUP_NAME_MAX) });
        },
        onCancel: () => setRenaming(false),
      } : undefined}
      bodyProps={{ "data-board-surface": "" }}
    />
  );
}
