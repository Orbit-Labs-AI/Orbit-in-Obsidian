import type { Question } from "../../../src/contracts/search.ts";
import { filters } from "../../../src/modules/search/page/chips.ts";
import { domHost } from "../../ui/dom-host.ts";

export type Picked = { readonly offered: (string | null)[]; readonly question: Question | undefined; readonly errors: readonly unknown[] };

export async function chooseKind(ask: Question, kind?: string, items: Readonly<Record<string, readonly [string, string]>> = {}): Promise<Picked> {
  const env = domHost(), doc = env.dom.document;
  const settle = async () => { for (let turn = 0; turn < 6; turn += 1) { env.flushFrames(); await new Promise(done => setImmediate(done)); } env.flushFrames(); };
  const applied: Question[] = [];
  try {
    const { tool } = filters(ask, items, next => { applied.push(next); }, () => null);
    tool.onPress({ at: doc.body, ground: env.ground, life: env.life, event: new env.win.Event("click") });
    await settle();
    doc.querySelector<HTMLElement>(".orbit-picker-add")!.click();
    await settle();
    const offered = [...doc.querySelectorAll(".orbit-picker-list-group, .orbit-picker-list-option")]
      .map(one => one.getAttribute("role") === "presentation" ? one.textContent : one.getAttribute("data-opt"));
    if (kind !== undefined) {
      const option = doc.querySelector<HTMLElement>(`.orbit-picker-list-option[data-opt="${kind}"]`);
      if (!option) throw new Error(`the picker offers no kind "${kind}"`);
      option.click();
      await settle();
    }
    doc.querySelector<HTMLElement>(".orbit-popover .orbit-button[data-tone='main']")!.click();
    await settle();
    return { offered, question: applied[0], errors: env.errors };
  } finally {
    env.dispose();
  }
}
