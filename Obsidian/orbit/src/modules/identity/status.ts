import { devices, identityChanged, known } from "../../contracts/identity.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Stay } from "../../kernel/index.ts";
import { W } from "./words.ts";

export function drawStatus(
  reads: IdentityReads,
  waitingName: () => string | null,
  language: "zh" | "en",
): (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => void {
  const pick = (pair: readonly [string, string], values: Record<string, string | number> = {}) =>
    pair[language === "zh" ? 0 : 1].replace(/\{([^{}]+)\}/g, (_, key: string) => String(values[key] ?? ""));

  return (stay, show) => {
    const update = () => {
      const info = reads.here();
      if (info.stoppedBy.length > 0) {
        show({ words: pick(W.statusStopped, { name: info.name }), tone: "attention" });
        return;
      }
      if (info.restoredConflict) {
        show({ words: pick(W.statusConflict, { name: info.name }), tone: "attention" });
        return;
      }
      if (info.waiting > 0) {
        const first = waitingName();
        const words = info.waiting === 1 && first
          ? pick(W.statusWaitingOne, { device: first })
          : pick(W.statusWaitingMany, { n: info.waiting });
        show({ words, tone: "attention" });
        return;
      }
      show({ words: "" });
    };
    update();
    stay.on(identityChanged, update);
    stay.live(known, {}, update);
    stay.live(devices, {}, update);
  };
}
