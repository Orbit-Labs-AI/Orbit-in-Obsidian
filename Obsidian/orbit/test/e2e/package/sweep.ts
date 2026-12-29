import type { OrbitAppSession } from "../app.ts";
import type { Hand } from "../hand.ts";
import { ensureVisualProbe, isKnownTouchGeometry } from "../touch.ts";

declare const __orbitVisual: Pick<typeof import("../../kit/visual/inspect.ts"), "inspect"> &
  Pick<typeof import("../../kit/visual/orbit.ts"), "orbitInspectOptions">;

export class PageSweep {
  readonly #session: OrbitAppSession;
  readonly #hand: Hand;
  readonly #seen = new Map<number, string[]>();
  readonly #errors: string[] = [];

  constructor(session: OrbitAppSession, hand: Hand) {
    this.#session = session;
    this.#hand = hand;
  }

  async inspect(page: string, selectors: readonly string[], width: number, mobile: boolean) {
    await ensureVisualProbe(this.#hand, this.#session);
    const findings = await this.#hand.run((selectors: readonly string[], width: number, touch: boolean) => {
      if (innerWidth !== width) throw Error("Expected width " + width + ", got " + innerWidth);
      const target = selectors.map(selector => [...document.querySelectorAll<HTMLElement>(selector)]
        .filter(one => one.offsetWidth >= 20 && one.offsetHeight >= 20).at(-1)).find(Boolean);
      if (!target) throw Error("No visible page for " + selectors.join(", "));
      const options = __orbitVisual.orbitInspectOptions({ mode: touch ? "touch" : "desktop", maxFindings: 80, maxPerCode: 20 });
      return __orbitVisual.inspect(target, options).map(one => ({
        code: one.code, target: one.target.selector, message: one.message,
        ...(one.related ? { related: one.related.selector } : {}),
      }));
    }, selectors, width, mobile);
    const seen = this.#seen.get(width) ?? [];
    seen.push(page);
    this.#seen.set(width, seen);
    const hits = findings.filter(one => !mobile || !isKnownTouchGeometry(one));
    if (!hits.length) return;
    const reason = page + " at " + width + ": " + hits.map(one => one.code + " " + one.target + " " + one.message).join("; ");
    if (this.#errors.length < 3) await this.#hand.failure(page + " fits at " + width, new Error(reason));
    this.#errors.push(reason);
  }

  verify() {
    console.log("ORBIT_SWEEP " + JSON.stringify(Object.fromEntries(this.#seen)));
    if (this.#seen.size !== 5) throw Error("Missing widths; saw " + [...this.#seen.keys()].join(", "));
    if (this.#errors.length) throw Error(this.#errors.join("\n"));
  }
}
