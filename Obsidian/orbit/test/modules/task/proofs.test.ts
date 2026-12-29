import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import type { BoardView } from "../../../src/contracts/board.ts";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench as DetailBench } from "../detail/page/page.ts";

interface BoardKnown {
  status: string;
  due: string | null;
  title: string;
  project: string | null;
  parent: string | null;
  priority: string;
  estimate: number | null;
  archived: boolean;
  assignees: number;
}
declare const board: {
  readonly errors: string[];
  readonly keys: ReadonlyMap<string, string>;
  get(id: string): BoardKnown;
  show(input?: object): Promise<void>;
};
declare const detail: DetailBench;

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn += 1) {
    if (await screen.run(fn, ...all).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({ layers: [...document.querySelectorAll(".orbit-layer")].map(one => one.textContent?.slice(0, 300)), body: document.body.innerText.slice(0, 400) })).catch(String))}`);
}

async function clickLabel(screen: Screen, label: string, scope = '.orbit-layer[data-kind="popover"]') {
  await until(screen, `button ${label}`, (label: string, scope: string) => {
    const root = [...document.querySelectorAll(scope)].at(-1) ?? document;
    return [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=menuitem], [role=option]")]
      .some(one => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible" && [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent?.trim()].includes(label));
  }, label, scope);
  await screen.rest(180);
  const point = await screen.run((label: string, scope: string) => {
    const root = [...document.querySelectorAll(scope)].at(-1) ?? document;
    const hit = [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=menuitem], [role=option]")]
      .find(one => one.getClientRects().length > 0 && getComputedStyle(one).visibility === "visible" && [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent?.trim()].includes(label))!;
    hit.scrollIntoView({ block: "nearest" });
    const box = hit.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, label, scope);
  await screen.click(point);
}

async function openBoard(t: TestContext, view: BoardView) {
  const ask = new URLSearchParams({ data: "ugly", lang: "en", team: "", view: JSON.stringify(view) });
  const screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(1280, 900);
  await until(screen, "board ready", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"));
  const keys = new Map<string, string>(await screen.run(() => [...board.keys]));
  return { screen, keys };
}

async function openDetail(t: TestContext) {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=en`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(1280, 900);
  await until(screen, "detail ready", () => typeof detail !== "undefined");
  return screen;
}

describe("task feature proofs in Chrome", { concurrency: 2 }, () => {
  test("due date calendar offers quick choices, picks a calendar day, and clears the day in board and detail", { timeout: 55_000, tags: ["task.due"] }, async t => {
    const { screen, keys } = await openBoard(t, { layout: "table", group: null, levels: false, order: [{ field: "title", direction: "asc" }], fields: ["status", "due", "priority"] });
    const id = await screen.run(() => [...board.keys].find(([raw, key]) => {
      const row = board.get(raw);
      return row.status === "todo" && document.querySelector(`[data-id="item:0:${key}"] [data-fact=due] .orbit-editable-word`);
    })![0]);
    const dueButton = `[data-id="item:0:${keys.get(id)!}"] [data-fact=due] .orbit-editable-word`;

    await screen.click(await screen.at(dueButton));
    await until(screen, "calendar with quick choices", () => {
      const layer = document.querySelector('.orbit-layer[data-kind="popover"]');
      return Boolean(layer?.querySelector("[data-day]") && layer.textContent?.includes("Today") && layer.textContent?.includes("Tomorrow") && layer.textContent?.includes("Next week"));
    });

    const quickTexts = await screen.run(() => [...document.querySelectorAll<HTMLElement>('.orbit-layer[data-kind="popover"] button')].map(b => b.innerText.trim()).filter(Boolean));
    ok(quickTexts.includes("Today"), `expected Today in ${JSON.stringify(quickTexts)}`);
    ok(quickTexts.includes("Tomorrow"), `expected Tomorrow in ${JSON.stringify(quickTexts)}`);
    ok(quickTexts.includes("Next week"), `expected Next week in ${JSON.stringify(quickTexts)}`);

    const expectedTomorrow = await screen.run(() => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    await clickLabel(screen, "Tomorrow");
    await until(screen, "due set to tomorrow", (id: string, want: string) => board.get(id).due === want && !document.querySelector('.orbit-layer[data-kind="popover"]'), id, expectedTomorrow);
    strictEqual(await screen.run((id: string) => board.get(id).due, id), expectedTomorrow);

    await screen.rest(120);
    await screen.click(await screen.at(dueButton));
    await until(screen, "calendar grid", () => {
      const cells = [...document.querySelectorAll<HTMLElement>('.orbit-layer[data-kind="popover"] [data-day]')];
      return cells.length >= 28 && getComputedStyle(cells[0]!).visibility === "visible";
    });
    await screen.rest(180);
    const chosenDay = await screen.run((notDay: string) => {
      const cell = [...document.querySelectorAll<HTMLElement>('.orbit-layer[data-kind="popover"] [data-day]')].find(el => el.dataset["day"] && el.dataset["day"] !== notDay && !el.hasAttribute("disabled") && !el.hasAttribute("data-outside"))!;
      cell.scrollIntoView({ block: "nearest" });
      const box = cell.getBoundingClientRect();
      return { day: cell.dataset["day"]!, x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, expectedTomorrow);
    await screen.click({ x: chosenDay.x, y: chosenDay.y });
    await until(screen, "due set from calendar grid", (id: string, want: string) => board.get(id).due === want && !document.querySelector('.orbit-layer[data-kind="popover"]'), id, chosenDay.day);

    await screen.rest(120);
    await screen.click(await screen.at(dueButton));
    await until(screen, "clear date button", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent?.includes("Clear date")));
    await clickLabel(screen, "Clear date");
    await until(screen, "due cleared", (id: string) => board.get(id).due === null && !document.querySelector('.orbit-layer[data-kind="popover"]'), id);
    strictEqual(await screen.run((id: string) => board.get(id).due, id), null);
    deepStrictEqual(await screen.run(() => board.errors), []);

    const detailScreen = await openDetail(t);
    const [key] = await detailScreen.run(() => detail.make({ title: "Check due in detail" }));
    await detailScreen.run(async (k: TaskKey) => { await detail.open(k); }, key!);
    await until(detailScreen, "dialog visible", () => {
      const d = document.querySelector(".orbit-dialog");
      return d !== null && getComputedStyle(d).visibility === "visible";
    });
    const detailDuePoint = () => detailScreen.run(() => {
      const hit = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-editable-word")].find(el => el.textContent?.trim().startsWith("Due date:"))!;
      hit.scrollIntoView({ block: "nearest" });
      const box = hit.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    await detailScreen.click(await detailDuePoint());
    await until(detailScreen, "detail date calendar", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"] [data-day]') && document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent?.includes("Tomorrow")));
    await clickLabel(detailScreen, "Tomorrow");
    await until(detailScreen, "detail due saved", (k: TaskKey, want: string) => detail.get(k)?.due === want && !document.querySelector('.orbit-layer[data-kind="popover"]'), key!, expectedTomorrow);
    await detailScreen.rest(120);
    await detailScreen.click(await detailDuePoint());
    await until(detailScreen, "detail due calendar reopen", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent?.includes("Clear date")));
    await clickLabel(detailScreen, "Clear date");
    await until(detailScreen, "detail due cleared", (k: TaskKey) => detail.get(k)?.due === null && !document.querySelector('.orbit-layer[data-kind="popover"]'), key!);
    deepStrictEqual(await detailScreen.run(() => detail.errors), []);
  });

  test("clicking priority offers all five choices (none, low, medium, high, urgent) and persists selection", { timeout: 55_000, tags: ["task.priority"] }, async t => {
    const { screen, keys } = await openBoard(t, { layout: "table", group: null, levels: false, order: [{ field: "title", direction: "asc" }], fields: ["status", "priority", "due"] });
    const id = await screen.run(() => [...board.keys].find(([raw, key]) => {
      const row = board.get(raw);
      return row.status === "todo" && document.querySelector(`[data-id="item:0:${key}"] [data-fact=priority] .orbit-editable-word`);
    })![0]);
    const prioButton = `[data-id="item:0:${keys.get(id)!}"] [data-fact=priority] .orbit-editable-word`;

    await screen.click(await screen.at(prioButton));
    await until(screen, "priority choices", () => document.querySelectorAll(".orbit-layer [role=radio]").length === 5);
    const offered = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=radio]")].map(el => el.innerText.trim()));
    deepStrictEqual([...offered].sort(), ["High", "Low", "Medium", "None", "Urgent"]);

    await clickLabel(screen, "Urgent");
    await until(screen, "priority updated to urgent", (id: string, sel: string) => board.get(id).priority === "urgent" && !document.querySelector('.orbit-layer[data-kind="popover"]') && document.querySelector<HTMLElement>(sel)?.innerText.trim() === "Urgent", id, prioButton);
    strictEqual(await screen.run((sel: string) => document.querySelector<HTMLElement>(sel)?.innerText.trim(), prioButton), "Urgent");

    await screen.click(await screen.at(prioButton));
    await until(screen, "priority choices reopen", () => document.querySelectorAll(".orbit-layer [role=radio]").length === 5);
    await clickLabel(screen, "Low");
    await until(screen, "priority updated to low", (id: string) => board.get(id).priority === "low" && !document.querySelector('.orbit-layer[data-kind="popover"]'), id);

    await screen.click(await screen.at(prioButton));
    await until(screen, "priority choices reopen for none", () => document.querySelectorAll(".orbit-layer [role=radio]").length === 5);
    await clickLabel(screen, "None");
    await until(screen, "priority cleared to none", (id: string) => board.get(id).priority === "none" && !document.querySelector('.orbit-layer[data-kind="popover"]'), id);
    deepStrictEqual(await screen.run(() => board.errors), []);

    const detailScreen = await openDetail(t);
    const [key] = await detailScreen.run(() => detail.make({ title: "Check priority in detail" }));
    await detailScreen.run(async (k: TaskKey) => { await detail.open(k); }, key!);
    await until(detailScreen, "detail visible", () => {
      const d = document.querySelector(".orbit-dialog");
      return d !== null && getComputedStyle(d).visibility === "visible";
    });
    await clickLabel(detailScreen, "Add", ".orbit-dialog");
    await clickLabel(detailScreen, "Priority", ".orbit-layer");
    await until(detailScreen, "detail five priorities", () => document.querySelectorAll(".orbit-layer [role=radio]").length === 5);
    const detailOffered = await detailScreen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=radio]")].map(el => el.innerText.trim()));
    deepStrictEqual([...detailOffered].sort(), ["High", "Low", "Medium", "None", "Urgent"]);
    await clickLabel(detailScreen, "High", ".orbit-layer");
    await until(detailScreen, "detail priority saved", (k: TaskKey) => detail.get(k)?.priority === "high", key!);
    deepStrictEqual(await detailScreen.run(() => detail.errors), []);
  });
});
