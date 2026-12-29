import type { Context, Key, Look } from "../../kernel/index.ts";
import { parseItemAddress, writeItemMarkdown } from "../../shared/item-link.ts";
import type { Pasted, PasteOffer, Pasting, Screens } from "../../ui/host.ts";
import type { End } from "../../ui/life.ts";
import { sharedEye, type KnownItems } from "./known.ts";

const LINK_LABEL = ["条目链接", "Item link"] as const;
const CARD_LABEL = ["条目卡片", "Item card"] as const;
const BLOCK_LABEL = ["实时块", "Live block"] as const;
const PLAIN_LABEL = ["原来的地址", "Plain address"] as const;

export function createEmbedPasting(
  context: Context,
  known: KnownItems,
  isPrivatePath: (path: string, eye: Look) => boolean,
  formatPastedAddress: (pasted: string, eye: Look) => Promise<string | null>,
  baseEye: () => Look = () => context,
): Pasting {
  const eyeFor = (path: string | null): Look => {
    const base = baseEye();
    return path && isPrivatePath(path, base) && base.readPrivate() ? base : sharedEye(base);
  };

  const replaceLink = async (trimmed: string, item: Key, eye: Look, form: "link" | "card" | "block"): Promise<string | null> => {
    if (form === "link") return formatPastedAddress(trimmed, eye);
    const entry = await known.snapshot(item, eye);
    const label = entry.title || item;
    if (form === "card") return writeItemMarkdown(item, label, "card");
    try { return known.markdown(item, label, "block"); } catch { return null; }
  };

  return {
    instead(pasted: Pasted) {
      const trimmed = pasted.text.trim();
      const parsed = parseItemAddress(trimmed);
      if (!parsed) return null;
      const sync = known.snapshotSync(parsed.item, eyeFor(pasted.path));
      if (!sync || sync.is !== "here" || !sync.title) return null;
      return writeItemMarkdown(parsed.item, sync.title, "link");
    },
    offers(pasted: Pasted): readonly PasteOffer[] {
      const trimmed = pasted.text.trim();
      const parsed = parseItemAddress(trimmed);
      if (!parsed) return [];
      const eye = eyeFor(pasted.path);
      const sync = known.snapshotSync(parsed.item, eye);
      const syncTitle = sync?.is === "here" && sync.title ? sync.title : null;
      const converted = syncTitle !== null;
      const list: PasteOffer[] = [
        {
          id: "embed.paste.link",
          label: LINK_LABEL,
          icon: "link",
          order: 10,
          current: converted,
          onPress: at => {
            if (syncTitle) { at.replace(writeItemMarkdown(parsed.item, syncTitle, "link")); return; }
            return replaceLink(trimmed, parsed.item, eye, "link").then(next => { if (next) at.replace(next); });
          },
        },
      ];
      if (pasted.isAlone) {
        list.push({
          id: "embed.paste.card",
          label: CARD_LABEL,
          icon: "panel-top",
          order: 20,
          onPress: at => {
            if (syncTitle) { at.replace(writeItemMarkdown(parsed.item, syncTitle, "card")); return; }
            return replaceLink(trimmed, parsed.item, eye, "card").then(next => { if (next) at.replace(next); });
          },
        });
        if (typeof known.format(parsed.item, syncTitle ?? parsed.item, "block") === "string") {
          list.push({
            id: "embed.paste.block",
            label: BLOCK_LABEL,
            icon: "layout-grid",
            order: 30,
            onPress: at => {
              if (syncTitle) {
                try { at.replace(known.markdown(parsed.item, syncTitle, "block")); } catch {}
                return;
              }
              return replaceLink(trimmed, parsed.item, eye, "block").then(next => { if (next) at.replace(next); });
            },
          });
        }
      }
      list.push({
        id: "embed.paste.plain",
        label: PLAIN_LABEL,
        icon: "globe",
        order: 40,
        current: !converted,
        onPress: at => { at.replace(trimmed); },
      });
      return list;
    },
  };
}

export function wireEmbedPasting(
  ui: Pick<Screens, "pasting" | "stay">,
  context: Context,
  known: KnownItems,
  isPrivatePath: (path: string, eye: Look) => boolean,
  formatPastedAddress: (pasted: string, eye: Look) => Promise<string | null>,
): End {
  let person: Look | undefined;
  const baseEye = () => person ??= ui.stay(context.signal);
  return ui.pasting?.(createEmbedPasting(context, known, isPrivatePath, formatPastedAddress, baseEye)) ?? (() => {});
}
