import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

type Spec = { readonly dialog?: boolean; readonly width: number | null; readonly solo: boolean; readonly rows: readonly Record<string, unknown>[]; readonly prs: readonly Record<string, unknown>[] };
type Part = { readonly end: boolean; readonly text: string; readonly right: number };
type Line = { readonly id: string; readonly top: number; readonly text: string; readonly parts: readonly string[]; readonly cells: readonly { readonly fact: string; readonly text: string; readonly right: number }[]; readonly under: readonly Part[] };
type Drawn = {
  readonly loads: number;
  readonly lines: readonly Line[];
  readonly headings: readonly { readonly text: string; readonly top: number; readonly counts: string }[];
  readonly lists: readonly number[];
  readonly back: { readonly unfolding: boolean; readonly arrow: boolean; readonly text: string; readonly height: number; readonly trailing: number } | null;
  readonly day: string;
  readonly waiting: string;
};

const NOW = "2026-12-29T10:00:00.000Z";
const row = (n: number, turn: readonly string[]) => ({
  review: `review:r${n}`, file: `file:f${n}`, path: `Docs/Note ${n}.md`, title: `Note ${n}`, fileState: "here", state: "waiting", round: 1, version: "v1",
  approvedVersion: null, reason: "", note: "", waiting: true, since: NOW, others: [], askedBy: { person: "u:bob", agent: null },
  people: [], turn, enough: "one", due: null, can: [], revision: "rev1",
});
const PR = { entry: "forge:pr:orbit/app#42", kind: "review", item: "pr:orbit/app#42", title: "Fix sync edge case", where: "orbit/app#42", since: "2026-12-28T12:00:00.000Z" };

/** Draws the pane list on the bench of the gallery and tells what a person would see of it. */
async function draw(spec: Spec): Promise<Drawn> {
  const load = (p: string): Promise<any> => import(p);
  const [{ drawReviewPaneList, openWaitingOperation, createPaneController }, { formatDay }, { localDay }, { reviewStates }] = await Promise.all([
    load("/src/modules/review/panes.ts"), load("/src/ui/index.ts"), load("/src/shared/day.ts"), load("/src/contracts/review.ts"),
  ]);
  const orbit = (window as any).orbit, now = Date.parse("2026-12-29T10:00:00.000Z"), today = localDay(now);
  let loads = 0;
  const reads = {
    async register() {
      // Only one read may complete: a redraw loop would otherwise starve the browser.
      if (++loads > 1 && spec.dialog) await new Promise<void>(done => orbit.host.life.own(done));
      return {};
    },
    known: () => spec.rows,
  };
  const names = { of: () => ({ zh: "Bob", en: "Bob" }) };
  const stay = {
    workspace: { kind: spec.solo ? "solo" : "team" }, me: "u:alice", signal: { aborted: false },
    say: (words: { zh?: string; readonly 0?: string }) => words.zh ?? words[0]!, may: () => ({ yes: true }), call: async () => ({ out: { entries: spec.prs } }),
    live: () => () => {}, settings: () => () => {}, rights: () => () => {}, items: () => () => {}, on: () => () => {},
  };
  const Stand = orbit.component({ id: "bench-panes", name: ["台", "Stand"], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, (own: any) => {
    const pane = drawReviewPaneList({ now: () => now }, reads, names, stay, {}, own.life, own.ground, { firstPane: true, onExit: () => {} });
    return () => pane();
  });
  (window as any).panesMount?.end();
  orbit.clear();
  if (spec.dialog) {
    const host = orbit.host, ui = { host, here: host.home, stay: (signal: AbortSignal) => ({ ...stay, signal }) };
    const context = { now: () => now, signal: host.life.signal, use: () => ui };
    await openWaitingOperation(context, reads, names, createPaneController()).openWaiting({}, { by: {} });
  } else {
    (window as any).panesMount = orbit.mount(orbit.host, orbit.box("panes", spec.width ? `width:${spec.width}px;height:600px` : "height:600px"), () => orbit.h(Stand, {}));
  }
  const box: Element = spec.dialog ? orbit.inFront(orbit.host.home)[0] : document.querySelector("#panes")!;
  const want = spec.rows.length + spec.prs.length;
  for (let turn = 0; turn < 100 && box.querySelectorAll("[role=row][data-id]").length < want; turn += 1) {
    if (spec.dialog && loads > 1) break;
    await new Promise(done => setTimeout(done, 20));
  }
  await new Promise(done => requestAnimationFrame(() => setTimeout(done, 60)));
  const head = box.querySelector(".orbit-action-row"), back = head?.firstElementChild ?? null, arrow = orbit.host.icon("arrow-left");
  return {
    loads,
    lines: [...box.querySelectorAll("[role=row][data-id]")].map(line => ({
      id: (line as HTMLElement).dataset.id!, top: line.getBoundingClientRect().top, text: line.textContent ?? "", parts: [...line.querySelectorAll(".orbit-list-after, .orbit-list-under > *")].map(part => part.textContent ?? ""),
      cells: [...line.querySelectorAll(":scope > .orbit-list-cell")].map(cell => ({ fact: (cell as HTMLElement).dataset.fact!, text: cell.textContent ?? "", right: cell.getBoundingClientRect().right })),
      under: [...line.querySelectorAll(":scope > .orbit-list-under > *")].map(part => ({ end: part.hasAttribute("data-end"), text: part.textContent ?? "", right: part.getBoundingClientRect().right })),
    })),
    headings: [...box.querySelectorAll(".orbit-list-heading")].map(one => ({ text: one.textContent ?? "", top: one.getBoundingClientRect().top, counts: one.parentElement?.querySelector(".orbit-list-counts")?.textContent ?? "" })),
    lists: [...box.querySelectorAll("[role=treegrid]")].map(one => one.getBoundingClientRect().top),
    back: back ? {
      unfolding: back.tagName === "BUTTON" && back.classList.contains("orbit-unfolding-action"),
      arrow: back.querySelector("svg")?.innerHTML === arrow.innerHTML,
      text: back.textContent ?? "", height: back.getBoundingClientRect().height,
      trailing: box.querySelectorAll(".orbit-action-row-end, .orbit-action-row .orbit-button").length,
    } : null,
    day: formatDay(localDay(Date.parse((spec.rows[0]?.since as string | undefined) ?? "2026-12-29T10:00:00.000Z")), "zh", { base: today, relative: true }),
    waiting: reviewStates.waiting.zh,
  };
}

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>, screen: Screen;
before(async () => {
  [files, chrome] = await Promise.all([serve(), openChrome()]);
  screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare&lang=zh`);
  for (let turn = 0; turn < 100; turn += 1) {
    if (await screen.run(() => "orbit" in window)) break;
    await new Promise(done => setTimeout(done, 50));
  }
});
after(async () => { await screen?.close().catch(() => {}); await chrome?.close().catch(() => {}); files?.close(); });

describe("the list of notes under review in a pane", () => {
  test("review.open-list keeps the loaded notes instead of starting another read on every dialog redraw", { tags: ["review.explorer-list"] }, async () => {
    await screen.size(1100, 800);
    const rows = [
      { ...row(1, []), path: "Guide.md", title: "Guide" },
      { ...row(2, []), path: "手册/方法.md", title: "方法" },
    ];
    const dialog = await screen.run(draw, { dialog: true, width: null, solo: true, rows, prs: [] });
    assert.equal(dialog.loads, 1);
    assert.deepEqual(dialog.lines.map(line => line.id).sort(), rows.map(note => note.review));
    await screen.key("Escape");
    assert.equal(await screen.run(() => {
      const orbit = (window as any).orbit;
      return orbit.inFront(orbit.host.home).length;
    }), 0);
  });

  test("the day ends the line at 1100 and stands first under the name at 360, and only what waits for me is said", { tags: ["review.explorer-list"] }, async () => {
    const team = { solo: false, rows: [row(1, ["u:alice"]), row(2, ["u:carol"])], prs: [] };
    await screen.size(1100, 800);
    const wide = await screen.run(draw, { ...team, width: 592 });
    for (const line of wide.lines) {
      assert.deepEqual(line.cells.slice(-2).map(cell => cell.fact), ["folder", "when"], line.id);
      assert.ok(line.cells.at(-1)!.text.includes(wide.day), line.cells.at(-1)!.text);
      assert.ok(line.cells.at(-1)!.right >= line.cells.at(-2)!.right, "the day is the right edge");
    }
    const alone = await screen.run(draw, { ...team, solo: true, width: 592 });
    assert.deepEqual(alone.lines[0]!.cells.map(cell => cell.fact), ["folder", "when"]);
    assert.match(alone.lines[0]!.text, /等待你核对/);

    await screen.size(360, 800, true);
    const narrow = await screen.run(draw, { ...team, width: null });
    const [mine, other] = narrow.lines;
    assert.equal(mine!.cells.length, 0);
    assert.deepEqual(mine!.under.map(part => part.end), [true, false], mine!.text);
    assert.match(mine!.under[1]!.text, /等你审阅/);
    assert.ok(mine!.under[0]!.text.endsWith(narrow.day), mine!.under[0]!.text);
    assert.deepEqual(other!.under.map(part => part.end), [true, false], other!.text);
    assert.match(other!.under[1]!.text, /Docs/);
    assert.ok(other!.under[0]!.text.endsWith(narrow.day), other!.under[0]!.text);
    assert.equal(new Set(narrow.lines.map(line => line.under[0]!.right.toFixed(1))).size, 1, "the days stand first, one below the other");
    assert.ok([...wide.lines, ...narrow.lines].every(line => !line.parts.some(part => part.includes(narrow.waiting))), "the state is said by its sign alone");
  });

  test("the heading of pull requests stands only when both lists have rows, and the way back stands first in the head", { tags: ["review.pull-requests"] }, async () => {
    const both = { solo: false, rows: [row(1, ["u:alice"])], prs: [PR] };
    await screen.size(360, 800, true);
    const all = await screen.run(draw, { ...both, width: null });
    assert.deepEqual(all.headings.map(one => [one.text, one.counts]), [["等待你审阅的拉取请求", "1"]]);
    assert.equal(all.lists.length, 2);
    assert.ok(all.headings[0]!.top < all.lines.find(line => line.id.startsWith("forge:"))!.top, "the heading stands above the pull requests");
    assert.deepEqual(all.back && [all.back.unfolding, all.back.arrow, all.back.trailing], [true, true, 0]);
    assert.match(all.back!.text, /返回文件列表/);
    assert.ok(all.back!.height >= 44, `under a finger the way back is ${all.back!.height} px`);

    const prsOnly = await screen.run(draw, { ...both, rows: [], width: null });
    assert.deepEqual(prsOnly.headings, []);
    assert.deepEqual([prsOnly.lists.length, prsOnly.lines.length], [1, 1]);
    const notesOnly = await screen.run(draw, { ...both, prs: [], width: null });
    assert.deepEqual(notesOnly.headings, []);
    assert.equal(notesOnly.lists.length, 1);
  });
});
