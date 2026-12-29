import type { Pasted, PasteOffer, Pasting, Screens } from "../../ui/host.ts";
import type { End } from "../../ui/life.ts";
import { PLAIN_URL } from "../../shared/markdown/link-line.ts";
import { formatPastedUrl, safeUrl } from "./links.ts";

export interface CardPastingOptions {
  readonly enabled: () => boolean;
  readonly skipped?: (path: string) => boolean;
}

const CARD_LABEL = ["链接卡片", "Link card"] as const;
const SHORT_LABEL = ["短链接", "Short link"] as const;
const PLAIN_LABEL = ["原来的网址", "Plain address"] as const;

function pastedUrl(pasted: Pasted, skipped?: (path: string) => boolean): string | null {
  if (pasted.path && skipped?.(pasted.path)) return null;
  const url = pasted.text.trim();
  if (!url || !PLAIN_URL.test(url) || !safeUrl(url)) return null;
  return url;
}

export function createCardPasting(options: CardPastingOptions): Pasting {
  return {
    instead(pasted) {
      if (!options.enabled()) return null;
      const url = pastedUrl(pasted, options.skipped);
      if (!url) return null;
      return formatPastedUrl(url, { emptyLine: pasted.isAlone });
    },
    offers(pasted): readonly PasteOffer[] {
      const url = pastedUrl(pasted, options.skipped);
      if (!url) return [];
      const shortText = formatPastedUrl(url, { emptyLine: false });
      const cardText = pasted.isAlone ? formatPastedUrl(url, { emptyLine: true }) : null;
      if (!shortText) return [];
      const active = options.enabled() ? (pasted.isAlone ? "card" : "short") : "plain";
      const list: PasteOffer[] = [];
      if (cardText) {
        list.push({
          id: "card.paste.card",
          label: CARD_LABEL,
          icon: "panel-top",
          order: 10,
          current: active === "card",
          onPress: at => {
            at.replace(cardText);
          },
        });
      }
      list.push(
        {
          id: "card.paste.short",
          label: SHORT_LABEL,
          icon: "link",
          order: 20,
          current: active === "short",
          onPress: at => {
            at.replace(shortText);
          },
        },
        {
          id: "card.paste.plain",
          label: PLAIN_LABEL,
          icon: "globe",
          order: 30,
          current: active === "plain",
          onPress: at => {
            at.replace(url);
          },
        },
      );
      return list;
    },
  };
}

export function wireCardPasting(
  ui: Pick<Screens, "pasting">,
  options: CardPastingOptions,
): End {
  return ui.pasting?.(createCardPasting(options)) ?? (() => {});
}
