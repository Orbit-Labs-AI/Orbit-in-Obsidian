import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });
declare const detail: Bench;

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn += 1) {
    if (await screen.run(fn, ...all).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`never: ${what}\n${await screen.run(() => document.body.innerText.slice(0, 900)).catch(String)}`);
}

async function openBench(t: TestContext, query = "") {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=en${query}`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(1280, 900);
  await until(screen, "bench ready", () => "detail" in window);
  const press = async (words: string, which = -1) => {
    const spot = (words: string, which: number) => {
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option]")]
        .filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible");
      const found = all.filter(one => [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent!.trim()].some(name => name === words)).at(which);
      if (!found) return null;
      found.scrollIntoView({ block: "nearest" });
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await until(screen, `press ${words}`, (words: string, which: number, spot: string) => (0, eval)(`(${spot})`)(words, which) !== null, words, which, String(spot));
    await screen.click((await screen.run(spot, words, which))!);
    await screen.rest(0);
  };
  const open = async (item: TaskKey) => {
    await screen.run(async (item: TaskKey) => { await detail.open(item); }, item);
    await until(screen, "dialog visible", () => {
      const dialog = document.querySelector(".orbit-dialog");
      return dialog !== null && getComputedStyle(dialog).visibility === "visible";
    });
    await screen.rest(0);
  };
  return { screen, press, open };
}

describe("detail feature proofs in Chrome", { concurrency: 2 }, () => {
  test("typing a title makes a subtask (inheriting assignee in team, without people in solo) and ticking finishes and reopens without leaving the parent", { timeout: 55_000, tags: ["detail.subtasks"] }, async t => {
    {
      const { screen, press, open } = await openBench(t, "&team=1");
      const [parent] = await screen.run(() => detail.make({
        title: "Harbour inspection",
        assignees: [{ to: "person", person: "ada" }],
      }));
      await open(parent!);
      await press("Subtasks");
      await press("Add a subtask");
      await until(screen, "subtask input focused", () => document.activeElement?.matches("input, textarea") === true);
      await screen.type("Check mooring lines");
      await screen.key("Enter");
      await until(screen, "subtask row created", () => [...document.querySelectorAll('.orbit-dialog [role="row"]')].some(row => row.textContent!.includes("Check mooring lines")));

      const childKey = await screen.run((parent: TaskKey) => {
        const keys = detail.all();
        return keys.find(k => detail.get(k)?.parent === parent && detail.get(k)?.title === "Check mooring lines")!;
      }, parent!);
      ok(childKey, "created subtask key exists");
      const childAssignees = await screen.run((k: TaskKey) => detail.get(k)!.assignees, childKey);
      strictEqual(childAssignees.length, 1);
      strictEqual((childAssignees[0] as { person?: string }).person, "ada");

      const tickSelector = `.orbit-dialog [role="row"][data-id="${childKey}"] button.orbit-unfolding-action`;
      await screen.click(await screen.at(tickSelector));
      await until(screen, "subtask finished in place", (k: TaskKey) => detail.get(k)?.status === "done", childKey);
      strictEqual(await screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent?.trim()), "Harbour inspection");

      await screen.click(await screen.at(tickSelector));
      await until(screen, "subtask reopened in place", (k: TaskKey) => detail.get(k)?.status === "todo", childKey);
      strictEqual(await screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent?.trim()), "Harbour inspection");
      deepStrictEqual(await screen.run(() => detail.errors), []);
    }

    {
      const { screen, press, open } = await openBench(t, "");
      const [parent] = await screen.run(() => detail.make({ title: "Solo boat log" }));
      await open(parent!);
      await press("Subtasks");
      await press("Add a subtask");
      await until(screen, "solo subtask input focused", () => document.activeElement?.matches("input, textarea") === true);
      await screen.type("Pack signal lamp");
      await screen.key("Enter");
      await until(screen, "solo subtask row created", () => [...document.querySelectorAll('.orbit-dialog [role="row"]')].some(row => row.textContent!.includes("Pack signal lamp")));
      const childKey = await screen.run((parent: TaskKey) => detail.all().find(k => detail.get(k)?.parent === parent && detail.get(k)?.title === "Pack signal lamp")!, parent!);
      deepStrictEqual(await screen.run((k: TaskKey) => detail.get(k)!.assignees, childKey), []);

      const tickSelector = `.orbit-dialog [role="row"][data-id="${childKey}"] button.orbit-unfolding-action`;
      await screen.click(await screen.at(tickSelector));
      await until(screen, "solo subtask finished", (k: TaskKey) => detail.get(k)?.status === "done", childKey);
      strictEqual(await screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent?.trim()), "Solo boat log");
      await screen.click(await screen.at(tickSelector));
      await until(screen, "solo subtask reopened", (k: TaskKey) => detail.get(k)?.status === "todo", childKey);
      strictEqual(await screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent?.trim()), "Solo boat log");
      deepStrictEqual(await screen.run(() => detail.errors), []);
    }
  });

});
