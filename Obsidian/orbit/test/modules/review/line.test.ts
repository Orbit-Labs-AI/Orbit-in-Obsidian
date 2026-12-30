import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { ReviewCheckOutput } from "../../../src/contracts/review.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

type Drawn = {
  readonly wrong: readonly string[];
  readonly acts: number;
  readonly narrow: boolean;
  readonly text: string;
  readonly parts: readonly { readonly what: string; readonly least: string; readonly width: number }[];
};

const stands = (more: Partial<ReviewCheckOutput>): ReviewCheckOutput => ({
  exists: true, approved: false, review: "review:plan", file: "file:plan", path: "Notes/Plan.md", title: "Plan", fileState: "here", state: "waiting", round: 1,
  currentVersion: "v1", approvedVersion: null, reason: "", note: "The rollout is drafted.", waiting: true, since: null, holding: null, others: [],
  askedBy: { person: "me", agent: "alphaino" }, people: [], turn: ["me"], enough: "one", due: null, rule: "legacy-single-verdict", seats: [], can: ["approve", "send-back", "give-back"],
  answered: null, revision: "r1" as ReviewCheckOutput["revision"], ...more,
});
const asked = stands({});
const sentBack = stands({ state: "sent-back", reason: "Add the way back, and say who does it, and when it is due, and where the old tag is kept.", can: ["revise"], turn: [], waiting: false });
const changed = stands({ state: "changed", approved: true, approvedVersion: "v0", currentVersion: "v2", answered: "v0", changedProperties: ["title"], onlyProperties: true, can: ["approve"], waiting: false });

/** The line above a note, drawn by the code that draws it in Obsidian with the styles it has there, in a pane as wide as asked. */
async function draw(out: ReviewCheckOutput, width: number, asker = "AlphainO"): Promise<Drawn> {
  const load = (p: string): Promise<any> => import(p);
  const { attachReviewLine } = await load("/src/modules/review/line.ts");
  const orbit = (window as any).orbit;
  orbit.line?.end();
  document.querySelector("#line")?.remove();
  const context: any = { signal: new AbortController().signal, me: "me", device: "d1", workspace: { kind: "solo", name: "Solo" }, now: () => Date.parse("2026-12-29T10:00:00.000Z"), items: () => () => {}, defer: () => {}, use: () => ({}) };
  const stay: any = {
    me: "me", workspace: context.workspace, signal: context.signal,
    settings: () => () => {}, live: () => () => {}, rights: () => () => {}, items: () => () => {}, on: () => () => {},
    may: () => ({ yes: true }), say: (words: { en: string }) => words.en, get: () => undefined, all: () => [], call: async () => ({ out }),
  };
  let setup: any;
  const ui: any = { stay: () => stay, noteTop: (line: any) => { setup = line; return () => {}; }, pressed: () => undefined, notes: { text: async () => null } };
  const reads: any = { versions: { affected: () => true }, register: async () => undefined, remarks: () => [] };
  const names: any = { of: () => ({ zh: asker, en: asker }) };
  attachReviewLine(context, ui, reads, names);
  const Stand = orbit.component({ id: "bench-line", name: ["台", "Stand"], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, (own: any) => {
    const line = setup(orbit.state("Notes/Plan.md"), own.ground, own.life);
    return () => line();
  });
  const pane = orbit.box("line", `width:${width}px`);
  pane.className = "orbit orbit-note-top";
  orbit.line = orbit.mount(orbit.host, pane, () => orbit.h(Stand, {}));
  for (let turn = 0; turn < 100 && !pane.querySelector(".orbit-action-row .orbit-button"); turn += 1) await new Promise(done => setTimeout(done, 20));
  await new Promise(done => requestAnimationFrame(() => setTimeout(done, 60)));
  const all = pane.querySelector("orbit-root") as HTMLElement, { left, right } = all.getBoundingClientRect();
  const wrong = [...all.querySelectorAll<HTMLElement>(".orbit-button, .orbit-unfolding-action")].flatMap(one => {
    const box = one.getBoundingClientRect(), out = Math.max(box.right - right, left - box.left, one.matches(".orbit-button") ? one.scrollWidth - one.clientWidth : 0);
    return box.width && out > 1 ? [`${one.className}: ${Math.round(out)}`] : [];
  });
  return {
    wrong, acts: [...all.querySelectorAll<HTMLElement>(".orbit-action-row button")].filter(one => one.getClientRects().length).length,
    narrow: pane.hasAttribute("data-orbit-narrow"), text: all.innerText.replace(/\s+/g, " "),
    parts: [...all.querySelectorAll<HTMLElement>(".orbit-action-row > *")].map(one => ({ what: one.className, least: getComputedStyle(one).minInlineSize, width: Math.round(one.getBoundingClientRect().width) })),
  };
}

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>, screen: Screen;
before(async () => {
  [files, chrome] = await Promise.all([serve(), openChrome()]);
  screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare&lang=en`);
  for (let turn = 0; turn < 100; turn += 1) {
    if (await screen.run(() => "orbit" in window)) break;
    await new Promise(done => setTimeout(done, 50));
  }
});
after(async () => { await screen?.close().catch(() => {}); await chrome?.close().catch(() => {}); files?.close(); });

describe("the line above a note under review", () => {
  test("a long requester yields to the request before the note switches to its phone layout", { tags: ["review.line"] }, async () => {
    await screen.size(1140, 800);
    const asker = "AlphainO Shorebird Handbook Proofreader", note = "Cover paper and all three winter plumage captions need a final check.";
    for (const width of [700, 768]) {
      const line = await screen.run(draw, stands({ note }), width, asker);
      assert.equal(line.narrow, false);
      assert.match(line.text, /Waiting for you/);
      assert.ok(line.text.includes(note));
      assert.ok(await screen.run(() => {
        const item = document.querySelector<HTMLElement>("#line .orbit-item-link")!;
        return item.getBoundingClientRect().width > 240;
      }));
    }
    await screen.move(await screen.at("#line .orbit-tooltip"));
    await screen.rest(520);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer[data-kind=hint]")?.textContent ?? ""), /Shorebird Handbook Proofreader asks you to review/);
    await screen.run(() => { document.querySelector<HTMLElement>("#line")!.style.width = "1100px"; });
    await screen.rest(90);
    assert.match(await screen.run(() => document.querySelector<HTMLElement>("#line")!.innerText), /Shorebird Handbook Proofreader asks you to review/);
  });

  test("keeps its acts inside the pane at every width, whatever the line says beside them", { tags: ["review.line"] }, async () => {
    await screen.size(1140, 800);
    for (const [name, out] of [["asked", asked], ["sent back", sentBack], ["changed", changed]] as const) {
      for (const width of [1100, 760, 560, 390]) {
        const drawn = await screen.run(draw, out, width);
        assert.deepEqual(drawn.wrong, [], `${name} at ${width}: ${JSON.stringify(drawn.parts)}`);
        assert.ok(drawn.acts <= 2, `${name} at ${width}: ${drawn.acts} acts at once`);
        assert.equal(drawn.narrow, width < 560, `${name} at ${width}`);
      }
    }
    const first = await screen.run(draw, asked, 1100);
    assert.match(first.text, /asks you to review this\./);
    assert.match(first.text, /The rollout is drafted\./);
  });
});
