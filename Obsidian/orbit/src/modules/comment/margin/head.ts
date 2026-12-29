import { commentModule, openList } from "../../../contracts/comment.ts";
import { ActionRow, Button, fill, h, menu, sentence, Toolbar, type Child, type Line, type Words } from "../../../ui/index.ts";
import { both } from "../thread/ground.ts";
import { words as shared } from "../window/words.ts";

const { labels } = commentModule;
const words = {
  head: both(commentModule.name),
  openCount: ["{n} 段未解决", "{n} open"],
  noneOpen: ["无未解决", "0 open"],
  unresolved: ["未解决", "Unresolved"],
  all: ["全部", "All"],
  besideLostOne: ["未找到原文 1 段", "1 passage not found"],
  besideLostMany: ["未找到原文 {n} 段", "{n} passages not found"],
  write: shared.placeholder,
  everywhere: both(openList.name),
  more: ["更多", "More"],
  showResolved: ["也显示已解决的", "Show resolved threads too"],
  collapse: both(labels.collapse),
} as const satisfies Record<string, Words>;

export interface MarginHeadOptions {
  readonly openCount: number;
  readonly lostCount: number;
  readonly resolvedToo: boolean;
  readonly extraLines: () => readonly Line[];
  onToggleResolved(): unknown;
  onJumpLost(): unknown;
  onWrite(): unknown;
  onEverywhere(): unknown;
  onCollapse(): unknown;
}

export function marginHead(options: MarginHeadOptions): Child {
  const { openCount, lostCount, resolvedToo, extraLines, onToggleResolved, onJumpLost, onWrite, onEverywhere, onCollapse } = options;
  return h(ActionRow, {
    label: words.head,
    end: h(Toolbar, {
      label: words.head,
      actions: [
        { id: "write", icon: "message-square-plus", label: words.write, onPress: onWrite },
        { id: "everywhere", icon: "panel-right", label: words.everywhere, onPress: onEverywhere },
        {
          id: "more",
          icon: "ellipsis",
          label: words.more,
          onPress: menu(() => [
            { id: "resolved", label: words.showResolved, checked: resolvedToo, onPress: onToggleResolved },
            { id: "collapse", label: words.collapse, icon: "panel-right-close", onPress: onCollapse },
            ...extraLines(),
          ]),
        },
      ],
    }),
  }, [
    sentence(openCount > 0 ? fill(words.openCount, { n: openCount }) : words.noneOpen, {}),
    h(Button, { key: "filter", label: resolvedToo ? words.all : words.unresolved, onPress: onToggleResolved }),
    lostCount > 0 && h(Button, { key: "lost", label: lostCount === 1 ? words.besideLostOne : fill(words.besideLostMany, { n: lostCount }), onPress: onJumpLost }),
  ]);
}
