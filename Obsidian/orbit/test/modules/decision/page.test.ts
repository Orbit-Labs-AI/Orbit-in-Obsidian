import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import type { DecisionKey } from "../../../src/contracts/decision.ts";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import { TooLate } from "../../kit/timing.ts";
import type { Bench } from "./page/page.ts";

declare const votes: Bench;
let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });

import { PAPER } from "./page/paper.ts";
const text = () => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText;
/** Every answer as it can be read: its state, words, count and names. */
const answers = () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-answers-answer")].map(one => {
  const press = one.querySelector<HTMLElement>("button.orbit-answers-press"), part = (name: string) => one.querySelector<HTMLElement>(`.orbit-answers-${name}`)?.innerText ?? "";
  return [press ? press.ariaDisabled ? "out" : press.ariaChecked === "true" ? "on" : "off" : one.hasAttribute("data-won") ? "won" : "shown", one.querySelector(".orbit-answers-words")!.firstChild!.textContent, part("count"), part("line") || part("names")].join("|");
});

interface Hands {
  readonly screen: Screen;
  until<A extends unknown[]>(test: (...all: A) => boolean, ...all: A): Promise<void>;
  open(item: DecisionKey): Promise<void>;
  press(words: string, which?: number): Promise<void>;
  answer(at: number): Promise<void>;
  shows(words: string): Promise<void>;
  heard(words: string): Promise<void>;
  read(): Promise<string[]>;
  picture(name: string): Promise<void>;
}
async function use(t: TestContext, work: (one: Hands) => Promise<void>, { query = "&team", language = "en", width = 1100, height = 860, touch = false } = {}) {
  const screen = await chrome.page(`${files.url}/test/modules/decision/page/index.html?lang=${language}${query}`);
  t.after(() => screen.close());
  await screen.size(width, height, touch);
  const until: Hands["until"] = async (test, ...all) => {
    for (let turn = 0; turn < 150; turn += 1) {
      try {
        if (await screen.run(test, ...all)) return;
      } catch (error) {
        if (error instanceof TooLate || turn === 149) throw error;
      }
      await new Promise(done => setTimeout(done, 40));
    }
    throw new Error(`never: ${test} ${JSON.stringify(all)}\n${await screen.run(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 420))}\n${JSON.stringify(await screen.run(() => votes.errors.map(String)).catch(() => []))}\n${chrome.logs.join("\n").slice(-1500)}`);
  };
  await until(() => "votes" in window);
  const spot = (words: string, which: number) => {
    const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option]")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible");
    const heard = (one: HTMLElement) => { const copy = one.cloneNode(true) as HTMLElement; for (const mute of copy.querySelectorAll('[aria-hidden="true"]')) mute.remove(); return copy.textContent!.trim(); };
    const found = all.filter(one => [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent!.trim(), heard(one)].some(name => name === words)).at(which);
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = found.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  await work({
    screen, until,
    async open(item) { await screen.run((item: DecisionKey) => votes.open(item).then(() => null), item); await until(() => { const dialog = document.querySelector(".orbit-dialog"); return dialog !== null && getComputedStyle(dialog).visibility === "visible" && document.querySelector(".orbit-answers, .orbit-dialog input") !== null; }); await screen.rest(60); },
    async press(words, which = -1) { await until((words: string, which: number, spot: string) => (0, eval)(`(${spot})`)(words, which) !== null, words, which, String(spot)); await screen.click((await screen.run(spot, words, which))!); await screen.rest(60); },
    async answer(at) { await screen.click(await screen.at(".orbit-dialog button.orbit-answers-press", at)); await screen.rest(90); },
    shows: words => until((words: string) => document.body.innerText.includes(words), words),
    heard: words => until((words: string) => (document.querySelector(".orbit-dialog")?.textContent ?? "").includes(words), words),
    read: () => screen.run(answers),
    async picture(name) { const out = process.env["ORBIT_GATE_OUT"]; if (out) writeFileSync(join(out, `${name}.png`), await screen.picture()); },
  });
  deepStrictEqual(await screen.run(() => votes.errors.map(String)), []);
}

describe("a decision in a real window", { concurrency: 3 }, () => {
  test("one press votes, a second one takes it back, Undo brings it back, and the page says who is still missing", { tags: ["decision.vote", "decision.withdraw"] }, t => use(t, async ({ screen, open, answer, read, shows, heard, press, until, picture }) => {
    const key = await screen.run(async (paper: object) => { const key = await votes.make(paper as never); await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]); return key; }, PAPER);
    await open(key);
    await shows("Voting"); await shows("No deadline"); await shows("Asked by you");
    deepStrictEqual(await read(), ["off|120 g lightweight paper|1 vote|Marta Okafor", "off|140 g matte coated paper|1 vote|沈以宁", "off|128 g coated paper for the plates only|0 votes|"]);
    await answer(1);
    await shows("3/4");
    await heard("3 of 4 have voted, Jonas Weber hasn’t");
    strictEqual((await read())[1], "on|140 g matte coated paper|2 votes|沈以宁, You");
    const titleStyle = await screen.run(() => {
      const title = document.querySelector<HTMLElement>(".orbit-dialog-title")!, shown = title.querySelector<HTMLElement>(".standin-text")!;
      return { shape: shown.dataset["shape"], size: getComputedStyle(shown).fontSize, titleSize: getComputedStyle(title).fontSize, weight: getComputedStyle(shown).fontWeight };
    });
    strictEqual(titleStyle.shape, "line");
    strictEqual(titleStyle.size, titleStyle.titleSize);
    strictEqual(titleStyle.weight, "600");
    ok(parseFloat(titleStyle.size) >= 20, titleStyle.size);
    await picture("vote-1100");
    await answer(1);
    await shows("Your vote is withdrawn.");
    strictEqual((await read())[1], "off|140 g matte coated paper|1 vote|沈以宁");
    await press("Undo");
    await until((key: DecisionKey) => votes.row(key).ballots["p-lin"]!.length === 3, key);
    await until(() => document.querySelectorAll(".orbit-dialog [role=radio][aria-checked=true]").length === 1);
    strictEqual((await read())[1], "on|140 g matte coated paper|2 votes|沈以宁, You");
    await press("More");
    await press("Withdraw the vote");
    await until((key: DecisionKey) => votes.row(key).ballots["p-lin"]!.length === 4, key);
    await press("Undo");
    await until((key: DecisionKey) => votes.row(key).ballots["p-lin"]!.length === 5 && votes.row(key).ballots["p-lin"]!.at(-1)!.options.length === 1, key);
    ok(!/p-(lin|marta|shen|jonas)/.test(await screen.run(text)), "no ID is ever read");
  }));

  test("while others vote nothing under the pointer moves and what is typed stays", { tags: ["decision.own-answer"] }, t => use(t, async ({ screen, open, answer, until, read, press }) => {
    const key = await screen.run((paper: object) => votes.make({ ...paper, own: true } as never), PAPER), tops = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog .orbit-answers-press")].map(one => Math.round(one.getBoundingClientRect().top)));
    await open(key);
    await answer(3);
    await until(() => document.activeElement?.matches("textarea, [contenteditable=true]") === true);
    await screen.type("Recycled paper");
    const before = await tops();
    await screen.run(async (key: DecisionKey) => { await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]); await votes.cast("p-jonas", key, [1]); }, key);
    await screen.rest(120);
    deepStrictEqual(await tops(), before);
    deepStrictEqual(await screen.run(() => [(document.activeElement as HTMLTextAreaElement).value, document.activeElement!.tagName]), ["Recycled paper", "TEXTAREA"]);
    await press("Vote");
    await until((key: DecisionKey) => votes.row(key).ballots["p-lin"]?.at(-1)?.words === "Recycled paper", key);
    await until(() => document.querySelectorAll(".orbit-dialog .orbit-answers-answer").length === 5);
    strictEqual((await read())[3], "on|Recycled paper|1 vote|You");
  }));

  test("the owner ends the vote in one press once nobody is missing; after the count the answer stands first, marked, with its reason below", { tags: ["decision.start-end", "decision.outcome"] }, t => use(t, async ({ screen, open, answer, press, shows, heard, read, picture, until }) => {
    const key = await screen.run(async (paper: object) => { const key = await votes.make(paper as never); await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]); await votes.cast("p-jonas", key, [1]); return key; }, PAPER);
    await open(key);
    await answer(1);
    await shows("4/4");
    await heard("4 of 4 have voted");
    await press("End the vote");
    await shows("Counting"); await shows("With the result in about two minutes");
    await screen.run(() => { votes.jump(125_000); });
    await shows("Decided"); await shows("4 people voted until");
    deepStrictEqual(await read(), ["won|140 g matte coated paper|3 votes|沈以宁, Jonas Weber, You", "shown|120 g lightweight paper|1 vote|Marta Okafor", "shown|128 g coated paper for the plates only|0 votes|"]);
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-dialog .orbit-answers button").length), 0);
    await press("More");
    await press("Add the reason");
    await until(() => document.activeElement?.matches("textarea") === true);
    await screen.type("It takes the colours better.");
    await press("Add the reason");
    await shows("“Which paper for the cover?” The reason is written down");
    await until((key: DecisionKey) => votes.row(key).reason.length > 0, key);
    await shows("It takes the colours better.");
    await picture("decided-1100");
  }));

  test("a tie is broken among the tied only, in one press with what follows from it, and one Undo takes both back", { tags: ["decision.tie", "decision.apply"] }, t => use(t, async ({ screen, open, answer, press, shows, read, picture, until }) => {
    const [key, start, stop] = await screen.run(async (paper: object) => {
      const key = await votes.make(paper as never), start = await votes.task({ title: "Order the paper", prerequisites: [key] }), stop = await votes.task({ title: "Compare two more quotes", prerequisites: [key] });
      await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      return [key, start, stop] as const;
    }, PAPER);
    await open(key);
    await shows("Tie"); await shows("You choose among the answers that are tied");
    await answer(2);
    deepStrictEqual((await read()).map(one => one.split("|", 1)[0]), ["off", "off", "out"], "what isn’t tied can’t be chosen");
    await answer(1);
    await shows("2 tasks can begin; no day to look again.");
    await press("2 tasks can begin");
    for (const step of ["Start it", "Cancel it"]) { await press("can begin", step === "Start it" ? 0 : -1); await press(step); }
    await shows("Starts 1 task, cancels 1; no day to look again.");
    await picture("tie-1100");
    await screen.key("Escape");
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("Two against one would have been no better.");
    await press("Decide");
    await until((start: TaskKey, stop: TaskKey) => votes.status(start) === "in-progress" && votes.status(stop) === "canceled", start, stop);
    await shows("Decided and carried out"); await shows("By you on");
    await press("Undo");
    await until((key: DecisionKey, start: TaskKey, stop: TaskKey) => !votes.row(key).outcome && votes.status(start) === "todo" && votes.status(stop) === "todo", key, start, stop);
    await shows("Tie"); await shows("You choose among the answers that are tied");
  }));

  test("a changed task stops the whole decision, keeps the edited reason and can be reviewed in place", { tags: ["decision.apply"] }, t => use(t, async ({ screen, open, press, shows, until }) => {
    const [key, stop] = await screen.run(async (paper: object) => {
      const key = await votes.make(paper as never), stop = await votes.task({ title: "Compare quotes", prerequisites: [key] });
      await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      await votes.prepare(key, 1, "Keep it", { cancel: [stop] });
      return [key, stop] as const;
    }, PAPER);
    await open(key);
    await until(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value === "Keep it");
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.key("End");
    await screen.type(" for later.");
    await screen.run((key: TaskKey) => votes.rename(key, "Order paper"), stop);
    await press("Decide");
    await shows("Order paper");
    await until((key: DecisionKey, stop: TaskKey) => !votes.row(key).outcome && votes.status(stop) === "todo" && document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value === "Keep it for later.", key, stop);
    await press("Decide");
    await until((stop: TaskKey) => votes.status(stop) === "canceled", stop);
    strictEqual((await screen.run((key: DecisionKey) => votes.get(key), key)).reason, "Keep it for later.");
  }));

  test("saving and revising a private suggestion changes no votes or tasks; cancel keeps it and only Decide carries it out", { tags: ["decision.outcome", "decision.apply"] }, t => use(t, async ({ screen, open, answer, press, shows, read, until }) => {
    const [key, task] = await screen.run(async (paper: object) => {
      const key = await votes.make(paper as never), task = await votes.task({ title: "Order the paper", prerequisites: [key] });
      await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      return [key, task] as const;
    }, PAPER);
    await open(key);
    const before = await screen.run((key: DecisionKey) => votes.get(key), key);
    await answer(1);
    await press("1 task can begin");
    await press("can begin");
    await press("Start it");
    await screen.key("Escape");
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("Less glare");
    await press("Save privately");
    await shows("Suggestion saved privately.");
    const saved = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(saved.revision, before.revision);
    strictEqual(saved.proposal?.reason, "Less glare");
    deepStrictEqual(saved.proposal?.outcome, [before.options[1]!.id]);
    deepStrictEqual(saved.proposal?.apply?.start, [task]);
    strictEqual((await screen.run((key: DecisionKey) => votes.get(key, "p-marta"), key)).proposal, undefined);
    await answer(0);
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.key("End");
    await screen.type(" in daylight");
    await press("Save privately");
    const revised = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(revised.revision, before.revision);
    strictEqual(revised.proposal?.reason, "Less glare in daylight");
    deepStrictEqual(revised.proposal?.outcome, [before.options[0]!.id]);
    strictEqual(await screen.run((task: TaskKey) => votes.status(task), task), "todo");
    await answer(1);
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("Discard this edit");
    await press("×");
    await until(() => !document.querySelector(".orbit-dialog textarea"));
    await screen.key("Escape");
    await until(() => !document.querySelector(".orbit-dialog"));
    await open(key);
    strictEqual((await read())[0]!.split("|")[0], "on");
    await shows("Starts 1 task");
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value), revised.proposal?.reason);
    await press("Decide");
    await until((task: TaskKey) => votes.status(task) === "in-progress", task);
    const result = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(result.reason, revised.proposal?.reason);
    deepStrictEqual(result.outcome?.options, revised.proposal?.outcome);
  }));

  test("a private suggestion can include a written answer and a first follow-up without creating a task", { tags: ["decision.outcome", "decision.apply"] }, t => use(t, async ({ screen, open, answer, press, shows, until }) => {
    const key = await screen.run(({ voters: _, ...paper }: typeof PAPER) => votes.make(paper), PAPER);
    await open(key);
    await answer(3);
    await screen.click(await screen.at(".orbit-dialog .orbit-writing-field textarea"));
    await screen.type("Recycled paper");
    await press("Add a follow-up task");
    await screen.click(await screen.at(".orbit-popover .orbit-writing-field textarea"));
    await screen.type("Order a sample");
    await screen.key("Enter");
    await shows("Makes 1 new task");
    await screen.key("Escape");
    await press("Save privately");
    await shows("Suggestion saved privately.");
    const saved = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(saved.proposal?.words, "Recycled paper");
    deepStrictEqual(saved.proposal?.apply?.create, ["Order a sample"]);
    strictEqual(await screen.run(() => votes.taskCount()), 0);
    await screen.click(await screen.at(".orbit-dialog .orbit-writing-field textarea"));
    await screen.type("Discard this edit");
    await press("×");
    await screen.key("Escape");
    await until(() => !document.querySelector(".orbit-dialog"));
    await open(key);
    await shows("Makes 1 new task");
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .orbit-writing-field textarea")?.value), saved.proposal?.words);
  }, { query: "" }));

  test("a stale private suggestion cannot replace a newer one or erase the reason being typed", { tags: ["decision.outcome"] }, t => use(t, async ({ screen, open, press, until }) => {
    const key = await screen.run(({ voters: _, ...paper }: typeof PAPER) => votes.make(paper), PAPER);
    await screen.run((key: DecisionKey) => votes.prepare(key, 1, "Original"), key);
    await open(key);
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.key("End");
    await screen.type(" with changes");
    await screen.run((key: DecisionKey) => votes.prepare(key, 0, "Newer suggestion"), key);
    await press("Save privately");
    await until(() => !!document.querySelector(".standin-error")?.textContent);
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value), "Original with changes");
    const after = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(after.proposal?.reason, "Newer suggestion");
    strictEqual(after.outcome, null);
  }, { query: "" }));

  test("changing the selection must not authorize replacing an unseen suggestion that arrived while typing", { tags: ["decision.outcome"] }, t => use(t, async ({ screen, open, answer, press, until }) => {
    const key = await screen.run(({ voters: _, ...paper }: typeof PAPER) => votes.make(paper), PAPER);
    await open(key);
    await answer(0);
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("First thought");
    await screen.run((key: DecisionKey) => votes.prepare(key, 1, "Newer answer", { create: ["Check paper weight"] }), key);
    await answer(0);
    await until(() => !document.querySelector(".orbit-dialog textarea"));
    await answer(2);
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value), "First thought");
    await press("Save privately");
    const row = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(row.outcome, null);
    strictEqual(row.proposal?.reason, "Newer answer");
    deepStrictEqual(row.proposal?.apply?.create, ["Check paper weight"]);
  }, { query: "" }));

  test("after revising and cancelling a private suggestion a different team decision contains no private text or tasks", { tags: ["decision.outcome", "decision.apply"] }, t => use(t, async ({ screen, open, answer, press, shows, until }) => {
    const key = await screen.run(async (paper: typeof PAPER) => {
      const key = await votes.make(paper);
      await votes.cast("p-marta", key, [0]);
      await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      return key;
    }, PAPER);
    await open(key);
    await answer(0);
    await press("Add a follow-up task");
    await screen.click(await screen.at(".orbit-popover .orbit-writing-field textarea"));
    await screen.type("Ask privately about price");
    await screen.key("Enter");
    await shows("Makes 1 new task");
    await screen.key("Escape");
    await press("Save privately");
    await shows("Suggestion saved privately.");
    await screen.key("Escape");
    if (await screen.run(() => !!document.querySelector(".orbit-dialog"))) await screen.key("Escape");
    await until(() => !document.querySelector(".orbit-dialog"));
    await open(key);
    await shows("Makes 1 new task");
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("Private price");
    await press("Save privately");
    const saved = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(saved.proposal?.reason, "Private price");
    deepStrictEqual(saved.proposal?.apply?.create, ["Ask privately about price"]);
    const other = await screen.run((key: DecisionKey) => votes.get(key, "p-marta"), key);
    strictEqual(other.proposal, undefined);
    strictEqual(other.outcome, null);
    strictEqual(await screen.run(() => votes.taskCount()), 0);
    await press("×");
    await answer(1);
    await press("Decide");
    await until((key: DecisionKey) => !!votes.row(key).outcome, key);
    const result = await screen.run((key: DecisionKey) => votes.get(key), key);
    deepStrictEqual(result.outcome?.options, [saved.options[1]!.id]);
    strictEqual(result.reason, "");
    strictEqual(await screen.run(() => votes.taskCount()), 0);
  }));

  test("the person breaking a tie gets an editable answer and reason with the proposed changes; Decide carries them out and Undo restores both", { tags: ["decision.outcome", "decision.apply"] }, t => use(t, async ({ screen, open, answer, press, shows, heard, read, picture, until }) => {
    const [key, start, stop] = await screen.run(async (paper: object) => {
      const key = await votes.make(paper as never), start = await votes.task({ title: "Order the paper", prerequisites: [key] }), stop = await votes.task({ title: "Compare quotes", prerequisites: [key] });
      await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      await votes.prepare(key, 1, "A better finish", { start: [start], cancel: [stop] });
      return [key, start, stop] as const;
    }, PAPER);
    await open(key);
    await shows("Tie"); await shows("You choose among the answers that are tied");
    deepStrictEqual((await read()).map(one => one.split("|", 1)[0]), ["off", "on", "out"]);
    await shows("Starts 1 task, cancels 1");
    await until(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")?.value === "A better finish");
    await picture("prepared-tie");
    await answer(0);
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.key("End");
    await screen.type(" for the cover.");
    await screen.run((key: DecisionKey) => votes.prepare(key, 1, "A later draft"), key);
    await shows("Starts 1 task, cancels 1");
    await press("Decide");
    await until((a: TaskKey, b: TaskKey) => votes.status(a) === "in-progress" && votes.status(b) === "canceled", start, stop);
    await shows("prepared by you");
    await shows("Relations");
    await heard("2 dependent tasks");
    const result = await screen.run((key: DecisionKey) => votes.get(key), key);
    strictEqual(result.reason, "A better finish for the cover.");
    deepStrictEqual(result.outcome?.options, [result.options[0]!.id]);
    strictEqual(result.proposal, undefined);
    await press("Undo");
    await until((key: DecisionKey, a: TaskKey, b: TaskKey) => !votes.row(key).outcome && votes.status(a) === "todo" && votes.status(b) === "todo", key, start, stop);
  }));

  test("whoever is named breaks a tie, also where a vote asks for more than half; the others read who it is and choose nothing", { tags: ["decision.tie-breaker"] }, t => use(t, async ({ screen, open, shows, read }) => {
    const key = await screen.run(async (paper: object) => {
      const key = await votes.make({ ...paper, tieBreaker: "p-anna", majority: true } as never);
      await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]);
      await votes.end(key);
      return key;
    }, PAPER);
    await open(key);
    await shows("Tie"); await shows("Anna decides, also without more than half");
    deepStrictEqual((await read()).map(one => one.split("|", 1)[0]), ["shown", "shown", "shown"]);
  }));

  test("when the question changed the page says what one had chosen and preselects nothing", { tags: ["decision.wording"] }, t => use(t, async ({ screen, open, answer, shows, read, picture }) => {
    const key = await screen.run((paper: object) => votes.make(paper as never), PAPER);
    await open(key);
    await answer(1);
    await shows("Your vote is in.");
    await screen.run((key: DecisionKey) => votes.ask(key, "Which paper for the cover? The plates are settled apart"), key);
    await shows("You had chosen “140 g matte coated paper”. Please vote again.");
    deepStrictEqual((await read()).map(one => one.split("|", 1)[0]), ["off", "off", "off"]);
    await picture("changed-1100");
  }));

  test("alone one chooses, says why and decides, without a word about voters", { tags: ["decision.outcome"] }, t => use(t, async ({ screen, open, answer, press, shows, read, picture, until }) => {
    const key = await screen.run(({ voters: _, ...paper }: typeof PAPER) => votes.make(paper), PAPER);
    await open(key);
    deepStrictEqual(await read(), ["off|120 g lightweight paper||", "off|140 g matte coated paper||", "off|128 g coated paper for the plates only||", "off|Something else||"]);
    await answer(1);
    await picture("alone-1100");
    await screen.click(await screen.at(".orbit-dialog textarea"));
    await screen.type("It takes the colours better.");
    await press("Decide");
    await until((key: DecisionKey) => votes.row(key).outcome !== undefined, key);
    await shows("It takes the colours better.");
    strictEqual((await read())[0], "won|140 g matte coated paper||");
    ok(!/vote|voter|ballot|tie|quorum|member|colleague/i.test(await screen.run(text)), await screen.run(text));
  }, { query: "" }));

  test("a draft says how it will be voted on in sentences whose words the owner changes, and starts in one press", { tags: ["decision.voters", "decision.tie-breaker"] }, t => use(t, async ({ screen, open, press, shows, picture, until }) => {
    const key = await screen.run(({ voters: _, ...paper }: typeof PAPER) => votes.make(paper, false), PAPER);
    await screen.run(async () => { const other = await votes.make({ question: "Who prints?", options: [{ words: "North" }, { words: "South" }], voters: ["p-marta", "p-shen"] } as never); await votes.cast("p-marta", other, [0]); });
    await open(key);
    await press("Everyone can vote");
    await shows("Everyone can vote, with one answer each.");
    await press("with one answer each");
    await press("with several answers each");
    await until((key: DecisionKey) => votes.row(key).several, key);
    await press("Everyone", 0);
    await press("Marta Okafor");
    await until((key: DecisionKey) => votes.row(key).voters.join() === "p-marta", key);
    await screen.key("Escape");
    await picture("draft-1100");
    await press("Start the vote");
    await shows("Voting"); await shows("No deadline"); await shows("Asked by you");
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-dialog .orbit-answers button.orbit-answers-press").length), 0, "who isn’t among the voters can’t vote");
  }));

  test("a decision question survives leaving the form and is sent with a later edit to a different option", { tags: ["decision.wording"] }, t => use(t, async ({ screen, open, press, until }) => {
    const key = await screen.run(async (paper: object) => { const key = await votes.make(paper as never); await votes.cast("p-marta", key, [0]); return key; }, PAPER);
    const edit = async () => {
      await open(key);
      if (!await screen.run(() => document.body.innerText.includes("Change the question or options"))) await press("1 of 4 have voted, 沈以宁, Jonas Weber haven’t");
      await press("Change the question or options");
      await until(() => document.activeElement?.matches("[data-first]") === true);
    };
    await edit();
    await screen.key("End");
    await screen.type(" And the plates?");
    await screen.key("Tab");
    await screen.click(await screen.at(".orbit-dialog-controls > button:last-of-type"));
    await until(() => !document.querySelector(".orbit-dialog"));
    await edit();
    const expected = PAPER.question + " And the plates?";
    strictEqual(await screen.run(() => (document.activeElement as HTMLTextAreaElement).value), expected);
    await screen.run((text: string) => [...document.querySelectorAll<HTMLTextAreaElement>(".orbit-dialog textarea")].find(one => one.value === text)!.focus(), PAPER.options[0]!.words);
    await screen.key("End");
    await screen.type(" (recycled)");
    await screen.click(await screen.at(".orbit-dialog .orbit-segmented [role=radio]", 0));
    await press("Save");
    await until((key: DecisionKey) => votes.row(key).options.some(one => one.words.endsWith("(recycled)")), key);
    strictEqual(await screen.run((key: DecisionKey) => votes.row(key).question, key), expected);
  }));

  test("a change of the question says how many votes each kind concerns, and neither is chosen before", { tags: ["decision.wording"] }, t => use(t, async ({ screen, open, answer, press, shows, heard, picture, until }) => {
    const key = await screen.run(async (paper: object) => { const key = await votes.make(paper as never); await votes.cast("p-marta", key, [0]); return key; }, PAPER);
    await open(key);
    await answer(1);
    await press("2 of 4 have voted, 沈以宁, Jonas Weber haven’t");
    await press("Change the question or options");
    await until(() => document.activeElement?.matches("input, textarea") === true);
    await screen.key("End");
    await screen.type(" And for the plates?");
    await shows("the 2 votes that were cast go on counting.");
    await shows("2 people have to vote again");
    deepStrictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-segmented [role=radio]")].map(one => one.ariaChecked)), ["false", "false"]);
    await picture("wording-1100");
    await press("Save");
    strictEqual(await screen.run((key: DecisionKey) => votes.row(key).question, key), PAPER.question, "nothing is saved before one has said which it is");
    await screen.click(await screen.at(".orbit-dialog .orbit-segmented [role=radio]", 0));
    await press("Save");
    await until((key: DecisionKey) => votes.row(key).question.endsWith("And for the plates?"), key);
    strictEqual(await screen.run((key: DecisionKey) => Object.keys(votes.row(key).ballots).length, key), 2);
    await shows("2/4");
    await heard("2 of 4 have voted, 沈以宁, Jonas Weber haven’t");
  }));

  test("by finger at 360 px, in Chinese: twelve voters, eight long answers, several and own answers; nothing leaves the page and every press is 44 high", { tags: ["decision.details"] }, t => use(t, async ({ screen, open, until, picture }) => {
    const { key, voters } = await screen.run(async () => {
      const voters = ["p-lin", "p-shen", "p-marta", "p-jonas", "p-max", "p-ouyang", "p-bart", "p-aygul", "p-situ", "p-wei", "p-chen", "p-ola"];
      const long = "先印一百本校样，由三位审稿人各自核对彩插的颜色和页码，确认无误后再把余下的两千九百本交给同一家印厂，用同一批纸印完", print = "Print a hundred copies as proofs first, let the three reviewers check the plates, and only then order the rest";
      const key = await votes.make({ question: "封面、彩插和正文分别用哪种纸，才能既看得清颜色又不超出预算？", options: Array.from({ length: 8 }, (_, at) => ({ words: String(at + 1) + ". " + (at % 2 ? print : long) })), voters, several: true, own: true } as never, { closes: new Date(Date.now() + 65_000).toISOString() });
      return { key, voters };
    });
    for (const [at, person] of voters.slice(1).entries()) {
      await screen.run((key: DecisionKey, person: string, at: number) =>
        votes.cast(person, key, at % 3 ? [0, 1] : [0], at === 4 ? "用再生纸，封面另外压膜" : ""), key, person, at);
    }
    await open(key);
    const target = await screen.at(".orbit-dialog button.orbit-answers-press", 2);
    await screen.touch("touchStart", target);
    await screen.touch("touchEnd");
    await until((key: DecisionKey) => Object.keys(votes.row(key).ballots).length === 12, key);
    await picture("ugly-360-zh");
    const foot = await screen.run(() => { const { bottom, left } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [2, 8, 16].map(up => Boolean(document.elementFromPoint(left + 60, bottom - up)?.closest(".orbit-action-row"))); });
    deepStrictEqual(foot, [true, true, true], "the line of actions stands at the lower edge, and no answer shows below it");
    const { over, low, count, told } = await screen.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, box = dialog.getBoundingClientRect(), found = [...dialog.querySelectorAll<HTMLElement>("button")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible").map(one => ({ height: Math.round(one.getBoundingClientRect().height), words: one.innerText.slice(0, 20) }));
      return {
        over: [...dialog.querySelectorAll<HTMLElement>(".orbit")].filter(one => { const at = one.getBoundingClientRect(); return at.width > 1 && !one.closest("[data-unseen]") && (at.right > box.right + 1 || at.left < box.left - 1); }).map(one => one.className + " " + one.innerText.slice(0, 24)),
        low: found.filter(one => one.height < 43.5), count: found.length, told: dialog.innerText,
      };
    });
    deepStrictEqual([over, low], [[], []]);
    ok(count > 9);
    match(told, /投票中[\s\S]*今天 \d\d:\d\d[\s\S]*你发起/);
    match(told, /投票\s*12\/12/);
    match(await screen.run(() => document.querySelector(".orbit-dialog .orbit-disclosure")?.textContent ?? ""), /12 人中 12 人已投票/);
    ok(!/p-(lin|max|ouyang)|undefined|null/.test(told), told);
  }, { language: "zh", width: 360, height: 780, touch: true }));

  test("two versions of the question stop the vote for everybody; its owner chooses one in the dialog, and people vote again", { tags: ["decision.conflict"] }, t => use(t, async ({ screen, open, answer, press, shows, until, picture }) => {
    const key = await screen.run(async (paper: object) => {
      const key = await votes.make(paper as never), { orbit } = votes, made = votes.row(key).$.made.act;
      await votes.cast("p-marta", key, [0]);
      for (const question of ["Which paper for the cover?", "Which paper for the plates?"]) await orbit.store.commit({
        op: "decision.correct-wording", via: "window", by: { person: orbit.me.me }, do: [{ in: "decision.decisions", id: key, set: { question }, seen: [made], over: { question: [made] } }],
      } as never);
      return key;
    }, PAPER);
    await open(key);
    await shows("Two versions of the question");
    await picture("two-versions");
    const [here, other] = await screen.run((key: DecisionKey) => { const row = votes.row(key); return [row.question, (row.$.open[0] as unknown as { value: string }).value]; }, key);
    deepStrictEqual([here, other].toSorted(), ["Which paper for the cover?", "Which paper for the plates?"]);
    deepStrictEqual(await screen.run(() => document.querySelectorAll(".orbit-dialog button.orbit-answers-press:not([aria-disabled=true])").length), 0, "no answer can be pressed");
    await press("Keep this one");
    await until((key: DecisionKey) => votes.row(key).$.open.length === 0, key);
    strictEqual(await screen.run((key: DecisionKey) => votes.row(key).question, key), other);
    await shows("Voting");
    await answer(1);
    await until((key: DecisionKey) => votes.row(key).ballots["p-lin"]?.length === 1, key);
    await picture("one-version");
  }));

  test("a voter reads the two versions of an option, and only its owner is offered the choice", { tags: ["decision.conflict", "decision.rights"] }, t => use(t, async ({ screen, open, shows }) => {
    const key = await screen.run(async (paper: object) => {
      const { orbit } = votes, own = await votes.make(paper as never), { asked, options: [first], $: { made } } = votes.row(own), theirs = "decision:00000000-0000-4000-8000-000000000001" as DecisionKey;
      const [created] = (await orbit.store.log.find(made.act))!.do, by = { person: "p-marta" };
      const { act } = await orbit.store.commit({ op: "decision.create", via: "sync", by, do: [{ ...created!, id: theirs, set: { ...created!.set, asked } }] } as never) as unknown as { act: string };
      const root = votes.row(theirs).$.made.act ?? act, field = "options/" + first!.id;
      for (const words of ["130 g lightweight paper", "110 g lightweight paper"]) await orbit.store.commit({
        op: "decision.correct-wording", via: "sync", by, do: [{ in: "decision.decisions", id: theirs, set: { [field]: { ...first, words } }, seen: [root], over: { [field]: [root] } }],
      } as never);
      return theirs;
    }, PAPER);
    await open(key);
    await shows("130 g lightweight paper"); await shows("110 g lightweight paper"); await shows("Two versions of the options");
    deepStrictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].map(one => one.innerText.trim()).filter(words => /Keep this one/.test(words))), []);
  }));

  test("at rest one thing stands out: while a vote runs at most four quiet actions, one folded line and no open field, for the act is the press on an answer", { tags: ["decision.details"] }, t => use(t, async ({ screen, open, answer, until }) => {
    const key = await screen.run(async (paper: object) => { const key = await votes.make(paper as never); await votes.cast("p-marta", key, [0]); await votes.cast("p-shen", key, [1]); await votes.cast("p-jonas", key, [1]); return key; }, PAPER);
    await open(key);
    await answer(1);
    await until(() => document.querySelector(".orbit-dialog .orbit-disclosure")?.textContent?.includes("4 of 4 have voted") === true);
    const seen = await screen.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, shown = (selector: string) => [...dialog.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible" && getComputedStyle(one).opacity !== "0").length;
      return { actions: shown(".orbit-action-row button"), filled: shown(".orbit-button[data-tone=main]"), lines: shown(".orbit-disclosure"), inputs: shown("input, textarea") };
    });
    ok(seen.actions <= 4 && seen.filled === 0 && seen.lines === 1 && seen.inputs === 0, JSON.stringify(seen));
  }));
});
