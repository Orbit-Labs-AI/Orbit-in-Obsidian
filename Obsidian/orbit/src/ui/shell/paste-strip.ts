import { signal } from "@preact/signals";
import { createElement } from "preact";
import type { Ground } from "../component.ts";
import type { Host, PasteOffer } from "../host.ts";
import { Icon } from "../icon.ts";
import { openLayer } from "../layers.ts";
import type { End, Win } from "../life.ts";
import type { PasteStripAnchor, PasteStripSession } from "../note-layer/pasting.ts";
import type { From } from "../press.ts";
import { inLanguage } from "../words.ts";

export function openPasteStrip(
  host: Host,
  place: PasteStripAnchor,
  session: PasteStripSession,
  onClosed: () => void,
): End {
  const win = (place.anchor.ownerDocument.defaultView as Win | null) ?? host.home.win.peek();
  const ground: Ground = { ...host.home, win: signal(win) };

  const runOffer = (offer: PasteOffer, event: MouseEvent) => {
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
    anchor: place.anchor,
    spot: place.spot,
    side: "below",
    align: "start",
    onClose: () => onClosed(),
    draw: () =>
      createElement(
        "div",
        { className: "orbit orbit-paste-strip", role: "toolbar" },
        ...session.offers.map(offer =>
          createElement(
            "button",
            {
              key: offer.id,
              type: "button",
              className: "orbit orbit-paste-strip-offer",
              tabIndex: -1,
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
    onClosed();
    return () => {};
  }

  return () => {
    if (layer.open) layer.close("closed");
  };
}
