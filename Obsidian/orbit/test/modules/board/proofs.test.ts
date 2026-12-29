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

const lineOf = (key: string) => `[data-id="${key}"]`;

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

  test("the foot has one way back, and More still offers finished, canceled, archived and filtered tasks", { timeout: 55_000, tags: ["board.hidden-said"] }, async t => {
    const { screen, keys } = await openBoard(t, { view: { layout: "list" } });
    const leafId = await screen.run(() => [...board.keys].find(([id, key]) => {
      const row = board.get(id);
      return row.status === "todo" && !board.all().some(other => other.parent === key) && document.querySelector(`[data-id="${key}"]`);
    })![0]);
    const leafSel = lineOf(keys.get(leafId)!);
    await screen.run((sel: string) => { document.querySelector(sel)!.scrollIntoView({ block: "center" }); }, leafSel);
    await screen.rest(120);
    await screen.run((sel: string) => { const one = document.querySelector<HTMLElement>(sel)!; one.focus(); one.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }, leafSel);
    await clickText(screen, "Archive");
    await until(screen, "task archived", (id: string) => board.get(id).archived === true, leafId);
    await until(screen, "toast cleared or foot ready", () => {
      const close = [...document.querySelectorAll<HTMLElement>(".orbit-foot-line button")].find(b => b.innerText.trim() === "Close");
      close?.click();
      return !close && Boolean(document.querySelector(".orbit-foot-line")?.textContent?.includes("finished"));
    });

    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-foot-line button").length), 1);
    await screen.click(await screen.at(".orbit-foot-line button"));
    await until(screen, "done shown", () => document.querySelector(".orbit-foot-line")?.textContent?.includes("Hide finished"));
    await screen.click(await screen.at(".orbit-page-more button"));
    await clickText(screen, "Finished tasks", ".orbit-menu", false);
    for (const id of ["canceled", "archived"]) {
      const selector = `[data-line="board.${id}"]`;
      await until(screen, "choice for " + id, (sel: string) => document.querySelector(sel)?.getAttribute("aria-checked") === "false", selector);
      await screen.click(await screen.at(selector));
      await until(screen, id + " shown", (sel: string) => document.querySelector(sel)?.getAttribute("aria-checked") === "true", selector);
    }
    await screen.key("Escape");
    await screen.key("Escape");
    await until(screen, "archived row is back", (sel: string) => !document.querySelector(".orbit-menu") && document.querySelector(sel), leafSel);
    const total = await screen.run(() => document.querySelector(".orbit-list")!.getAttribute("aria-rowcount"));
    await screen.click(await screen.at("[data-tool='board.filter'] > button"));
    await clickText(screen, "Overdue", ".orbit-popover", false);
    await screen.key("Escape");
    await until(screen, "the filter is named", () => document.querySelector(".orbit-page-counts [data-on]")?.textContent?.includes("Overdue"));
    await screen.click(await screen.at(".orbit-page-counts [data-on]"));
    await until(screen, "filtered tasks restored", (n: string | null) => !document.querySelector(".orbit-page-counts [data-on]") && document.querySelector(".orbit-list")?.getAttribute("aria-rowcount") === n, total);
    deepStrictEqual(await screen.run(() => board.errors), []);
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
    await until(screen, "the card is back in its column", (sel: string) => Boolean(document.querySelector(sel)?.closest('[data-lane="todo"]')), movableSel);
    await screen.rest(120);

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

    await screen.click(await screen.at("[data-tool='board.arrange'] > button"));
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
