import { openNew } from "../../../contracts/detail.ts";
import { createTask } from "../../../contracts/task.ts";
import { words } from "../window/words.ts";
import { copyLink, copyText, makeTask } from "./link.ts";
import type { PartOf } from "./part.ts";

export const copyPart: PartOf = at => ({
  acts(one) {
    const share = !one.$.private && at.canShare();
    return [
      { id: "copy", icon: "copy", label: words.copy, onPress: () => at.attempt(() => copyText(at, one.comment, one.said.text)) },
      ...share ? [{ id: "copy-link", icon: "link", label: words.copyLink, onPress: () => at.attempt(() => copyLink(at, one)) }] : [],
      ...share && at.stay.may(openNew).yes && at.stay.may(createTask).yes
        ? [{ id: "make-task", icon: "list-checks", label: words.makeTask, onPress: () => at.attempt(() => makeTask(at, one)) }]
        : [],
    ];
  },
});
