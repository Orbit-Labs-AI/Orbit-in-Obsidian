import { sends } from "../../contracts/detail.ts";
import type { NoteMark, NoteMarkClick, NoteMarkHost, NoteMarksCode } from "../../contracts/editor.ts";
import { updateLink, type LinkForm, type LinkedNow } from "../../contracts/embed.ts";
import type { Context, Key, Stay, Stop } from "../../kernel/index.ts";
import { findItemLinks, type FoundItemLink } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { ActionRow, asWritten, Button, h, popover, screens, sentence, toast, type Child, type Words } from "../../ui/index.ts";
import type { KnownItems } from "./known.ts";

const W = {
  title: ["条目", "Item"],
  open: ["打开", "Open"],
  asLink: ["显示为链接", "Show as link"],
  asCard: ["显示为卡片", "Show as card"],
  asBlock: ["显示为实时块", "Show as live block"],
  unknown: ["找不到，或无权查看。", "Not found, or you do not have permission to view it."],
  deleted: ["已删除", "Deleted"],
  done: ["已执行", "Done"],
} as const satisfies Record<string, Words>;

interface EmbedPayload {
  readonly found: FoundItemLink;
  readonly now: LinkedNow;
  readonly note: string;
}

export function createEmbedMarks(context: Context, known: KnownItems): NoteMarksCode {
  return {
    watch(host: NoteMarkHost): () => void {
      const ui = context.has(screens) ? context.use(screens) : undefined;
      let stay: Stay | null = ui && !ui.whenAttached ? ui.stay(context.signal) : null;
      let disposed = false;
      let stopAttached: Stop | undefined;
      let stopSession: Stop = () => {};
      const itemStops = new Map<Key, Stop>();
      const latest = new Map<Key, LinkedNow>();
      let currentLinks: readonly FoundItemLink[] = [];

      const publish = () => {
        const marks: NoteMark[] = [];
        for (let i = 0; i < currentLinks.length; i++) {
          const found = currentLinks[i]!;
          if (found.form === "block") continue;
          const now = latest.get(found.item) ?? { is: "unknown" };
          const entry = known.describe(found.item, now);
          const badgeText = entry.is === "here" ? (entry.state ?? undefined) : entry.is === "deleted" ? context.say({ zh: W.deleted[0], en: W.deleted[1] }) : undefined;
          marks.push({
            id: `embed:${i}:${found.item}:${found.from}:${found.to}`,
            from: Math.max(0, Math.min(found.from, host.length)),
            to: Math.max(0, Math.min(found.to, host.length)),
            kind: found.form === "card" ? "line" : "inline",
            tone: entry.is === "unknown" || entry.is === "deleted" ? "muted" : "chip",
            className: found.form === "card" ? "orbit-embed-card" : "orbit-embed-link",
            label: entry.title || found.label,
            title: entry.says ?? (entry.title || found.label),
            ...(badgeText && { badge: { text: badgeText } }),
            data: { found, now, note: host.note } satisfies EmbedPayload,
          });
        }
        host.set(marks, host.version);
      };

      const scan = () => {
        const text = host.slice(0, host.length);
        currentLinks = text.includes("obsidian://") ? findItemLinks(parse(text)) : [];
        const wanted = new Set<Key>(currentLinks.map(one => one.item));
        for (const [key, stop] of [...itemStops]) {
          if (!wanted.has(key)) {
            itemStops.delete(key);
            latest.delete(key);
            stop();
          }
        }
        if (stay) {
          for (const key of wanted) {
            if (itemStops.has(key)) continue;
            const stop = known.watch(key, stay, now => {
              latest.set(key, now);
              publish();
            });
            itemStops.set(key, stop);
          }
        }
        publish();
      };

      const stopItems = () => {
        for (const stop of itemStops.values()) stop();
        itemStops.clear();
        latest.clear();
      };

      const stopChange = host.onChange(() => scan());
      scan();

      if (ui?.whenAttached) {
        stopAttached = ui.whenAttached(session => {
          if (disposed || context.signal.aborted || session.aborted) return;
          stopSession();
          stay = null;
          stopItems();
          const signal = AbortSignal.any([context.signal, session]);
          const attached = ui.stay(signal);
          stay = attached;
          const end = () => {
            if (disposed || stay !== attached) return;
            stay = null;
            stopItems();
          };
          signal.addEventListener("abort", end, { once: true });
          stopSession = () => signal.removeEventListener("abort", end);
          scan();
        });
      }

      return () => {
        disposed = true;
        stopAttached?.();
        stopSession();
        stopChange();
        stopItems();
        host.set([], host.version);
      };
    },

    onClick(click: NoteMarkClick): void {
      const payload = click.mark.data as EmbedPayload | undefined;
      if (!payload || !context.has(screens)) return;
      const ui = context.use(screens);
      const stay = ui.stay(context.signal);
      const send = sends(stay, ui.pressed);
      const { found, now, note } = payload;
      const entry = known.describe(found.item, now);
      const ground = ui.here;

      const switchForm = async (as: LinkForm, close: () => void) => {
        close();
        await stay.call(updateLink, { file: note, at: found.at, item: found.item, as });
      };

      const open = popover({
        title: entry.title ? asWritten(entry.title) : W.title,
        draw: (close): Child => {
          const kids: Child[] = [];
          if (entry.is === "unknown") {
            kids.push(sentence(W.unknown, {}));
          } else {
            if (entry.says) kids.push(sentence(asWritten(entry.says), {}));
            const nextStep = now.is === "here" && now.next ? now.steps.find(s => s.id === now.next) : undefined;
            const buttons: Child[] = [
              h(Button, {
                label: W.open,
                tone: nextStep ? "quiet" : "main",
                onPress: async () => {
                  close();
                  const action = known.openAction(found.item);
                  await stay.call(action.by, action.input);
                },
              }),
            ];
            if (nextStep) {
              buttons.unshift(h(Button, {
                label: [nextStep.name.zh, nextStep.name.en],
                tone: "main",
                onPress: async from => {
                  close();
                  await send(nextStep.act({ words: "", along: [] }), from.event);
                  toast(ground, { key: `embed.step:${found.item}`, text: [nextStep.after.zh, nextStep.after.en] });
                },
              }));
            }
            if (found.alone && found.form !== "card") {
              buttons.push(h(Button, { label: W.asCard, tone: "quiet", onPress: () => switchForm("card", close) }));
            }
            if (found.form !== "link") {
              buttons.push(h(Button, { label: W.asLink, tone: "quiet", onPress: () => switchForm("link", close) }));
            }
            if (found.alone && typeof known.format(found.item, found.label, "block") === "string") {
              buttons.push(h(Button, { label: W.asBlock, tone: "quiet", onPress: () => switchForm("block", close) }));
            }
            kids.push(h(ActionRow, { label: W.title }, ...buttons));
          }
          return kids;
        },
      });
      open({ ground, life: ground.host.life, at: click.target, spot: click.rect, event: click.event });
    },
  };
}
