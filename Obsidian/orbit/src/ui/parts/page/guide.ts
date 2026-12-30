import { createElement } from "preact";
import type { GuideHelp } from "../../guide-help.ts";
import { hint } from "../../hint.ts";
import type { Host } from "../../host.ts";
import type { End } from "../../life.ts";
import type { From } from "../../press.ts";
import type { Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export const GUIDE_WORD: Words = ["怎么用", "How this works"];

/** The one sign that leads to how a surface works: in the head of a page and of a dialog, and beside a settings heading. */
export const guideSign = (guide: GuideHelp | undefined, link: ReturnType<GuideHelp["find"]>, toward: "start" | "end" = "start") =>
  guide && link ? createElement(UnfoldingAction, {
    icon: "circle-help", label: GUIDE_WORD, words: "icon", toward,
    onPress: (from: From) => guide.open({ page: link.page, section: link.section }, from.event),
  }) : null;

/** The same sign's hint for a control outside the tree, such as the one in Obsidian's settings, owned by its host's life. */
export const guideHint = (host: Host, element: HTMLElement, text: () => string): End =>
  hint(host.home, host.life, element, { text, soon: true });
