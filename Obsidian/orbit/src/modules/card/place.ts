import { openMenu, pasteAsCard, showIn } from "../../contracts/card.ts";
import { surroundings } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import { splitWidth } from "../../shared/markdown/link-line.ts";
import { screens, state, type Life } from "../../ui/index.ts";
import type { StandPlace } from "../../ui/host.ts";
import { change } from "./change.ts";
import { NEAR_PX } from "./desk.ts";
import { drawCard } from "./draw/index.ts";
import { cardLook, lookSettings } from "./look.ts";
import { actions, apply, spot, triggers } from "./menu.ts";
import type { CardDesk } from "./parts.ts";
import { wireCardPasting } from "./paste.ts";
import { bindWidth } from "./width.ts";

export function putCards(context: Context, desk: CardDesk, skipped: (path: string) => boolean) {
  const mounted = new Map<HTMLElement, StandPlace>();
  const open = ({ path, line }: { path: string; line: number }) => {
    for (const [element, at] of mounted) {
      if (at.path !== path || !element.isConnected || at.line() !== line) continue;
      const button = element.querySelector<HTMLButtonElement>(".orbit-card-menu button");
      if (button) { button.click(); return; }
    }
    throw new Refusal("no-card", openMenu.refuses!["no-card"]!);
  };
  if (!context.has(screens)) return open;
  const ui = context.use(screens), stay = ui.stay(context.signal);
  const form = context.has(surroundings) ? context.use(surroundings).form : "computer";
  const look = state(cardLook(stay));
  context.defer(stay.settings(lookSettings, () => { look.value = cardLook(stay); }));
  context.defer(wireCardPasting(ui, { enabled: () => context.setting(pasteAsCard), skipped }));
  const registration = ui.standIns?.({
    where: "line",
    of(link, where) {
      const mode = context.setting(showIn);
      if (link.isNote || mode === "off" || mode === "reading" && where.in === "editor" || mode === "preview" && where.in === "reading") return null;
      const ref = desk.ref(link.to, link.title, link.label === null, where.path);
      if (!ref) return null;
      const ownWidth = splitWidth(link.label ?? "").width;
      const minimum = ref.provider === "x" ? 280 : 240;
      const width = () => Math.max(ownWidth ?? look.peek().width, minimum);
      return {
        key: JSON.stringify([link.to, ref.id, ownWidth]),
        height: desk.height(ref, width()),
        measured(height, room) { desk.measured(ref, Math.min(width(), room), height); },
        draw(at, ground) {
          const face = desk.face(ref);
          const load = (from: Parameters<CardDesk["load"]>[3]) => desk.load(stay, ref, at.path, from);
          const lines = () => actions(ui, stay, at, width(), minimum, ownWidth, load);
          const watch = (holder: HTMLElement, life: Life) => {
            triggers(holder, life, ground, lines);
            mounted.set(holder, at);
            life.own(() => { mounted.delete(holder); });
            let stop: (() => void) | undefined;
            life.seen(holder, seen => {
              if (seen) stop ??= desk.rests(ref, at.path);
              else { stop?.(); stop = undefined; }
            }, NEAR_PX);
            life.own(() => stop?.());
          };
          const controls = (box: HTMLElement, life: Life) => {
            if (form === "phone") return;
            let handles: Life | undefined;
            const refresh = () => {
              const here = spot(at);
              if (!here || !change.may(stay, here, { width: width() }).yes) {
                handles?.end();
                handles = undefined;
              } else if (!handles) {
                handles = life.child();
                bindWidth(box, handles, {
                  centered: look.peek().align === "center", tablet: form === "tablet", minimum,
                  room: () => at.room.peek(), save: next => {
                    const call = apply(at, stay, { width: next });
                    if (call) void Promise.resolve(call).catch(error => ground.report(error));
                  },
                });
              }
            };
            if (at.in === "editor") refresh();
            else {
              life.on(box, "pointerenter", refresh);
              life.on(box, "focusin", refresh);
              if (form === "tablet") life.seen(box, visible => { if (visible) refresh(); });
            }
            life.own(stay.rights(() => { if (at.in === "editor" || handles || box.matches(":hover, :focus-within")) refresh(); }));
          };
          return () => drawCard({
            ref: { ...ref, url: link.to }, face: face.value, look: look.value, ownWidth, picture: desk.picture,
            on: at.in === "paper" ? "paper" : "screen",
            does: at.in === "paper" ? {} : {
              watch, controls, menu: lines, load,
              loadPicture: (index, from) => desk.load(stay, ref, at.path, from, index),
            },
          });
        },
      };
    },
  });
  if (registration) {
    context.defer(registration.end);
    context.defer(desk.onChange(registration.again));
    context.defer(context.settings([showIn], registration.again));
  }
  return open;
}
