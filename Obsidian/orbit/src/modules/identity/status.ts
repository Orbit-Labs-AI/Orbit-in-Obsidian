import type { Host } from "../../ui/host.ts";
import { devices, identityChanged, known } from "../../contracts/identity.ts";
import type { Card, Here, IdentityReads } from "../../contracts/identity.ts";
import type { Stay } from "../../kernel/index.ts";
import { fill, type Words } from "../../ui/index.ts";
import { deviceLabel, W } from "./words.ts";

export type Unanswered = () => readonly Pick<Card, "name" | "person">[];

export function pending(info: Here, unanswered: Unanswered): Words | null {
  if (info.stoppedBy.length > 0) return W.statusStopped;
  if (info.restoredConflict) return W.statusRestored;
  if (info.waiting === 0) return null;
  const cards = unanswered(), [only] = cards;
  if (cards.some(card => card.person === info.person)) return W.statusNew;
  return info.waiting === 1 && only ? fill(W.statusWaitingOne, { device: deviceLabel(only.name) }) : fill(W.statusWaitingMany, { n: info.waiting });
}

export function drawStatus(
  reads: IdentityReads,
  unanswered: Unanswered,
  language: Host["language"] | undefined,
): (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => void {
  return (stay, show) => {
    const update = () => {
      const words = pending(reads.here(), unanswered);
      show(words ? { words: stay.say({ zh: words[0], en: words[1] }), tone: "attention" } : { words: "" });
    };
    if (language) stay.signal.addEventListener("abort", language.subscribe(update), { once: true });
    else update();
    stay.on(identityChanged, update);
    stay.live(known, {}, update);
    stay.live(devices, {}, update);
  };
}
