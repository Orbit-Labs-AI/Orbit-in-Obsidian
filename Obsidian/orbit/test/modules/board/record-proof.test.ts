import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import type { BoardView } from "../../../src/contracts/board.ts";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { proofStandIn, type ProofStandInAnswer } from "../../../src/shared/record-proof.ts";
import { isMakerStamp, proofWho } from "../../../src/modules/board/proof.ts";
import type { Wrote } from "../../../src/shared/held.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { mayChange } from "../../../src/modules/board/views.ts";
import { data, reading } from "./world.ts";

declare const board: {
  readonly errors: string[];
  get(id: string): { title: string } | null;
  show(input?: object): Promise<void>;
  make(input: object): Promise<TaskKey>;
  acts(key: TaskKey): readonly string[];
  setProof(answer: unknown, fallback?: string): void;
};

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (await screen.run(fn, ...all).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({ body: document.body.innerText.slice(0, 400), errors: board.errors?.slice(0, 3) })).catch(String))}`);
}

async function openBoard(t: TestContext) {
  const ask = new URLSearchParams({ data: "none", lang: "en", team: "" });
  const screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(1280, 900);
  await until(screen, "board rendered", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"));
  return screen;
}


describe("board record proof in Chrome", { concurrency: 1 }, () => {
  test("an unsigned task shows one quiet sign behind the asked-by name and beside the trailing facts, never before the title; proven, pre-team and earlier-Orbit tasks show none", async t => {
    const screen = await openBoard(t);
    const proven = await screen.run(() => board.make({ title: "Proven control" }));
    const unsigned = await screen.run(() => board.make({ title: "Unsigned row" }));
    const beforeTeam = await screen.run(() => board.make({ title: "Before team row" }));
    const old = await screen.run(() => board.make({ title: "Earlier Orbit row" }));
    await screen.run(({ proven, unsigned, beforeTeam, old }: { proven: string; unsigned: string; beforeTeam: string; old: string }) => {
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of board.acts(unsigned as TaskKey)) answers[act] = { state: "unproven", why: "unsigned" };
      for (const act of board.acts(beforeTeam as TaskKey)) answers[act] = { state: "proven", why: "before-team", person: "林澈" };
      for (const act of board.acts(old as TaskKey)) answers[act] = { state: "unproven", why: "old" };
      board.setProof(answers, "proven");
      return void proven;
    }, { proven, unsigned, beforeTeam, old });

    await screen.run(() => board.show({ view: { layout: "list", group: null, levels: false, fields: ["askedBy"] } }));
    await until(screen, "rows with asked-by", () => document.querySelectorAll(".orbit-list-line[data-kind='row']").length >= 4);
    await screen.rest(120);

    const withAsked = await screen.run(({ proven, unsigned, beforeTeam, old }: { proven: string; unsigned: string; beforeTeam: string; old: string }) => {
      const rowOf = (key: string) => `[data-id="${key}"]`;
      const count = (key: string) => document.querySelectorAll(`${rowOf(key)} .orbit-proof-mark`).length;
      const row = document.querySelector<HTMLElement>(rowOf(unsigned));
      const title = row?.querySelector<HTMLElement>(".orbit-list-words") ?? null;
      const mark = row?.querySelector<HTMLElement>("[data-fact='askedBy'] .orbit-proof-mark") ?? null;
      const order = title && mark ? Boolean(title.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
      return {
        titles: [unsigned, proven, beforeTeam, old].map(key => document.querySelector<HTMLElement>(`${rowOf(key)} .orbit-list-words`)?.textContent?.trim() ?? null),
        marks: [unsigned, proven, beforeTeam, old].map(count),
        askedCell: row?.querySelector<HTMLElement>("[data-fact='askedBy']")?.textContent?.trim() ?? null,
        inAskedCell: Boolean(mark),
        titleBeforeMark: order,
      };
    }, { proven, unsigned, beforeTeam, old });
    deepStrictEqual(withAsked.titles, ["Unsigned row", "Proven control", "Before team row", "Earlier Orbit row"]);
    deepStrictEqual(withAsked.marks, [1, 0, 0, 0]);
    ok(withAsked.inAskedCell, `expected the sign in the asked-by cell: ${withAsked.askedCell}`);
    strictEqual(withAsked.titleBeforeMark, true, "the title comes before the sign");

    await screen.run(() => board.show({ view: { layout: "list", group: null, levels: false, fields: ["due"] } }));
    await until(screen, "rows without asked-by", () => document.querySelectorAll(".orbit-list-line[data-kind='row']").length >= 4);
    await screen.rest(120);
    const withoutAsked = await screen.run(({ proven, unsigned, beforeTeam, old }: { proven: string; unsigned: string; beforeTeam: string; old: string }) => {
      const rowOf = (key: string) => `[data-id="${key}"]`;
      const count = (key: string) => document.querySelectorAll(`${rowOf(key)} .orbit-proof-mark`).length;
      const row = document.querySelector<HTMLElement>(rowOf(unsigned));
      const title = row?.querySelector<HTMLElement>(".orbit-list-words") ?? null;
      const mark = row?.querySelector<HTMLElement>(".orbit-list-after .orbit-proof-mark") ?? null;
      return {
        marks: [unsigned, proven, beforeTeam, old].map(count),
        inAfter: Boolean(mark),
        titleBeforeMark: Boolean(title && mark && title.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING),
      };
    }, { proven, unsigned, beforeTeam, old });
    deepStrictEqual(withoutAsked.marks, [1, 0, 0, 0]);
    strictEqual(withoutAsked.inAfter, true, "the sign stands in the trailing facts without an asked-by column");
    strictEqual(withoutAsked.titleBeforeMark, true, "the trailing sign stays after the title");
  });
});

test("an unproven foreign author is not resolved in board rows, while a proven one is", () => {
  const from = data("ugly"), base = reading(from);
  const asking = { ...base.asking, device: "another-device", identity: { proof: proofStandIn("unproven") } };
  const hidden = new Tasks(base.rows, asking);
  ok(hidden.items.length > 0);
  for (const item of hidden.items) {
    strictEqual(item.askedBy, null);
    strictEqual(item.acceptor, null);
    strictEqual(item.assignees.length, 0);
  }
  const shown = new Tasks(base.rows, { ...base.asking, device: "another-device", identity: { proof: proofStandIn("proven") } });
  ok(shown.items.some(item => item.askedBy !== null));
});

test("a saved view made by an unproven name is neither changed nor deleted, while a proven one is, even from the same device", () => {
  const made = (device: string) => ({ view: "board-view:1", name: "Mine", shared: false, $: { revision: "r", private: false, made: { act: "a", n: 1, by: { person: "alice" }, device }, last: { act: "a", n: 1, by: { person: "alice" }, device } } });
  const by = { person: "alice" };
  const view = made("phone") as never;
  strictEqual(mayChange(view, by, { workspace: "team", me: "alice", device: "mac", identity: { proof: proofStandIn("unproven") } }), false);
  strictEqual(mayChange(view, by, { workspace: "team", me: "alice", device: "mac", identity: { proof: proofStandIn("proven") } }), true);
  const own = made("mac") as never;
  strictEqual(mayChange(own, by, { workspace: "team", me: "alice", device: "mac", identity: { proof: proofStandIn("unproven") } }), false);
  strictEqual(mayChange(own, by, { workspace: "team", me: "alice", device: "mac", identity: { proof: proofStandIn("proven") } }), true);
});

test("proofWho and isMakerStamp credit no unproven or mismatched stamp on my own device and person", () => {
  const spoof: Wrote = { act: "a.spoof", device: "mac", by: { person: "alice" } };
  const unproven = { proof: proofStandIn("unproven") };
  const mismatch = { proof: proofStandIn({ state: "unproven", why: "mismatch" }) };
  const proven = { proof: proofStandIn("proven") };
  strictEqual(isMakerStamp(spoof, "team", unproven), false);
  strictEqual(isMakerStamp(spoof, "team", mismatch), false);
  strictEqual(isMakerStamp(spoof, "team", proven), true);
  strictEqual(proofWho("team", "alice", "mac", unproven)("alice", spoof), null);
  strictEqual(proofWho("team", "alice", "mac", mismatch)("alice", spoof), null);
  strictEqual(proofWho("team", "alice", "mac", proven)("alice", spoof), "alice");
  strictEqual(isMakerStamp(spoof, "team", null), false);
  strictEqual(proofWho("team", "alice", "mac", null)("alice", spoof), null);
});

test("a forged bad-signature act naming a colleague is not resolved in board rows", () => {
  const from = data("ugly"), base = reading(from);
  const asking = { ...base.asking, device: "attacker", identity: { proof: proofStandIn({ state: "unproven", why: "mismatch" }) } };
  const hidden = new Tasks(base.rows, asking);
  ok(hidden.items.length > 0);
  for (const item of hidden.items) {
    strictEqual(item.askedBy, null);
    strictEqual(item.acceptor, null);
    strictEqual(item.assignees.length, 0);
  }
});
