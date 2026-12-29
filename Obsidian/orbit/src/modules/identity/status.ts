import type { Host } from "../../ui/host.ts";
import { devices, identityChanged, known } from "../../contracts/identity.ts";
import type { Here, IdentityReads } from "../../contracts/identity.ts";
import type { Stay } from "../../kernel/index.ts";
import { fill, type Words } from "../../ui/index.ts";
import { W } from "./words.ts";

export type WaitingName = () => string | null;

export function pending(info: Here, waitingName: WaitingName): Words | null {
  if (info.stoppedBy.length > 0) return fill(W.statusStopped, { name: info.name });
  if (info.restoredConflict) return fill(W.statusConflict, { name: info.name });
  if (info.waiting === 0) return null;
  const device = info.waiting === 1 && waitingName();
  return device ? fill(W.statusWaitingOne, { device }) : fill(W.statusWaitingMany, { n: info.waiting });
}

export function drawStatus(
  reads: IdentityReads,
  waitingName: WaitingName,
  language: Host["language"] | undefined,
): (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => void {
  return (stay, show) => {
    const update = () => {
      const words = pending(reads.here(), waitingName);
      show(words ? { words: stay.say({ zh: words[0], en: words[1] }), tone: "attention" } : { words: "" });
    };
    if (language) stay.signal.addEventListener("abort", language.subscribe(update), { once: true });
    else update();
    stay.on(identityChanged, update);
    stay.live(known, {}, update);
    stay.live(devices, {}, update);
  };
}
