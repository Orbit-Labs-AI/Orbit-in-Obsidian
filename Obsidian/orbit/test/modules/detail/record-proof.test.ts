import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import { BEFORE_TEAM_SENTENCE, EARLIER_ORBIT_SENTENCE, UNPROVEN_CHECK_DEVICE, UNPROVEN_SENTENCE, type ProofStandInAnswer } from "../../../src/shared/record-proof.ts";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

declare const detail: Bench;

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 200; turn += 1) {
    if (await screen.run(fn, ...all).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`never: ${what}\n${await screen.run(() => document.body.innerText.slice(0, 900)).catch(String)}`);
}

async function openBench(t: TestContext, query = "&team=1") {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=en${query}`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(1280, 900);
  await until(screen, "bench ready", () => "detail" in window);
  const open = async (item: TaskKey) => {
    await screen.run(async (item: TaskKey) => { await detail.open(item); }, item);
    await until(screen, "dialog visible", () => {
      const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].at(-1);
      return dialog !== undefined && getComputedStyle(dialog).visibility === "visible";
    });
    await screen.rest(120);
  };
  const close = async () => {
    for (let turn = 0; turn < 3 && await screen.run(() => document.querySelector(".orbit-dialog") !== null); turn += 1) {
      await screen.key("Escape");
      await screen.rest(80);
    }
    await until(screen, "dialog closed", () => document.querySelector(".orbit-dialog") === null);
  };
  return { screen, open, close };
}

const dialogInfo = () => {
  const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => getComputedStyle(one).visibility === "visible").at(-1) ?? null;
  const proof = dialog?.querySelector<HTMLElement>(".orbit-proof-mark, .orbit-proof-mark-quiet") ?? null;
  const button = [...(dialog?.querySelectorAll<HTMLElement>("button") ?? [])].find(one => one.textContent?.trim() === "Show the device") ?? null;
  return {
    text: dialog?.textContent ?? "",
    marks: dialog?.querySelectorAll(".orbit-proof-mark, .orbit-proof-mark-quiet").length ?? 0,
    proofText: proof?.textContent?.trim() ?? null,
    hasIcon: Boolean(proof?.querySelector(".orbit-icon")),
    deviceButton: button !== null,
  };
};

describe("detail record proof in Chrome", { concurrency: 1 }, () => {
  test("an opened task keeps its words and shows the shared line for unproven, the device link for unknown, and nothing for a proven control", async t => {
    const { screen, open, close } = await openBench(t);
    const keys = await screen.run(async () => [(await detail.make({ title: "Proven control" }))[0], (await detail.make({ title: "Unsigned task" }))[0], (await detail.make({ title: "New phone task" }))[0]]);
    const [proven, unsigned, unknown] = keys as TaskKey[];
    const signer = "K".repeat(43);
    await screen.run(({ unsigned, unknown, signer }: { unsigned: string; unknown: string; signer: string }) => {
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of detail.acts(unsigned as TaskKey)) answers[act] = { state: "unproven", why: "unsigned" };
      for (const act of detail.acts(unknown as TaskKey)) answers[act] = { state: "unknown", why: "device", signer };
      detail.setProof(answers, "proven");
    }, { unsigned: unsigned!, unknown: unknown!, signer });

    await open(proven!);
    const control = await screen.run(dialogInfo);
    ok(control.text.includes("Proven control"));
    deepStrictEqual([control.marks, control.hasIcon, control.deviceButton], [0, false, false]);
    await close();

    await open(unsigned!);
    const marked = await screen.run(dialogInfo);
    ok(marked.text.includes("Unsigned task"), "the unsigned task's words stay readable");
    strictEqual(marked.marks, 1);
    ok(marked.proofText?.includes(UNPROVEN_SENTENCE[1]), `expected the shared sentence, got ${marked.proofText}`);
    strictEqual(marked.hasIcon, true);
    strictEqual(marked.deviceButton, false);
    await close();

    await open(unknown!);
    const unconfirmed = await screen.run(dialogInfo);
    strictEqual(unconfirmed.marks, 1);
    ok(unconfirmed.proofText?.includes(UNPROVEN_SENTENCE[1]));
    strictEqual(unconfirmed.deviceButton, true);
    const point = await screen.run((words: string) => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const hit = [...dialog.querySelectorAll<HTMLElement>("button")].find(one => one.textContent?.trim() === words)!;
      const box = hit.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, UNPROVEN_CHECK_DEVICE[1]);
    await screen.click(point);
    await screen.rest(120);
    deepStrictEqual(await screen.run(() => detail.inspected), [signer]);
    await close();
  });

  test("pre-team and earlier-Orbit tasks show only one quiet line in the dialog, without a sign and without crediting the colleague", async t => {
    const { screen, open, close } = await openBench(t);
    const keys = await screen.run(async () => [(await detail.make({ title: "Before team" }))[0], (await detail.make({ title: "Earlier Orbit" }))[0]]);
    const [beforeTeam, old] = keys as TaskKey[];
    await screen.run(({ beforeTeam, old }: { beforeTeam: string; old: string }) => {
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of detail.acts(beforeTeam as TaskKey)) answers[act] = { state: "proven", why: "before-team", person: "ada" };
      for (const act of detail.acts(old as TaskKey)) answers[act] = { state: "unproven", why: "old" };
      detail.setProof(answers, "proven");
    }, { beforeTeam: beforeTeam!, old: old! });

    await open(beforeTeam!);
    const pre = await screen.run(dialogInfo);
    deepStrictEqual([pre.marks, pre.hasIcon, pre.deviceButton], [1, false, false]);
    strictEqual(pre.proofText, BEFORE_TEAM_SENTENCE[1]);
    await close();

    await open(old!);
    const earlier = await screen.run(dialogInfo);
    deepStrictEqual([earlier.marks, earlier.hasIcon, earlier.deviceButton], [1, false, false]);
    strictEqual(earlier.proofText, EARLIER_ORBIT_SENTENCE[1]);
    await close();
  });

  test("a superseded unproven edit stays uncredited while a later proven edit is credited", async t => {
    const { screen } = await openBench(t);
    const key = (await screen.run(() => detail.make({ title: "History task" })))[0] as TaskKey;
    const changed = await screen.run(async (key: TaskKey) => {
      await detail.change(key, { title: "Unproven step" });
      const first = [...detail.acts(key)].at(-1)!;
      detail.setProof({ [first]: { state: "unproven", why: "unsigned" } }, "proven");
      await detail.change(key, { title: "Proven step" });
      const rows = await detail.changes(key) as unknown as readonly { by: unknown; fields: readonly { field: string; to: unknown }[] }[];
      return rows.filter(row => row.fields.some(field => field.field === "title")).map(row => ({ by: row.by, to: row.fields.find(field => field.field === "title")?.to }));
    }, key);
    const unproven = changed.find(row => row.to === "Unproven step");
    const proven = changed.find(row => row.to === "Proven step");
    deepStrictEqual(unproven?.by, null);
    deepStrictEqual(proven?.by, { person: "ada", agent: null });
  });

  test("a solo task dialog carries no sign even when its device is not confirmed", async t => {
    const { screen, open, close } = await openBench(t, "");
    const key = (await screen.run(() => detail.make({ title: "Alone task" })))[0] as TaskKey;
    await screen.run((key: TaskKey) => {
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of detail.acts(key)) answers[act] = { state: "unproven", why: "unsigned" };
      detail.setProof(answers, "proven");
    }, key);
    await open(key);
    const info = await screen.run(dialogInfo);
    ok(info.text.includes("Alone task"));
    deepStrictEqual([info.marks, info.hasIcon, info.deviceButton], [0, false, false]);
    await close();
  });

  test("history and subtask rows never credit an unproven act and mark an unproven subtask after its title", async t => {
    const { screen, open, close } = await openBench(t);
    const made = await screen.run(async () => detail.make({ title: "Parent task", subtasks: [{ title: "Child task" }] }));
    const [parent, child] = made as TaskKey[];
    await screen.run((child: TaskKey) => {
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of detail.acts(child)) answers[act] = { state: "unproven", why: "unsigned" };
      detail.setProof(answers, "proven");
    }, child!);
    await open(parent!);
    await until(screen, "subtask row with sign", (child: string) => Boolean(document.querySelector(`.orbit-dialog [data-id="${child}"] .orbit-proof-mark`)), child!);
    const childRow = await screen.run((child: string) => {
      const row = document.querySelector<HTMLElement>(`.orbit-dialog [data-id="${child}"]`);
      const title = row?.querySelector<HTMLElement>(".orbit-list-words") ?? null;
      const mark = row?.querySelector<HTMLElement>(".orbit-proof-mark") ?? null;
      return { marks: row?.querySelectorAll(".orbit-proof-mark").length ?? 0, afterTitle: Boolean(title && mark && title.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING) };
    }, child!);
    deepStrictEqual(childRow, { marks: 1, afterTitle: true });
    await close();

    const edits = await screen.run(async (parent: TaskKey) => {
      await detail.change(parent, { title: "Parent task edited" });
      const last = [...detail.acts(parent)].at(-1)!;
      detail.setProof({ [last]: { state: "unproven", why: "unsigned" } }, "proven");
      const changes = await detail.changes(parent);
      const title = changes.find(one => one.what === "changed") as unknown as { by: unknown; fields: readonly { field: string; to: unknown }[] } | undefined;
      return { by: title?.by, to: title?.fields.find(field => field.field === "title")?.to };
    }, parent!);
    deepStrictEqual([edits.by, edits.to], [null, "Parent task edited"]);
    const provenEdit = await screen.run(async (parent: TaskKey) => {
      detail.setProof("proven");
      await detail.change(parent, { title: "Parent task proven edit" });
      const changes = await detail.changes(parent);
      const title = changes.find(one => one.what === "changed") as unknown as { by: unknown } | undefined;
      return title?.by ?? null;
    }, parent!);
    deepStrictEqual(provenEdit, { person: "ada", agent: null });
  });

  test("the history of a task from dev.23 names its author; a forged import names nobody", async t => {
    const { screen, open, close } = await openBench(t);
    const keys = await screen.run(async () => {
      const { orbit, tasks } = detail, at = "2026-09-01T10:00:00.000Z", by = { person: "bob" };
      await orbit.store.load(tasks);
      const make = async (key: string) => {
        const set = { title: key, status: "todo", priority: "none", rank: "m", archived: false }, place = key.slice(5) + ".md";
        const sum = await orbit.store.hash([place, at, by, null, set]);
        await orbit.store.commit({ by: { person: "ada" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place, at, by, sum } }] } as never);
        return key as TaskKey;
      };
      const imported = await make("task:old-imported"), forged = await make("task:old-forged");
      const answers: Record<string, ProofStandInAnswer> = {};
      for (const act of detail.acts(imported)) answers[act] = { state: "unproven", why: "old" };
      for (const act of detail.acts(forged)) answers[act] = { state: "unproven", why: "unsigned" };
      detail.setProof(answers, "proven");
      return { imported, forged };
    });
    const history = async (key: TaskKey) => {
      await open(key);
      const fold = await screen.run(() => { const at = [...document.querySelectorAll<HTMLElement>('.orbit-dialog [data-fold="detail.history"]')].at(-1)!; at.scrollIntoView({ block: "center" }); const box = at.getBoundingClientRect(); return { x: box.x + 20, y: box.y + box.height / 2, open: at.getAttribute("aria-expanded") === "true" }; });
      if (!fold.open) await screen.click(fold);
      await until(screen, "the imported line", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Imported from an earlier version"));
      const text = await screen.run(() => /Imported from an earlier version[^{}]{0,60}/.exec(document.querySelector(".orbit-dialog")?.textContent ?? "")?.[0] ?? "");
      await close();
      return text;
    };
    match(await history(keys.imported), /version, written by Bob Chen at /);
    match(await history(keys.forged), /version, dated /);
  });
});
