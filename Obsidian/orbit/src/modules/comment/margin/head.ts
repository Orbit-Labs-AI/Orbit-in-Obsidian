import { commentModule, openList } from "../../../contracts/comment.ts";
import { ActionRow, fill, FilterChip, h, menu, sentence, UnfoldingAction, type Child, type Line, type Words } from "../../../ui/index.ts";
import { both } from "../thread/ground.ts";
import { words as shared } from "../window/words.ts";

const { labels } = commentModule;
const words = {
  head: both(commentModule.name),
  openCount: ["{n} 段未解决", "{n} open"],
  noneOpen: ["无未解决", "0 open"],
  included: ["含已解决", "With resolved"],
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
  return [
    h(ActionRow, {
      key: "head", label: words.head,
      end: [
        h(UnfoldingAction, { key: "write", icon: "message-square-plus", words: "icon", label: words.write, onPress: onWrite }),
        h(UnfoldingAction, { key: "everywhere", icon: "panel-right", words: "icon", label: words.everywhere, onPress: onEverywhere }),
        h(UnfoldingAction, {
          key: "more", icon: "ellipsis", words: "icon", label: words.more,
          onPress: menu(() => [
            { id: "resolved", label: words.showResolved, checked: resolvedToo, onPress: onToggleResolved },
            { id: "collapse", label: words.collapse, icon: "panel-right-close", onPress: onCollapse },
            ...extraLines(),
          ]),
        }),
      ],
    }, sentence(openCount > 0 ? fill(words.openCount, { n: openCount }) : words.noneOpen, {})),
    (lostCount > 0 || resolvedToo) && h(ActionRow, { key: "status", label: words.head },
      lostCount > 0 && h(UnfoldingAction, {
        key: "lost", icon: "chevron-right", words: "shown", onPress: onJumpLost,
        label: lostCount === 1 ? words.besideLostOne : fill(words.besideLostMany, { n: lostCount }),
      }),
      resolvedToo && h(FilterChip, { key: "resolved", label: words.included, onRemove: onToggleResolved })),
  ];
}
