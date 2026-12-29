import { signal } from "@preact/signals";
import { createElement } from "preact";
import type { Ground } from "../component.ts";
import type { Host, PasteOffer } from "../host.ts";
import { Icon } from "../icon.ts";
import { composing, openLayer } from "../layers.ts";
import type { Win } from "../life.ts";
import type { PasteStripAnchor, PasteStripHandle, PasteStripSession } from "../note-layer/pasting.ts";
import type { From } from "../press.ts";
import { inLanguage } from "../words.ts";

export function openPasteStrip(
  host: Host,
  place: PasteStripAnchor,
  session: PasteStripSession,
  onClosed: (escape: boolean) => void,
): PasteStripHandle | null {
  const win = (place.anchor.ownerDocument.defaultView as Win | null) ?? host.home.win.peek();
  const ground: Ground = { ...host.home, win: signal(win) };

  const composer = place.anchor.closest(".orbit-composer");
  const label = `orbit-paste-label-${crypto.randomUUID()}`;
  const initial = Math.max(0, session.offers.findIndex(offer => offer.current));
  let current = initial;
  const focus = (toolbar: HTMLElement, index: number) => {
    const buttons = toolbar.querySelectorAll<HTMLButtonElement>("button[data-offer]");
    if (!buttons.length) return false;
    current = (index + buttons.length) % buttons.length;
    buttons.forEach((button, i) => { button.tabIndex = i === current ? 0 : -1; });
    buttons[current]!.focus();
    return true;
  };

  const runOffer = (offer: PasteOffer, event: MouseEvent | KeyboardEvent) => {
    const at = session.at();
    const from: From = {
      at: place.anchor,
      ground,
      life: host.life,
      spot: place.spot,
      event,
    };
    let work: unknown;
    try {
      work = offer.onPress(at, from);
    } catch (error) {
      host.report(error, ground);
    } finally {
      session.dismiss();
    }
    if (typeof work === "object" && work !== null && "then" in work) {
      void Promise.resolve(work).catch(error => host.report(error, ground));
    }
  };

  const layer = openLayer(ground, host.life, {
    kind: "popover",
    beside: true,
    anchor: composer ?? place.anchor,
    ...composer ? {} : { spot: place.spot },
    back: () => place.anchor,
    side: "below",
    align: "start",
    onClose: reason => onClosed(reason === "escape"),
    draw: strip =>
      createElement(
        "div",
        {
          className: "orbit orbit-paste-strip",
          role: "toolbar",
          "aria-labelledby": label,
          "aria-keyshortcuts": "Alt+ArrowDown",
        },
        createElement("span", { id: label, hidden: true, className: "orbit" }, inLanguage(["粘贴为", "Paste as"], host.language.value)),
        ...session.offers.map((offer, index) =>
          createElement(
            "button",
            {
              key: offer.id,
              type: "button",
              className: "orbit orbit-paste-strip-offer",
              tabIndex: index === current ? 0 : -1,
              onKeyDown: (event: KeyboardEvent) => {
                if (composing(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const last = session.offers.length - 1;
                const moves: Record<string, number> = {
                  ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: last,
                };
                const next = moves[event.key];
                if (next === undefined && event.key !== "Enter" && event.key !== " " && event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                if (next !== undefined) focus(strip.element, next);
                else if (event.key === "Escape") strip.close("escape");
                else runOffer(offer, event);
              },
              "data-offer": offer.id,
              ...(offer.current ? { "data-current": "true", "aria-pressed": "true" } : {}),
              onMouseDown: (event: MouseEvent) => {
                event.preventDefault();
              },
              onClick: (event: MouseEvent) => {
                event.preventDefault();
                runOffer(offer, event);
              },
            },
            offer.icon ? createElement(Icon, { name: offer.icon }) : null,
            createElement(
              "span",
              { className: "orbit orbit-paste-strip-label" },
              inLanguage(offer.label, host.language.value),
            ),
          ),
        ),
      ),
  });

  if (!layer) {
    onClosed(false);
    return null;
  }

  return {
    focus: () => layer.open && focus(layer.element, initial),
    close: () => layer.close("closed"),
  };
}
