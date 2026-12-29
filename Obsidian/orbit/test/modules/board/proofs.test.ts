import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import type { BoardView } from "../../../src/contracts/board.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

interface Known {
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
  readonly orbit: { readonly problems?: readonly unknown[] };
  readonly errors: string[];
  readonly keys: ReadonlyMap<string, string>;
  get(id: string): Known;
  all(): readonly { title: string; status: string; parent: string | null }[];
  change(id: string, set: object): Promise<null>;
  show(input?: object): Promise<void>;
};

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });

const lineOf = (key: string) => `[data-id="item:0:${key}"]`;

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...all: A) => unknown, ...all: A) {
  for (let turn = 0; turn < 150; turn += 1) {
    if (await screen.run(fn, ...all).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`never came: ${what} ${JSON.stringify(await screen.run(() => ({ foot: document.querySelector(".orbit-foot-line")?.textContent, layers: [...document.querySelectorAll(".orbit-layer")].map(one => one.textContent?.slice(0, 300)), said: document.querySelector(".orbit-columns-said")?.textContent, errors: board.errors?.slice(0, 5) })).catch(String))}`);
}

async function clickText(screen: Screen, label: string, scope = '.orbit-layer[data-kind="popover"]', exact = true) {
  await until(screen, `button ${label} in ${scope}`, (label: string, scope: string, exact: boolean) => {
    const root = [...document.querySelectorAll(scope)].at(-1) ?? document;
    return [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=menuitem], [role=menuitemradio], [role=option], [role=switch]")].some(one => {
      if (!one.getClientRects().length || getComputedStyle(one).visibility !== "visible") return false;
      const names = [one.innerText.trim(), one.getAttribute("aria-label") ?? "", one.textContent?.trim() ?? ""];
      return exact ? names.includes(label) : names.some(n => n.startsWith(label));
    });
  }, label, scope, exact);
  await screen.rest(180);
  const point = await screen.run((label: string, scope: string, exact: boolean) => {
    const root = [...document.querySelectorAll(scope)].at(-1) ?? document;
    const hit = [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=menuitem], [role=menuitemradio], [role=option], [role=switch]")].find(one => {
      if (!one.getClientRects().length || getComputedStyle(one).visibility !== "visible") return false;
      const names = [one.innerText.trim(), one.getAttribute("aria-label") ?? "", one.textContent?.trim() ?? ""];
      return exact ? names.includes(label) : names.some(n => n.startsWith(label));
    })!;
    hit.scrollIntoView({ block: "nearest" });
    const box = hit.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, label, scope, exact);
  await screen.click(point);
}

async function openBoard(
  t: TestContext,
  { data = "ugly", team = true, view, size = [1280, 900, false] as readonly [number, number, boolean?] }: {
    readonly data?: string;
    readonly team?: boolean;
    readonly view?: BoardView;
    readonly size?: readonly [number, number, boolean?];
  },
) {
  const ask = new URLSearchParams({ data, lang: "en", ...(team ? { team: "" } : {}), ...(view ? { view: JSON.stringify(view) } : {}) });
  const screen = await chrome.page(`${files.url}/test/modules/board/page/index.html?${ask}`);
  t.after(() => screen.close().catch(() => {}));
  await screen.size(size[0], size[1], size[2] ?? false);
  await until(screen, "board rendered", () => typeof board !== "undefined" && document.querySelectorAll(".orbit-page-body > *").length > 0 && !document.querySelector(".orbit-loading-state"));
  const keys = new Map<string, string>(await screen.run(() => [...board.keys]));
  return { screen, keys };
}

describe("board feature proofs in Chrome", { concurrency: 2 }, () => {
  test("list shows levels, project and parents above rows, facts beside title when wide and below when narrow, never scrolling sideways", { timeout: 55_000, tags: ["board.layout-list"] }, async t => {
    const { screen, keys } = await openBoard(t, { view: { layout: "list", group: "project", levels: true }, size: [1280, 900] });
    const wide = await screen.run(() => {
      const groups = [...document.querySelectorAll<HTMLElement>('.orbit-list-line[data-kind="group"]')];
      const rows = [...document.querySelectorAll<HTMLElement>('.orbit-list-line[data-kind="row"]')];
      const nestedIdx = rows.findIndex((r, i) => i > 0 && Number(r.getAttribute("aria-level")) > Number(rows[i - 1]!.getAttribute("aria-level")));
      const nested = nestedIdx > 0 ? rows[nestedIdx]! : null;
      const parentAbove = nestedIdx > 0 ? rows[nestedIdx - 1]! : null;
      const firstGroup = groups[0] ?? null;
      const firstRowAfterGroup = rows[0] ?? null;
      const rowWithFacts = rows.find(r => r.querySelector("[data-fact]") && r.querySelector(".orbit-list-name"));
      const titleRect = rowWithFacts?.querySelector<HTMLElement>(".orbit-list-name")?.getBoundingClientRect();
      const factRect = rowWithFacts?.querySelector<HTMLElement>("[data-fact]")?.getBoundingClientRect();
      const parentTitleRect = parentAbove?.querySelector<HTMLElement>(".orbit-list-words")?.getBoundingClientRect();
      const childTitleRect = nested?.querySelector<HTMLElement>(".orbit-list-words")?.getBoundingClientRect();
      const sideways = [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, .orbit-list, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length;
      return {
        groupCount: groups.length,
        groupAboveRow: Boolean(firstGroup && firstRowAfterGroup && firstGroup.getBoundingClientRect().bottom <= firstRowAfterGroup.getBoundingClientRect().top + 2),
        nestedLevel: nested ? Number(nested.getAttribute("aria-level")) : 0,
        childBelowParent: Boolean(parentAbove && nested && parentAbove.getBoundingClientRect().bottom <= nested.getBoundingClientRect().top + 2),
        childIndented: Boolean(parentTitleRect && childTitleRect && childTitleRect.left > parentTitleRect.left + 4),
        factsBehindTitle: Boolean(titleRect && factRect && factRect.left >= titleRect.right - 2 && Math.abs((factRect.top + factRect.height / 2) - (titleRect.top + titleRect.height / 2)) <= Math.max(titleRect.height, factRect.height)),
        sideways,
      };
    });
    ok(wide.groupCount > 0, "project headings rendered");
    strictEqual(wide.groupAboveRow, true, "project heading stands above its rows");
    ok(wide.nestedLevel >= 2, `expected nested level >= 2, got ${wide.nestedLevel}`);
    strictEqual(wide.childBelowParent, true, "subtask sits below its parent");
    strictEqual(wide.childIndented, true, "subtask is indented relative to parent");
    strictEqual(wide.factsBehindTitle, true, "facts line up behind the title when wide");
    strictEqual(wide.sideways, 0, "no sideways scroll when wide");

    await screen.run(() => board.show({ view: { layout: "list", group: null, levels: false } }));
    await until(screen, "breadcrumb path on flat list", () => document.querySelectorAll(".orbit-list-line .orbit-path").length > 0);
    const hasParentBreadcrumb = await screen.run(() => document.querySelectorAll(".orbit-list-line .orbit-path").length > 0);
    strictEqual(hasParentBreadcrumb, true, "project and parent path appears above flat rows");

    await screen.size(360, 740, false);
    await screen.run(() => board.show({ view: { layout: "list", group: "project", levels: true } }));
    await until(screen, "narrow list rendered", () => document.querySelectorAll('.orbit-list-line[data-kind="row"] .orbit-list-under .orbit-list-fact').length > 0);
    await screen.rest(120);
    const narrow = await screen.run(() => {
      const row = [...document.querySelectorAll<HTMLElement>('.orbit-list-line[data-kind="row"]')].find(r => r.querySelector(".orbit-list-under .orbit-list-fact") && r.querySelector(".orbit-list-words"))!;
      const titleRect = row.querySelector<HTMLElement>(".orbit-list-words")!.getBoundingClientRect();
      const factRect = row.querySelector<HTMLElement>(".orbit-list-under .orbit-list-fact")!.getBoundingClientRect();
      const sideways = [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, .orbit-list, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length;
      return {
        factsBelowTitle: factRect.top >= titleRect.bottom - 2,
        sideways,
      };
    });
    strictEqual(narrow.factsBelowTitle, true, "facts drop below the title when narrow");
    strictEqual(narrow.sideways, 0, "no sideways scroll at 360 px");
    ok(keys.size > 0);
    deepStrictEqual(await screen.run(() => board.errors), []);
  });

  test("foot line names finished, canceled, archived and filtered tasks, and clicking each brings them back", { timeout: 55_000, tags: ["board.hidden-said"] }, async t => {
    const { screen, keys } = await openBoard(t, { view: { layout: "list" } });
    const leafId = await screen.run(() => [...board.keys].find(([id, key]) => {
      const row = board.get(id);
      return row.status === "todo" && !board.all().some(other => other.parent === key) && document.querySelector(`[data-id="item:0:${key}"]`);
    })![0]);
    const leafSel = lineOf(keys.get(leafId)!);
    await screen.click(await screen.at(`${leafSel} .orbit-unfolding-action`));
    await clickText(screen, "Archive");
    await until(screen, "task archived", (id: string) => board.get(id).archived === true, leafId);
    await until(screen, "toast cleared or foot ready", () => {
      const close = [...document.querySelectorAll<HTMLElement>(".orbit-foot-line button")].find(b => b.innerText.trim() === "Close");
      close?.click();
      return !close && Boolean(document.querySelector(".orbit-foot-line")?.textContent?.includes("archived"));
    });

    await until(screen, "foot names done, canceled and archived", () => {
      const text = document.querySelector(".orbit-foot-line")?.textContent ?? "";
      return ["done", "canceled", "archived"].every(part => text.includes(part));
    });

    await clickText(screen, "Show finished ones", ".orbit-foot-line");
    await until(screen, "done shown", () => {
      const summary = document.querySelector(".orbit-foot-line .orbit-sentence-pattern")?.textContent ?? "";
      return summary.length > 0 && !summary.includes("done");
    });

    await clickText(screen, "Show canceled ones", ".orbit-foot-line");
    await until(screen, "canceled shown", () => {
      const summary = document.querySelector(".orbit-foot-line .orbit-sentence-pattern")?.textContent ?? "";
      return summary.length > 0 && !summary.includes("canceled");
    });

    await clickText(screen, "Show archived ones", ".orbit-foot-line");
    await until(screen, "archived shown", (sel: string) => {
      const summary = document.querySelector(".orbit-foot-line .orbit-sentence-pattern")?.textContent ?? "";
      return summary.length > 0 && !summary.includes("archived") && Boolean(document.querySelector(sel));
    }, leafSel);

    await clickText(screen, "Overdue", ".orbit-page-controls", false);
    await until(screen, "foot names filtered tasks", () => (document.querySelector(".orbit-foot-line .orbit-sentence-pattern")?.textContent ?? "").includes("left out by filters"));

    await clickText(screen, "Clear all", ".orbit-foot-line");
    await until(screen, "filtered tasks restored", () => {
      const summary = document.querySelector(".orbit-foot-line .orbit-sentence-pattern")?.textContent ?? "";
      return summary.length > 0 && !summary.includes("left out by filters");
    });
    deepStrictEqual(await screen.run(() => board.errors), []);
  });

  test("all ten fields can be changed in place in list rows, table cells, and column cards by pointer, touch, and keyboard, and by agent in solo mode", { timeout: 60_000, tags: ["board.in-place"] }, async t => {
    const allFields = ["status", "due", "assignees", "priority", "project", "start", "estimate", "tags", "parents", "acceptor"] as const;
    const { screen, keys } = await openBoard(t, { view: { layout: "table", group: null, levels: false, fields: [...allFields] }, size: [1400, 900] });
    const targetId = await screen.run(() => [...board.keys].find(([id, key]) => {
      const row = board.get(id);
      return row.status === "todo" && !row.archived && !board.all().some(other => other.parent === key) && document.querySelector(`[data-id="item:0:${key}"]`);
    })![0]);
    const rowSel = lineOf(keys.get(targetId)!);
    const cellBtn = (field: string) => `${rowSel} [data-fact="${field}"] .orbit-editable-word`;
    const closeLayer = () => until(screen, "layer closed", () => !document.querySelector('.orbit-layer[data-kind="popover"]'));

    await screen.click(await screen.at(cellBtn("status")));
    await clickText(screen, "Start");
    await until(screen, "table status changed", (id: string) => board.get(id).status === "in-progress", targetId);
    await closeLayer();

    await screen.click(await screen.at(cellBtn("due")));
    await clickText(screen, "Tomorrow");
    await until(screen, "table due changed", (id: string) => board.get(id).due !== null, targetId);
    await closeLayer();

    await screen.click(await screen.at(cellBtn("priority")));
    await clickText(screen, "High");
    await until(screen, "table priority changed", (id: string) => board.get(id).priority === "high", targetId);
    await closeLayer();

    await screen.click(await screen.at(cellBtn("estimate")));
    await until(screen, "estimate input", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"] input')));
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-layer[data-kind="popover"] input')!; input.focus(); input.select(); });
    await screen.key("Backspace");
    await screen.type("5");
    await screen.key("Enter");
    await until(screen, "table estimate changed", (id: string) => board.get(id).estimate === 5, targetId);
    await closeLayer();

    await screen.click(await screen.at(cellBtn("start")));
    await clickText(screen, "Today");
    await closeLayer();
    const startText = await screen.run((sel: string) => document.querySelector<HTMLElement>(sel)?.innerText.trim() ?? "", cellBtn("start"));
    ok(startText.length > 0 && startText !== "No date", `expected start date text, got ${startText}`);

    for (const pickField of ["assignees", "project", "tags", "parents", "acceptor"] as const) {
      await screen.click(await screen.at(cellBtn(pickField)));
      await until(screen, `picker options for ${pickField}`, () => {
        const opt = document.querySelector<HTMLElement>('.orbit-layer [role="option"]');
        return Boolean(opt && getComputedStyle(opt).visibility === "visible");
      });
      await screen.rest(180);
      const optionPoint = await screen.run(() => {
        const opt = document.querySelector<HTMLElement>('.orbit-layer [role="option"]')!;
        opt.scrollIntoView({ block: "nearest" });
        const box = opt.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
      await screen.click(optionPoint);
      if (pickField === "assignees" || pickField === "tags") await screen.key("Escape");
      await closeLayer();
    }
    const afterTable = await screen.run((rowSel: string) => ({
      tags: document.querySelector<HTMLElement>(`${rowSel} [data-fact="tags"]`)?.innerText.trim() ?? "",
      acceptor: document.querySelector<HTMLElement>(`${rowSel} [data-fact="acceptor"]`)?.innerText.trim() ?? "",
    }), rowSel);
    ok(afterTable.tags.length > 0 && afterTable.tags !== "No tag", `expected tag set, got ${afterTable.tags}`);
    ok(afterTable.acceptor.length > 0 && afterTable.acceptor !== "No acceptor", `expected acceptor set, got ${afterTable.acceptor}`);

    await screen.run((fields: readonly string[]) => board.show({ view: { layout: "list", group: null, levels: false, fields: [...fields] } }), allFields);
    await until(screen, "list row with editable facts", (sel: string) => document.querySelectorAll(`${sel} .orbit-editable-word`).length >= 8, rowSel);
    await screen.run((sel: string) => { document.querySelector<HTMLElement>(sel)!.focus(); }, rowSel);
    await screen.key("s");
    await clickText(screen, "Pause");
    await until(screen, "list keyboard status changed", (id: string) => board.get(id).status === "todo", targetId);
    await closeLayer();

    await screen.run((sel: string) => { document.querySelector<HTMLElement>(sel)!.focus(); }, `${rowSel} [data-fact="priority"] .orbit-editable-word`);
    await screen.key("Enter");
    await clickText(screen, "Urgent");
    await until(screen, "list keyboard priority changed", (id: string) => board.get(id).priority === "urgent", targetId);
    await closeLayer();

    await screen.run((fields: readonly string[]) => board.show({ view: { layout: "columns", group: "status", fields: [...fields] } }), allFields);
    await until(screen, "columns card editable facts", (sel: string) => document.querySelectorAll(`${sel} .orbit-editable-word`).length >= 6, rowSel);
    const cardEstPoint = await screen.run((sel: string) => {
      const fact = [...document.querySelectorAll<HTMLElement>(`${sel} .orbit-columns-fact`)].find(f => f.textContent?.includes("Estimate"))!;
      const btn = fact.querySelector<HTMLElement>(".orbit-editable-word")!;
      btn.scrollIntoView({ block: "nearest" });
      const box = btn.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, rowSel);
    await screen.click(cardEstPoint);
    await until(screen, "card estimate input", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"] input')));
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-layer[data-kind="popover"] input')!; input.focus(); input.select(); });
    await screen.key("Backspace");
    await screen.type("9");
    await screen.key("Enter");
    await until(screen, "card estimate changed", (id: string) => board.get(id).estimate === 9, targetId);
    await closeLayer();
    deepStrictEqual(await screen.run(() => board.errors), []);

    const tap = async (s: Screen, at: { x: number; y: number }) => { await s.touch("touchStart", at); await s.touch("touchEnd"); await s.rest(240); };
    const wordIn = (s: Screen, rowSel: string, prefix: string) => s.run((sel: string, p: string) => {
      const hit = [...document.querySelectorAll<HTMLElement>(`${sel} .orbit-editable-word`)].find(el => el.textContent?.trim().startsWith(p));
      if (!hit) throw new Error(`missing ${p} in ${sel}`);
      hit.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = hit.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, rowSel, prefix);
    const { screen: touchScreen, keys: touchKeys } = await openBoard(t, { data: "solo", team: false, view: { layout: "list", fields: ["status", "priority", "due", "assignees"] }, size: [360, 740, true] });
    const soloId = await touchScreen.run(() => [...board.keys].find(([id, key]) => board.get(id).status === "todo" && [...document.querySelectorAll<HTMLElement>(`[data-id="item:0:${key}"] .orbit-editable-word`)].some(el => el.textContent?.trim().startsWith("Status:")))![0]);
    const soloSel = lineOf(touchKeys.get(soloId)!);
    await tap(touchScreen, await wordIn(touchScreen, soloSel, "Status:"));
    await clickText(touchScreen, "Start");
    await until(touchScreen, "solo touch status changed", (id: string) => board.get(id).status === "in-progress", soloId);
    await until(touchScreen, "solo status layer closed", () => !document.querySelector('.orbit-layer[data-kind="popover"]'));
    const soloAgentId = await touchScreen.run(() => [...board.keys].find(([, key]) => [...document.querySelectorAll<HTMLElement>(`[data-id="item:0:${key}"] .orbit-editable-word`)].some(el => el.textContent?.trim().startsWith("Agent:")))![0]);
    const soloAgentSel = lineOf(touchKeys.get(soloAgentId)!);
    const beforeAgents = await touchScreen.run((id: string) => board.get(id).assignees, soloAgentId);
    await tap(touchScreen, await wordIn(touchScreen, soloAgentSel, "Agent:"));
    await until(touchScreen, "solo agent picker options", () => document.querySelectorAll('.orbit-layer [role="option"]').length > 0);
    const soloOptions = await touchScreen.run(() => [...document.querySelectorAll<HTMLElement>('.orbit-layer [role="option"]')].map(el => el.innerText.trim()));
    ok(soloOptions.some(name => name.includes("AlphainO")), `expected agents in solo picker, got ${JSON.stringify(soloOptions)}`);
    ok(!soloOptions.some(name => name.includes("林澈")), `solo picker must not show human person, got ${JSON.stringify(soloOptions)}`);
    const agentPick = await touchScreen.run(() => {
      const opt = [...document.querySelectorAll<HTMLElement>('.orbit-layer [role="option"]')].find(el => el.getAttribute("aria-selected") !== "true")
        ?? document.querySelector<HTMLElement>('.orbit-layer [role="option"]')!;
      opt.scrollIntoView({ block: "nearest" });
      const box = opt.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    await touchScreen.click(agentPick);
    await touchScreen.key("Escape");
    await until(touchScreen, "solo agent updated", (id: string, prev: number) => board.get(id).assignees !== prev && !document.querySelector('.orbit-layer[data-kind="popover"]'), soloAgentId, beforeAgents);
    deepStrictEqual(await touchScreen.run(() => board.errors), []);
  });

  test("keyboard operates board actions and announces lists, moves, and refusals for screen readers", { timeout: 55_000, tags: ["board.keyboard"] }, async t => {
    const { screen, keys } = await openBoard(t, { view: { layout: "list" } });
    const listAria = await screen.run(() => {
      const grid = document.querySelector<HTMLElement>('.orbit-list[role="treegrid"]');
      const row = grid?.querySelector<HTMLElement>('.orbit-list-line[data-kind="row"]');
      return {
        hasGrid: Boolean(grid),
        rowCount: Number(grid?.getAttribute("aria-rowcount") ?? 0),
        role: row?.getAttribute("role"),
        level: Number(row?.getAttribute("aria-level") ?? 0),
        posInSet: Number(row?.getAttribute("aria-posinset") ?? 0),
        setSize: Number(row?.getAttribute("aria-setsize") ?? 0),
      };
    });
    strictEqual(listAria.hasGrid, true);
    ok(listAria.rowCount > 1);
    strictEqual(listAria.role, "row");
    ok(listAria.level >= 1);
    ok(listAria.posInSet >= 1);
    ok(listAria.setSize >= 1);

    const firstKey = await screen.run(() => document.querySelector<HTMLElement>('.orbit-list-line[data-kind="row"]')?.dataset["id"] ?? "");
    ok(firstKey);
    const focusFirst = () => screen.run((id: string) => { document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.focus(); }, firstKey);

    await focusFirst();
    await screen.key("ArrowDown");
    const movedFocus = await screen.run((first: string) => document.activeElement?.getAttribute("data-id") !== first, firstKey);
    strictEqual(movedFocus, true, "ArrowDown moves focus to the next row");

    for (const [shortcut, expectedText] of [["f", "Filter"], ["n", "Create"], ["s", "Done"], ["d", "Tomorrow"], ["a", "Search"], ["p", "Search"]] as const) {
      await focusFirst();
      await screen.key(shortcut);
      await until(screen, `shortcut ${shortcut} opens ${expectedText}`, (want: string) => {
        const layer = document.querySelector(".orbit-layer");
        return Boolean(layer && (layer.textContent?.includes(want) || layer.querySelector("input")));
      }, expectedText);
      await screen.key("Escape");
      await until(screen, `Escape closes ${shortcut}`, () => !document.querySelector('.orbit-layer[data-kind="popover"]'));
    }

    await focusFirst();
    await screen.run((id: string) => {
      const row = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
      row.focus();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    }, firstKey);
    await until(screen, "row actions open", () => Boolean(document.querySelector(".orbit-layer")?.textContent?.includes("Open the task")));
    await screen.key("Escape");
    await until(screen, "actions closed", () => !document.querySelector('.orbit-layer[data-kind="popover"]'));

    await focusFirst();
    await screen.key("/");
    await until(screen, "slash focuses search", () => document.activeElement?.tagName === "INPUT");
    await screen.key("Escape");

    const movableId = await screen.run(() => [...board.keys].find(([id, key]) => {
      const row = board.get(id);
      return row.status === "todo" && !board.all().some(other => other.parent === key);
    })![0]);
    const movableSel = lineOf(keys.get(movableId)!);

    await screen.run(() => board.show({ view: { layout: "columns" } }));
    await until(screen, "columns ready", (sel: string) => Boolean(document.querySelector(sel)), movableSel);
    await screen.run((sel: string) => { document.querySelector<HTMLElement>(sel)!.focus(); }, movableSel);
    await screen.key(" ");
    await until(screen, "lift announced in status live region", () => {
      const said = document.querySelector<HTMLElement>('.orbit-columns-said[role="status"]')?.textContent ?? "";
      return said.includes("Picked up");
    });
    await screen.key("ArrowRight");
    await until(screen, "target column announced", () => {
      const said = document.querySelector<HTMLElement>('.orbit-columns-said[role="status"]')?.textContent ?? "";
      return said.includes("Move to");
    });
    await screen.key(" ");
    await until(screen, "card moved by keyboard", (id: string) => board.get(id).status === "in-progress", movableId);
    await until(screen, "toast announces completed move", () => {
      const statuses = [...document.querySelectorAll<HTMLElement>('[role="status"]')].map(el => el.textContent ?? "");
      return statuses.some(s => s.includes("In progress"));
    });

    await screen.key("Control+z");
    await until(screen, "Mod+Z undoes move", (id: string) => board.get(id).status === "todo", movableId);

    await screen.run((sel: string) => {
      const card = document.querySelector<HTMLElement>(sel)!;
      card.focus();
      card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    }, movableSel);
    await clickText(screen, "Archive");
    await until(screen, "archived for refusal test", (id: string) => board.get(id).archived === true, movableId);
    await screen.run(() => board.show({ view: { layout: "columns", showArchived: true } }));
    await until(screen, "archived lane or strip in columns", () => Boolean(document.querySelector('[data-lane="archived"]')));
    const isArchivedStrip = await screen.run(() => Boolean(document.querySelector('.orbit-columns-strip[data-lane="archived"]')));
    if (isArchivedStrip) {
      await screen.run(() => { document.querySelector<HTMLElement>('.orbit-columns-strip[data-lane="archived"]')!.focus(); });
      await screen.key("Enter");
    }
    await until(screen, "archived card visible in columns", (sel: string) => Boolean(document.querySelector(sel)), movableSel);
    await screen.run((sel: string) => { document.querySelector<HTMLElement>(sel)!.focus(); }, movableSel);
    await screen.key(" ");
    await screen.key("ArrowLeft");
    await until(screen, "refusal announced in status live region", () => {
      const said = document.querySelector<HTMLElement>('.orbit-columns-said[role="status"]')?.textContent ?? "";
      return said.includes("archived");
    });
    await screen.key("Escape");
    deepStrictEqual(await screen.run(() => board.errors), []);
  });

  test("columns group by the selected grouping, fit in window with counts, ends and strips, and persist keyboard-resized widths", { timeout: 55_000, tags: ["board.layout-lanes"] }, async t => {
    const { screen } = await openBoard(t, { view: { layout: "columns" }, size: [1280, 900] });
    const statusView = await screen.run(() => ({
      sideways: [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, .orbit-columns, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length,
      counts: document.querySelectorAll(".orbit-columns-count").length,
      foots: document.querySelectorAll(".orbit-columns-foot").length,
      strips: [...document.querySelectorAll<HTMLElement>(".orbit-columns-strip")].map(el => el.dataset["lane"]),
    }));
    strictEqual(statusView.sideways, 0, "columns fit in the window");
    ok(statusView.counts >= 3, "each column shows its count");
    ok(statusView.foots >= 1, "open columns show where they end");
    ok(statusView.strips.includes("done"), "finished column stands as a strip");

    await clickText(screen, "Display", ".orbit-page-tools");
    await until(screen, "Display popover", () => Boolean(document.querySelector('.orbit-layer[data-kind="popover"]')?.textContent?.includes("Group by")));
    await clickText(screen, "Status");
    await clickText(screen, "Priority");
    await until(screen, "submenu closed", () => document.querySelectorAll(".orbit-layer").length <= 1);
    if (await screen.run(() => document.querySelectorAll(".orbit-layer").length > 0)) await screen.key("Escape");
    await until(screen, "columns grouped by priority", () => {
      const lanes = [...document.querySelectorAll<HTMLElement>("[data-lane]")].map(el => el.dataset["lane"]);
      return lanes.includes("urgent") || lanes.includes("high");
    });

    const grouped = await screen.run(() => {
      const lanes = [...document.querySelectorAll<HTMLElement>("[data-lane]")].map(el => el.dataset["lane"]);
      const openLane = document.querySelector<HTMLElement>(".orbit-columns-lane[data-lane]")!;
      const sideways = [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page-body, .orbit-columns, body")].filter(el => el.scrollWidth > el.clientWidth + 1).length;
      return { lanes, firstOpenLane: openLane.dataset["lane"]!, sideways };
    });
    ok(grouped.lanes.includes("high") || grouped.lanes.includes("urgent"), `expected priority lanes, got ${JSON.stringify(grouped.lanes)}`);
    strictEqual(grouped.sideways, 0, "priority-grouped columns fit in the window");

    const laneId = grouped.firstOpenLane;
    const widthOf = (lane: string) => screen.run((lane: string) => Math.round(document.querySelector(`.orbit-columns-lane[data-lane="${lane}"]`)!.getBoundingClientRect().width), lane);
    const before = await widthOf(laneId);
    await screen.run((lane: string) => {
      const head = document.querySelector<HTMLElement>(`.orbit-columns-lane[data-lane="${lane}"] .orbit-columns-head`)!;
      head.focus();
    }, laneId);
    await screen.key("Shift+ArrowRight");
    await screen.rest(80);
    const afterKey = await widthOf(laneId);
    ok(afterKey > before + 5, `expected Shift+ArrowRight to widen column: ${before} -> ${afterKey}`);

    await screen.run(() => board.show({ view: { layout: "columns", group: "priority" } }));
    await until(screen, "priority columns reopened", (lane: string) => Boolean(document.querySelector(`.orbit-columns-lane[data-lane="${lane}"]`)), laneId);
    await screen.rest(80);
    const reopened = await widthOf(laneId);
    ok(Math.abs(reopened - afterKey) <= 2, `expected persisted width ${afterKey}, got ${reopened}`);
    deepStrictEqual(await screen.run(() => board.errors), []);
  });
});
