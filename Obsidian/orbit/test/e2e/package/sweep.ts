import type { OrbitAppSession } from "../app.ts";
import type { Hand } from "../hand.ts";
import type { WalkWindow } from "./window.ts";
import { ensureVisualProbe, isKnownTouchGeometry } from "../touch.ts";

type Size = { width: number; height: number };
type Controls = {
  rest(): Promise<void>;
  clear(): Promise<void>;
  ensureGuideActive(): Promise<void>;
  hasCommand(id: string): Promise<boolean>;
  execCommand(id: string): Promise<void>;
};

declare const window: WalkWindow;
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

  async visit(page: string, selectors: readonly string[], width: number, height: number, rest: Controls["rest"]) {
    const mobile = width === 390;
    const resize = async (next: number) => {
      await this.#session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: next, height, deviceScaleFactor: 2, mobile });
      await rest();
    };
    try {
      for (const next of mobile ? [390, 360] : [1440, 1180, 820]) {
        await resize(next);
        await this.#inspect(page, selectors, next, mobile);
      }
    } finally {
      await resize(width);
    }
  }

  async submitReview(path: string) {
    await this.#hand.run(async path => {
      const { orbit } = window.app.plugins.plugins.orbit.running;
      const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
      await agent.call(orbit.named("review.submit"), { path, note: "Check the order of the plates." });
    }, path);
  }

  async more({ width, height }: Size, controls: Controls) {
    const hand = this.#hand;
    const sample = async (page: string, selector: string, open: () => Promise<void>) => {
      try {
        await open();
        await hand.until(page + " stands", selector => [...document.querySelectorAll(selector)]
          .some(el => el.getBoundingClientRect().width >= 20), selector);
        await this.visit(page, [selector], width, height, controls.rest);
      } catch (error) {
        this.#errors.push(page + ": " + String(error));
        await hand.failure(page, error);
      }
    };
    await sample("board/trash", ".orbit-page", async () => {
      await hand.reach("Deleted tasks", () => [...document.querySelectorAll<HTMLElement>(".orbit-page-foot button")]
        .find(one => /deleted|已删除/i.test(one.innerText)));
      await hand.until("Trash shows the deleted item", () => document.querySelector<HTMLElement>(".orbit-page")?.innerText.includes("Old index of species"));
    });
    await controls.clear();
    await controls.ensureGuideActive();
    const bar = ".workspace-leaf.mod-active .orbit-note-top-slot";
    await sample("review/note-bar", bar, () => hand.until("Review is offered", selector =>
      !!document.querySelector(selector + " button"), bar));
    const more = () => hand.reach("Review menu", selector => [...document.querySelectorAll<HTMLElement>(selector + " button")].at(-1), bar);
    await sample("review/actions", ".orbit-layer [role=menu], .orbit-popover", async () => {
      await more();
    });
    await hand.key("Escape", "Escape", 27);
    await sample("review/dialog", ".orbit-dialog", async () => {
      await more();
      await hand.press("Review details", "Details");
    });
    await controls.clear();
    await sample("review/request", ".orbit-popover", async () => {
      await more();
      await hand.press("Request changes", "Request changes");
    });
    await hand.key("Escape", "Escape", 27);
    for (const [page, command] of [
      ["dialog/new-decision", "orbit:decision.create"],
      ["dialog/transfer", "orbit:transfer.open"],
      ["dialog/export", "orbit:export.open"],
    ] as const) {
      if (!await controls.hasCommand(command)) {
        console.log("SKIP " + page + " " + width + ": " + command + " is not registered");
        continue;
      }
      await controls.clear();
      await sample(page, ".orbit-dialog, .orbit-pdf-dialog", () => controls.execCommand(command));
    }
    await controls.clear();
  }

  async #inspect(page: string, selectors: readonly string[], width: number, mobile: boolean) {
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
