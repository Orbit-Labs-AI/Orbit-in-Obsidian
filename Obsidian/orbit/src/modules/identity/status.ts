import type { Host } from "../../ui/host.ts";
import { devices, identityChanged, known } from "../../contracts/identity.ts";
import type { Card, Here, IdentityReads } from "../../contracts/identity.ts";
import type { Stay } from "../../kernel/index.ts";
import { fill, type Words } from "../../ui/index.ts";
import { deviceLabel, W } from "./words.ts";

export type Unanswered = () => readonly Pick<Card, "name" | "person">[];

export function pending(info: Here, _unanswered?: Unanswered): Words | null {
  if (info.stoppedBy.length > 0) return W.statusStopped;
  if (info.restoredConflict) return W.statusRestored;
  return null;
}

export function drawStatus(
  reads: IdentityReads,
  unanswered: Unanswered,
  language: Host["language"] | undefined,
  folder: () => Words | null = () => null,
): (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => (() => void) | undefined {
  return (stay, show) => {
    const update = () => {
      const words = pending(reads.here(), unanswered) ?? folder();
      show(words ? { words: stay.say({ zh: words[0], en: words[1] }), tone: "attention" } : { words: "" });
    };
    if (!language) update();
    stay.on(identityChanged, update);
    stay.live(known, {}, update);
    stay.live(devices, {}, update);
    return language?.subscribe(update);
  };
}
