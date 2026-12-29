import assert from "node:assert/strict";
import { test } from "node:test";
import { signal as preactSignal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import {
  checkBlocks, choiceFence, decisionFence, getBlock, orbitFence,
  type NotePlace,
} from "../../../src/contracts/component.ts";
import {
  createDecision, decisionLimits, decisionList, getDecision, keepDecisionDraft, listDecisions, reword, startVote, updateDecision, vote,
  type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { archivedPath } from "../../../src/contracts/document.ts";
import { offer, type Module, type Operation, type Options, type Screen } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { oldDecisionKey, readOldBlock } from "../../../src/modules/component/old.ts";
import { standing } from "../../../src/ui/shell/stands.ts";
import { screens, type Host, type Screens } from "../../../src/ui/host.ts";
import type { Ground } from "../../../src/ui/component.ts";
import { Life, type Win } from "../../../src/ui/life.ts";
import { fakeClock, fakeKeep } from "../../ui/fakes.ts";
import { Desk } from "../docmodel/desk.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Clock, hands } from "./fixture.ts";
import { only } from "../task/fixture.ts";

function domHost(lang: "zh" | "en" = "en") {
  const dom = createDom({ language: lang });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const reg = new Map<string, unknown>();
    mutable["customElements"] = { get: (n: string) => reg.get(n), define: (n: string, ctor: unknown) => { reg.set(n, ctor); } };
  }
  const frames = new Map<number, (t: number) => void>();
  let seq = 0;
  mutable["requestAnimationFrame"] = (fn: (t: number) => void) => { const id = ++seq; frames.set(id, fn); return id; };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  if (!mutable["ResizeObserver"]) {
    mutable["ResizeObserver"] = class { observe() {} unobserve() {} disconnect() {} };
  }
  if (!mutable["IntersectionObserver"]) {
    mutable["IntersectionObserver"] = class {
      #cb: (entries: readonly { isIntersecting: boolean }[]) => void;
      constructor(cb: (entries: readonly { isIntersecting: boolean }[]) => void) { this.#cb = cb; }
      observe() { this.#cb([{ isIntersecting: true }]); }
      unobserve() {}
      disconnect() {}
    };
  }
  const flushFrames = () => {
    for (let i = 0; i < 12 && frames.size > 0; i += 1) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(0);
    }
  };
  const clock = fakeClock(), keep = fakeKeep(), language = preactSignal<"zh" | "en">(lang);
  const errors: unknown[] = [];
  const around = { win: preactSignal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    hands: preactSignal({ form: "computer" as const, keyboard: "keys" as const }),
    keys: () => () => {},
    back: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...around, host, view: life };
  const dispose = () => { life.end(); dom.dispose?.(); };
  return { dom, win, ground, host, life, errors, language, flushFrames, dispose };
}

async function settle(world: Clock, flushFrames: () => void, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await world.run(world.now + 50);
    for (let j = 0; j < 4; j += 1) await new Promise(resolve => setTimeout(resolve, 0));
    flushFrames();
  }
}

async function openBench(workspace: "solo" | "team", lang: "zh" | "en" = "en", notes: Record<string, string> = {}) {
  const world = new Clock(88);
  const ui = domHost(lang);
  const pages = new MemoryPages();
  for (const [k, v] of Object.entries(notes)) pages.files.set(k, v);
  const agent = hands();
  let runningOrbit: Awaited<ReturnType<Desk["open"]>> | null = null;

  const uiScreens: Screens = {
    host: ui.host,
    here: ui.ground,
    again() {},
    lines: () => [],
    note: preactSignal(null),
    notes: {
      text: async path => pages.files.get(path) ?? null,
      picked: () => null,
      cursor: () => null,
      show: async () => "shown" as const,
    },
    pressed: () => runningOrbit ? runningOrbit.press() : undefined,
    stay: signal => runningOrbit!.stay(runningOrbit!.me, signal),
    open: async () => {},
  };

  const screenOffer = offer(screens, uiScreens);
  const extraModules: readonly Module[] = [
    ...modules.filter(m => m.of.id !== "docmodel" && m.of.id !== "document" && m.of.id !== agent.module.of.id),
    agent.module,
  ];
  class BenchDevice extends Desk {
    constructor() {
      super(world, pages, true, extraModules);
    }
    override setup() {
      const base = super.setup();
      return {
        ...base,
        me: workspace === "team" ? { person: "ann" } : { person: "me" },
        workspace: workspace === "team" ? { kind: "team" as const, name: "Press" } : { kind: "solo" as const, name: "Mine" },
        services: [...(base.services ?? []), screenOffer],
      };
    }
  }
  const device = new BenchDevice();
  const orbit = await device.open();
  runningOrbit = orbit;
  await world.finish(orbit.part("access").start());
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.part("docmodel").start());
  await world.finish(orbit.part("component").start());
  await world.finish(orbit.part("decision").start());
  await world.finish(orbit.part("tool").start());

  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(orbit.me.call(op, input, { press: orbit.press(), ...options }));

  const mountFence = async (opts: {
    readonly fence: "orbit" | "orbit-decision" | "orbit-choice";
    readonly text: string;
    readonly path: string;
    readonly excluded?: () => boolean;
  }) => {
    const gift = opts.fence === "orbit" ? orbitFence : opts.fence === "orbit-decision" ? decisionFence : choiceFence;
    let item: { readonly id: string; readonly code?: (text: string, screen: Screen, stay: ReturnType<typeof orbit.stay>) => void; load(): Promise<(text: string, screen: Screen, stay: ReturnType<typeof orbit.stay>) => void> } | undefined;
    const stopItems = orbit.me.items(gift.to, items => {
      const found = items.find(one => one.id === gift.id);
      if (found) item = found as unknown as typeof item;
    });
    stopItems();
    const draw = item!.code ?? await item!.load();
    const el = ui.win.document.createElement("div");
    ui.win.document.body.append(el);
    let currentPath = opts.path;
    const archivedFn = () => archivedPath(currentPath) || (opts.excluded?.() ?? false);
    const stands: NotePlace = {
      get path() { return currentPath; },
      around() {
        const raw = pages.files.get(currentPath);
        if (raw === undefined) return null;
        return { text: raw, from: 0, to: raw.split("\n").length - 1 };
      },
      archived: archivedFn,
      pressed(event) {
        if (archivedFn() || !event) return undefined;
        return { by: orbit.as(orbit.me.by, "note"), press: orbit.press() };
      },
    };
    const ending = new AbortController();
    const stay = orbit.stay(orbit.me, ending.signal);
    const screen: Screen & { readonly host?: Host } = {
      el,
      input: undefined,
      host: ui.host,
      signal: ending.signal,
      stands,
      pressed: () => undefined,
      title() {},
      close() {},
    };
    draw(opts.text, screen, stay);
    await settle(world, ui.flushFrames);
    return {
      el,
      setPath(next: string) {
        const prev = currentPath;
        currentPath = next;
        const content = pages.files.get(prev);
        if (content !== undefined) { pages.files.delete(prev); pages.files.set(next, content); }
      },
      unmount() { ending.abort(); el.remove(); },
    };
  };

  return { world, ui, orbit, pages, agent, call, mountFence };
}

test("old orbit-decision and orbit-choice fences parse valid UUIDs and keys and reject markup", { tags: ["component.old-blocks", "component.decision-block"] }, () => {
  const id = "7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4";
  assert.equal(oldDecisionKey(`{"id":"${id.toUpperCase()}"}`), `decision:${id}`);
  assert.deepEqual(readOldBlock("orbit-decision", `{"id":"${id.toUpperCase()}"}`), { block: `decision:\nid: decision:${id}` });
  assert.deepEqual(readOldBlock("orbit-choice", ` {"id": "${id}"} `), { block: `decision:\nid: decision:${id}` });
  assert.deepEqual(readOldBlock("orbit-decision", `{"id":"decision:${id}"}`), { block: `decision:\nid: decision:${id}` });
  assert.equal(readOldBlock("orbit-decision", '{"id":"<img>"}'), null);
  assert.equal(readOldBlock("orbit-choice", "not json"), null);
  assert.equal(readOldBlock("orbit-decision", `{"id":"${"a".repeat(1100)}"}`), null);
});

test("dev.23 orbit-decision and shared orbit blocks vote with wording check, withdraw, undo, refuse reworded questions, and never modify notes on open", { tags: ["component.decision-block", "component.old-blocks", "decision.card"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    const made = await bench.call(createDecision, {
      question: "Where should we print?",
      options: [{ words: "North Press" }, { words: "Lotus Press" }],
      voters: ["ada", "bob"],
    });
    const key = made.out.decisions[0]!;
    const rawId = key.slice("decision:".length);
    await bench.call(startVote, { decision: key });

    const notePath = "Notes/Print.md";
    const orbitBody = `decision: Where should we print?\nid: ${key}`;
    const oldBody = `{"id":"${rawId}"}`;
    const initialNote = `# Plan\n\n\`\`\`orbit\n${orbitBody}\n\`\`\`\n\n\`\`\`orbit-decision\n${oldBody}\n\`\`\`\n`;
    bench.pages.files.set(notePath, initialNote);

    const card = await bench.mountFence({ fence: "orbit", text: orbitBody, path: notePath });
    const oldCard = await bench.mountFence({ fence: "orbit-decision", text: oldBody, path: notePath });

    assert.equal(bench.pages.files.get(notePath), initialNote);
    assert.match(card.el.textContent ?? "", /Where should we print?/);
    assert.match(oldCard.el.textContent ?? "", /Where should we print?/);

    const radios = [...card.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    assert.equal(radios.length, 2);
    radios[0]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    let got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 1);
    assert.equal(got.poll!.ballots[0]!.voter, "ada");
    assert.deepEqual(got.poll!.ballots[0]!.options, [got.options[0]!.id]);
    assert.match(oldCard.el.textContent ?? "", /1 vote/);

    const toastUndo = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(toastUndo, "expected Undo button after voting");
    toastUndo.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 0);

    const oldRadios = [...oldCard.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    oldRadios[1]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 1);
    assert.deepEqual(got.poll!.ballots[0]!.options, [got.options[1]!.id]);

    const checkedOld = [...oldCard.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    checkedOld[1]!.click();
    await settle(bench.world, bench.ui.flushFrames);
    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 0);

    const staleWording = got.wording;
    await bench.call(reword, { decision: key, wording: staleWording, question: "Where should we print the second edition?" });
    const afterReword = (await bench.call(getDecision, { decision: key })).out;
    await assert.rejects(
      bench.call(vote, { decision: key, wording: staleWording, options: [got.options[0]!.id] }, { expect: afterReword.revision }),
      only("reworded"),
    );

    const agentCaller = bench.agent.open(bench.orbit.me);
    await assert.rejects(
      bench.world.finish(agentCaller.call(vote, { decision: key, wording: afterReword.wording, options: [got.options[0]!.id] }, { expect: afterReword.revision })),
      only("person-only"),
    );

    const checked = (await bench.call(checkBlocks, { file: notePath })).out;
    assert.equal(checked.blocks.length, 2);
    assert.deepEqual(checked.blocks[0]!.findings, []);
    assert.deepEqual(checked.blocks[1]!.findings, []);

    const frozen = (await bench.call(getBlock, { file: notePath, at: checked.blocks[1]!.at! })).out;
    assert.equal(frozen.kind, "decision");
    assert.match(frozen.markdown, /second edition/);
    assert.equal(bench.pages.files.get(notePath), initialNote);

    card.unmount();
    oldCard.unmount();
  } finally {
    bench.ui.dispose();
  }
});

test("Personal orbit-choice block settles solo decision with one press and Undo without voter chrome", { tags: ["component.decision-block", "component.old-blocks", "decision.card"] }, async () => {
  const bench = await openBench("solo", "zh");
  try {
    const made = await bench.call(createDecision, {
      question: "周末去哪里看鸟？",
      options: [{ words: "崇明东滩" }, { words: "南汇嘴" }],
    });
    const key = made.out.decisions[0]!;
    const rawId = key.slice("decision:".length);
    const notePath = "Notes/Birding.md";
    const choiceBody = `{"id":"${rawId}"}`;
    const noteText = `\`\`\`orbit-choice\n${choiceBody}\n\`\`\`\n`;
    bench.pages.files.set(notePath, noteText);

    const card = await bench.mountFence({ fence: "orbit-choice", text: choiceBody, path: notePath });
    assert.match(card.el.textContent ?? "", /周末去哪里看鸟？/);
    assert.doesNotMatch(card.el.textContent ?? "", /人已投票|票/);

    const buttons = [...card.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    assert.equal(buttons.length, 2);
    buttons[0]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    let got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.state, "decided");
    assert.deepEqual(got.outcome?.options, [got.options[0]!.id]);
    assert.match(card.el.textContent ?? "", /已决定/);

    const toastUndo = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(toastUndo, "expected Undo button after solo conclude");
    toastUndo.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.state, "open");
    assert.equal(got.outcome, null);

    card.unmount();
  } finally {
    bench.ui.dispose();
  }
});

test("archived copy shows only title and takes no press, archiving after draw refuses press as stale, and turned signal moves counting/unanswered out of open", { tags: ["decision.card", "component.decision-block"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    const closes = new Date(bench.world.now + 60_000).toISOString();
    const made = await bench.call(createDecision, {
      question: "Adopt single plugin?",
      options: [{ words: "Yes" }, { words: "Wait" }],
      voters: ["ada", "bob"],
      quorum: 2,
      closes,
    });
    const key = made.out.decisions[0]!;
    await bench.call(startVote, { decision: key });

    const body = `decision: Adopt single plugin?\nid: ${key}`;
    const livePath = "Projects/Plan.md";
    const archPath = "Archive/Plan.md";
    const md = `\`\`\`orbit\n${body}\n\`\`\`\n`;
    bench.pages.files.set(livePath, md);
    bench.pages.files.set(archPath, md);

    const liveCard = await bench.mountFence({ fence: "orbit", text: body, path: livePath });
    const archCard = await bench.mountFence({ fence: "orbit", text: body, path: archPath });

    assert.equal(archCard.el.querySelectorAll("button").length, 0);
    assert.match(archCard.el.textContent ?? "", /Adopt single plugin?/);
    assert.doesNotMatch(archCard.el.textContent ?? "", /Yes|Wait/);

    const door = standing(archCard.el, { getSectionInfo: () => null }, {
      path: () => archPath,
      excluded: () => false,
      orbit: () => bench.orbit,
      pressed: () => bench.orbit.press(),
    });
    assert.equal(door.archived(), true);
    assert.equal(door.pressed(new bench.ui.win.MouseEvent("click")), undefined);

    const liveButtons = [...liveCard.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    assert.equal(liveButtons.length, 2);
    liveCard.setPath("Archive/Moved.md");
    liveButtons[0]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    const afterStale = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(afterStale.poll!.ballots.length, 0);
    assert.equal(liveCard.el.querySelectorAll("button").length, 0);

    const freshPath = "Projects/Live.md";
    bench.pages.files.set(freshPath, md);
    const freshCard = await bench.mountFence({ fence: "orbit", text: body, path: freshPath });
    const freshButtons = [...freshCard.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    freshButtons[0]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    await bench.world.run(Date.parse(closes) + 1_000);
    await settle(bench.world, bench.ui.flushFrames);
    assert.equal(freshCard.el.querySelectorAll("[role=radio]").length, 0);
    assert.match(freshCard.el.textContent ?? "", /Counting|Extended|Vote ended|until/i);

    const listBody = "decisions: Open ones\nstatus: open";
    const listPath = "Projects/List.md";
    bench.pages.files.set(listPath, `\`\`\`orbit\n${listBody}\n\`\`\`\n`);
    const listCard = await bench.mountFence({ fence: "orbit", text: listBody, path: listPath });
    assert.match(listCard.el.textContent ?? "", /Adopt single plugin?/);

    liveCard.unmount();
    archCard.unmount();
    freshCard.unmount();
    listCard.unmount();
  } finally {
    bench.ui.dispose();
  }
});

test("decision background supports rich text up to 10,000 characters, searches cleanly, and rejects overflow", { tags: ["decision.background"] }, async () => {
  const bench = await openBench("solo", "en");
  try {
    const rich = `# Context\n\n- Limit: **budget**\n\n${"a".repeat(decisionLimits.words - 35)}`;
    assert.equal(rich.length <= decisionLimits.words, true);
    const made = await bench.call(createDecision, {
      question: "Pick paper weight?",
      options: [{ words: "120g" }, { words: "150g" }],
      background: rich,
    });
    const key = made.out.decisions[0]!;
    const got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.background, rich);

    const found = (await bench.call(listDecisions, { search: "budget" })).out;
    assert.equal(found.decisions.some(d => d.key === key), true);

    const updatedText = "Updated **markdown** background with [link](https://example.com)";
    await bench.call(updateDecision, { decision: key, set: { background: updatedText } });
    assert.equal((await bench.call(getDecision, { decision: key })).out.background, updatedText);

    await assert.rejects(
      bench.call(updateDecision, { decision: key, set: { background: "x".repeat(decisionLimits.words + 1) } }),
    );
  } finally {
    bench.ui.dispose();
  }
});

test("decision priority orders open decisions across all five steps and shows on note cards", { tags: ["decision.priority"] }, async () => {
  const bench = await openBench("solo", "en");
  try {
    const priorities = ["none", "low", "medium", "high", "urgent"] as const;
    const created: Record<string, DecisionKey> = {};
    for (const priority of priorities) {
      const res = await bench.call(createDecision, {
        question: `Question ${priority}`,
        options: [{ words: "A" }, { words: "B" }],
        priority,
      });
      created[priority] = res.out.decisions[0]!;
    }

    const listed = (await bench.call(listDecisions, { states: ["open"] })).out.decisions;
    assert.deepEqual(
      listed.map(d => d.priority),
      ["urgent", "high", "medium", "low", "none"],
    );

    await bench.call(updateDecision, { decision: created["none"]!, set: { priority: "urgent" } });
    assert.equal((await bench.call(getDecision, { decision: created["none"]! })).out.priority, "urgent");

    const body = `decision: Question urgent\nid: ${created["urgent"]}`;
    const notePath = "Notes/Priority.md";
    bench.pages.files.set(notePath, `\`\`\`orbit\n${body}\n\`\`\`\n`);
    const card = await bench.mountFence({ fence: "orbit", text: body, path: notePath });
    assert.match(card.el.textContent ?? "", /Urgent priority/);
    card.unmount();
  } finally {
    bench.ui.dispose();
  }
});

test("note vote Undo is isolated to the original actor and resulting ballot so voting elsewhere keeps the newer ballot intact", { tags: ["component.decision-block", "decision.card"] }, async () => {
  const bench = await openBench("team", "en");
  try {
    const made = await bench.call(createDecision, {
      question: "Pick ink colour?",
      options: [{ words: "Cobalt" }, { words: "Ochre" }],
      voters: ["ada", "bob"],
    });
    const key = made.out.decisions[0]!;
    await bench.call(startVote, { decision: key });

    const notePath = "Notes/Ink.md";
    const orbitBody = `decision: Pick ink colour?\nid: ${key}`;
    bench.pages.files.set(notePath, `\`\`\`orbit\n${orbitBody}\n\`\`\`\n`);

    const card = await bench.mountFence({ fence: "orbit", text: orbitBody, path: notePath });
    const radios = [...card.el.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    assert.equal(radios.length, 2);

    radios[0]!.click();
    await settle(bench.world, bench.ui.flushFrames);

    let got = (await bench.call(getDecision, { decision: key })).out;
    const optA = got.options[0]!.id;
    const optB = got.options[1]!.id;
    assert.equal(got.poll!.ballots.length, 1);
    assert.deepEqual(got.poll!.ballots[0]!.options, [optA]);

    const undoA = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(undoA, "expected Undo button after voting A in note");

    await bench.call(vote, { decision: key, wording: got.wording, options: [optB] }, { expect: got.revision });
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 1);
    assert.deepEqual(got.poll!.ballots[0]!.options, [optB]);

    undoA.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 1, "stale Undo from vote A must not withdraw newer ballot B");
    assert.deepEqual(got.poll!.ballots[0]!.options, [optB], "newer ballot B must stay intact");

    const withdrawBtn = [...card.el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Withdraw"));
    assert.ok(withdrawBtn, "expected Withdraw vote button");
    withdrawBtn.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 0);

    const undoWithdraw = bench.ui.win.document.querySelector<HTMLButtonElement>(".orbit-toast button");
    assert.ok(undoWithdraw, "expected Undo button after withdrawing vote");

    await bench.call(vote, { decision: key, wording: got.wording, options: [optA] }, { expect: got.revision });
    await settle(bench.world, bench.ui.flushFrames);

    undoWithdraw.click();
    await settle(bench.world, bench.ui.flushFrames);

    got = (await bench.call(getDecision, { decision: key })).out;
    assert.equal(got.poll!.ballots.length, 1);
    assert.deepEqual(got.poll!.ballots[0]!.options, [optA], "stale Undo from Withdraw must not overwrite newer ballot A");

    card.unmount();
  } finally {
    bench.ui.dispose();
  }
});

test("decision.list keeps Trash in More, reopens trash look as current, returns on Escape or Back, and shows drafts live without calling agent:never list-drafts", { tags: ["decision.unsaved"] }, async () => {
  const bench = await openBench("solo", "en");
  try {
    await bench.call(keepDecisionDraft, {
      question: "Draft banner check",
      options: ["Yes", "No"],
      background: "Draft background text",
    });

    let viewDraw: ((screen: Screen, stay: ReturnType<typeof bench.orbit.stay>) => void) | undefined;
    let viewItem: { readonly id: string; readonly code?: typeof viewDraw; load(): Promise<NonNullable<typeof viewDraw>> } | undefined;
    const stop = bench.orbit.me.items(decisionList.to, items => {
      const found = items.find(one => one.id === decisionList.id);
      if (found) viewItem = found as unknown as typeof viewItem;
    });
    stop();
    viewDraw = viewItem!.code ?? await viewItem!.load();

    const el = bench.ui.win.document.createElement("div");
    bench.ui.win.document.body.append(el);
    const ending = new AbortController();
    const keptLooks: unknown[] = [];
    const screen: Screen & { readonly host?: Host } = {
      el,
      input: undefined,
      look: { tab: "trash" },
      keep: value => { keptLooks.push(value); },
      host: bench.ui.host,
      signal: ending.signal,
      pressed: () => bench.orbit.press(),
      title() {},
      close() {},
    };
    viewDraw(screen, bench.orbit.stay(bench.orbit.me, ending.signal));
    await settle(bench.world, bench.ui.flushFrames);

    assert.equal(bench.ui.errors.length, 0, `expected zero UI errors: ${bench.ui.errors.map(String).join("; ")}`);
    assert.match(el.textContent ?? "", /Draft banner check/, "draft banner renders from live collection");
    assert.equal(el.querySelectorAll(".orbit-alert-bar").length, 1, "at most one AlertBar in news");

    const viewTabs = [...el.querySelectorAll<HTMLElement>("[role=tab], [role=radio]")].map(n => n.textContent?.trim() ?? "");
    assert.deepEqual(viewTabs, ["Current", "Archive"], "views contain only Current and Archive");

    const moreBtn = el.querySelector<HTMLButtonElement>(".orbit-page-more button");
    assert.ok(moreBtn, "expected More button");
    moreBtn.click();
    await settle(bench.world, bench.ui.flushFrames);

    const trashItem = [...bench.ui.win.document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(n => n.textContent?.includes("Trash"));
    assert.ok(trashItem, "expected Trash in More menu");
    trashItem.click();
    await settle(bench.world, bench.ui.flushFrames);

    assert.match(el.textContent ?? "", /Back to decisions/, "Trash view shows Back to decisions act");
    assert.equal(el.querySelectorAll("[role=tab], [role=radio]").length, 0, "Trash view hides views selector");

    el.dispatchEvent(new bench.ui.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle(bench.world, bench.ui.flushFrames);

    assert.match(el.textContent ?? "", /New decision/, "Escape returns from Trash to Decisions");
    assert.deepEqual(
      [...el.querySelectorAll<HTMLElement>("[role=tab], [role=radio]")].map(n => n.textContent?.trim() ?? ""),
      ["Current", "Archive"],
    );

    ending.abort();
    el.remove();
  } finally {
    bench.ui.dispose();
  }
});
