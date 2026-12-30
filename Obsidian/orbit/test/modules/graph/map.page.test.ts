import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { BoardView } from "../../../src/contracts/board.ts";
import { assertSteps } from "../../kit/steps.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

interface KnownTask {
  readonly key: string;
  readonly title: string;
  readonly status: string;
  readonly due: string | null;
  readonly parent: string | null;
  readonly prerequisites: readonly string[];
}

declare const graphPage: {
  readonly errors: string[];
  readonly keys: ReadonlyMap<string, string>;
  readonly host: { readonly language: { value: "zh" | "en" } };
  wear(theme: string, size: string): void;
  show(input?: object): Promise<void>;
  get(id: string): KnownTask | undefined;
  change(id: string, set: object): Promise<null>;
  end(): void;
};

type Ask = {
  readonly data?: string;
  readonly team?: true;
  readonly lang?: "zh" | "en";
  readonly theme?: "orbit-light" | "orbit-dark";
  readonly size?: readonly [number, number, boolean?];
  readonly fontSize?: string;
  readonly view?: BoardView;
};

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;

before(async () => {
  [files, chrome] = await Promise.all([serve(), openChrome()]);
});

after(() => {
  chrome?.close();
  files?.close();
});

async function until<A extends unknown[]>(screen: Screen, what: string, check: (...args: A) => unknown, ...args: A) {
  return untilTurns(screen, 200, what, check, ...args);
}

async function untilTurns<A extends unknown[]>(screen: Screen, turns: number, what: string, check: (...args: A) => unknown, ...args: A) {
  for (let turn = 0; turn < turns; turn += 1) {
    if (await screen.run(check, ...args).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  const snap = await screen.run(() => ({
    heading: document.querySelector(".orbit-dependency-graph-heading")?.textContent,
    empty: document.querySelector(".orbit-empty-state")?.textContent,
    cards: document.querySelectorAll("[data-map] [data-id]").length,
    rows: document.querySelectorAll(".orbit-step-rows [data-id]").length,
    explains: Boolean(document.querySelector(".orbit-dependency-graph-explains")),
    dialog: Boolean(document.querySelector(".orbit-dialog")),
    hoverNone: matchMedia("(hover: none)").matches,
    chosen: document.querySelector<HTMLElement>("[data-map] [data-chosen]")?.dataset.id ?? null,
    errors: typeof graphPage !== "undefined" ? graphPage.errors.slice(0, 5) : ["graphPage undefined"],
  })).catch(String);
  throw new Error(`never came: ${what} ${JSON.stringify(snap)}`);
}

async function openGraphPage(
  { data = "ugly", team, lang = "zh", theme = "orbit-light", size = [1440, 900], fontSize = "16", view }: Ask,
  work: (screen: Screen, keys: ReadonlyMap<string, string>) => Promise<void>,
) {
  const params = new URLSearchParams({
    data,
    lang,
    theme,
    size: fontSize,
    ...team && { team: "" },
    ...view && { view: JSON.stringify(view) },
  });
  const screen = await chrome.page(`${files.url}/test/modules/graph/page/index.html?${params}`);
  try {
    await screen.size(size[0], size[1], size[2] ?? false);
    if (size[2]) await screen.media({ hover: "none" });
    await untilTurns(
      screen,
      data === "2000" ? 900 : 200,
      "graph page ready",
      () => typeof graphPage !== "undefined"
        && document.querySelectorAll(".orbit-page-body > *").length > 0
        && !document.querySelector(".orbit-loading-state"),
    );
    const keys = new Map(await screen.run(() => [...graphPage.keys]));
    await work(screen, keys);
    assert.deepEqual(await screen.run(() => graphPage.errors), []);
  } finally {
    await screen.close().catch(() => {});
  }
}

async function layoutFaults(screen: Screen): Promise<string[]> {
  return screen.run(() => {
    const found = new Set<string>();
    const root = document.querySelector<HTMLElement>(".orbit-dependency-graph");
    if (!root) return ["missing .orbit-dependency-graph"];
    const place = root.getBoundingClientRect();
    const short = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32);
    const texts = (el: Element) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const boxes: DOMRect[] = [];
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!node.parentElement?.closest("[data-unseen], [hidden]")) {
          range.selectNodeContents(node);
          boxes.push(...range.getClientRects());
        }
      }
      return boxes.filter(b => b.width > 1 && b.height > 1);
    };
    const isNarrow = root.hasAttribute("data-narrow");
    if (isNarrow) {
      if (root.scrollWidth > root.clientWidth + 2) found.add(`narrow overflow: ${root.scrollWidth} > ${root.clientWidth}`);
      for (const el of root.querySelectorAll(".orbit-dependency-graph-head, .orbit-step-rows-item, .orbit-dependency-graph-told")) {
        const box = el.getBoundingClientRect();
        for (const t of texts(el)) {
          if (t.left < place.left - 2 || t.right > place.right + 2) found.add(`narrow text outside: ${short(el)}`);
        }
        if (box.right > place.right + 2) found.add(`narrow box outside: ${short(el)}`);
      }
      return [...found].slice(0, 6);
    }
    const frame = root.querySelector<HTMLElement>(".orbit-dependency-graph-scroller");
    if (!frame) return ["missing scroller"];
    if (frame.scrollWidth > frame.clientWidth + 2) found.add("scroller wider than its place");
    const view = frame.getBoundingClientRect();
    const cells = [...root.querySelectorAll(".orbit-dependency-graph-cell, .orbit-dependency-graph-word")]
      .map(el => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.bottom > view.top && box.top < view.bottom);
    const touch = (a: DOMRect, b: DOMRect, by: number) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > by
      && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by;
    for (let i = 0; i < cells.length; i += 1) {
      for (let j = i + 1; j < cells.length; j += 1) {
        if (touch(cells[i]!.box, cells[j]!.box, 1)) {
          found.add(`${short(cells[i]!.el)} overlaps ${short(cells[j]!.el)}`);
        }
      }
    }
    for (const el of root.querySelectorAll(".orbit-dependency-graph-cell, .orbit-dependency-graph-word, .orbit-dependency-graph-head, .orbit-dependency-graph-top, .orbit-dependency-graph-told")) {
      const box = el.getBoundingClientRect();
      for (const t of texts(el)) {
        if (t.left < box.left - 2 || t.right > box.right + 2 || t.right > place.right + 2) {
          found.add(`text beyond box: ${short(el)}`);
        }
      }
    }
    return [...found].slice(0, 6);
  });
}

async function switchGoal(screen: Screen, titleFragment: string) {
  await screen.click(await screen.at(".orbit-dependency-graph-change"));
  await until(screen, `goal option ${titleFragment}`, (frag: string) =>
    [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")]
      .some(el => el.innerText.includes(frag)), titleFragment);
  const point = await screen.run((frag: string) => {
    const el = [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")]
      .find(one => one.innerText.includes(frag));
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, titleFragment);
  assert.ok(point, `goal option not found: ${titleFragment}`);
  await screen.click(point);
  await until(screen, `heading ${titleFragment}`, (frag: string) =>
    Boolean(document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes(frag)), titleFragment);
  await screen.rest(80);
}

describe("graph-view on the board in Chrome on the real kernel", () => {
  test(
    "ugly.json opens due-first across 1440, 1100, 760 and 360 px touch in both languages and themes without overlap or clipping",
    { timeout: 60_000, tags: ["graph.map", "graph.deciding-chain", "graph.explain", "graph.path-rows"] },
    () => openGraphPage({ data: "ugly", team: true, lang: "zh", theme: "orbit-light", size: [1440, 900] }, async (screen, keys) => {
      await until(screen, "due-first goal U-109", () =>
        Boolean(document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("潮沟演变")));
      await until(screen, "SVG lines rendered", () => document.querySelectorAll(".orbit-dependency-graph svg path").length > 0);
      assert.deepEqual(await layoutFaults(screen), []);

      await switchGoal(screen, "候鸟手册");
      await until(screen, "U-008 card rendered", (id: string) => Boolean(document.querySelector(`[data-map] [data-id="${id}"]`)), keys.get("U-008")!);

      const u008Key = keys.get("U-008")!;
      await screen.click(await screen.at(`[data-map] [data-id="${u008Key}"] .orbit-dependency-graph-sign`));
      await until(screen, "explanation beside at 1440", () => Boolean(document.querySelector(".orbit-dependency-graph[data-beside] .orbit-dependency-graph-explains")));
      await screen.rest(140);
      assert.deepEqual(await layoutFaults(screen), [], "1440 zh light with explanation");
      const details = ".orbit-dependency-graph-explains button[data-fold='details']";
      const step = await screen.run((selector: string) => document.querySelector(selector)?.textContent?.trim(), details);
      assert.ok(step?.includes("步"), "the folded explanation names the step");
      await screen.click(await screen.at(details));
      await until(screen, "the expanded explanation shows the step", (label: string) =>
        Boolean(document.querySelector(".orbit-dependency-graph-explains [role='region']")?.textContent?.includes(label)), step!);
      await screen.click(await screen.at(details));

      await screen.run(() => { graphPage.wear("orbit-dark", "16"); });
      await screen.size(1100, 820);
      await screen.rest(140);
      assert.ok(await screen.run(() => document.querySelector(".orbit-dependency-graph[data-beside]") !== null), "beside at 1100 px size 16");
      assert.deepEqual(await layoutFaults(screen), [], "1100 zh dark size 16");

      await screen.run(() => { graphPage.wear("orbit-dark", "20"); });
      await screen.rest(140);
      assert.equal(await screen.run(() => document.querySelector(".orbit-dependency-graph[data-beside]") !== null), false, "sheet below BESIDE em at 1100 px size 20");
      assert.deepEqual(await layoutFaults(screen), [], "1100 zh dark size 20");

      await screen.run(() => { graphPage.host.language.value = "en"; graphPage.wear("orbit-light", "16"); });
      await screen.size(760, 820);
      await screen.rest(160);
      const at760 = await screen.run(() => {
        const root = document.querySelector<HTMLElement>(".orbit-dependency-graph")!;
        const explains = document.querySelector<HTMLElement>(".orbit-dependency-graph-explains")!;
        return {
          beside: root.hasAttribute("data-beside"),
          share: explains.getBoundingClientRect().height / root.getBoundingClientRect().height,
        };
      });
      assert.equal(at760.beside, false, "below map as sheet at 760 px");
      assert.ok(at760.share <= 0.42, `sheet height ratio ${at760.share}`);
      assert.deepEqual(await layoutFaults(screen), [], "760 en light");

      await screen.size(360, 800, true);
      await screen.rest(200);
      await until(screen, "narrow switches to stepRows at 360 px", () =>
        Boolean(document.querySelector(".orbit-dependency-graph[data-narrow] .orbit-step-rows")));
      assert.deepEqual(await layoutFaults(screen), [], "360 touch en narrow stepRows");

      await screen.size(1024, 768, true);
      await screen.rest(200);
      await until(screen, "map restored at 1024 px", () => document.querySelectorAll("[data-map] [data-id]").length > 0);
      await screen.key("Escape");
      await until(screen, "explanation closed", () => !document.querySelector(".orbit-dependency-graph-explains"));
      await screen.rest(180);
      const tap = async (selector: string) => {
        const point = await screen.run((selector: string) => {
          const name = document.querySelector<HTMLElement>(selector)!;
          name.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          const box = name.getBoundingClientRect();
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          if (!name.contains(document.elementFromPoint(x, y))) throw new Error("Tap would miss " + selector);
          return { x, y };
        }, selector);
        await screen.touch("touchStart", point);
        await screen.touch("touchEnd");
        await screen.rest(180);
      };
      const u006Key = keys.get("U-006")!;
      await tap(`[data-map] [data-id="${u006Key}"] [data-open]`);
      await until(screen, "first finger tap chooses and explains without opening dialog", (id: string) =>
        document.querySelector<HTMLElement>("[data-map] [data-chosen]")?.dataset.id === id &&
        Boolean(document.querySelector(".orbit-dependency-graph-explains")) && !document.querySelector(".orbit-dialog"), u006Key);
      await screen.rest(160);
      await tap(`[data-map] [data-id="${u006Key}"] [data-open]`);
      await until(screen, "second tap on chosen card opens task dialog", () => Boolean(document.querySelector(".orbit-dialog")));
    }),
  );

  test(
    "solo.json shows zero colleague, owner, assignee, roster, or sign-in words in both zh and en",
    { timeout: 50_000, tags: ["graph.map", "graph.explain"] },
    async () => {
      const forbidden = /colleague|assignee|unassigned|roster|sign\s*in|log\s*in|owner|同事|负责人|未分配|成员名册|登录|提出人/i;
      for (const lang of ["zh", "en"] as const) {
        await openGraphPage({ data: "solo", lang, size: [1280, 860] }, async (screen, keys) => {
          await until(screen, "solo map rendered", () => document.querySelectorAll("[data-map] [data-id]").length > 0);
          const firstCard = await screen.run(() => (document.querySelector<HTMLElement>("[data-map] [data-id]")?.dataset.id) ?? "");
          assert.ok(firstCard.length > 0);
          await screen.click(await screen.at(`[data-map] [data-id="${firstCard}"] .orbit-dependency-graph-sign`));
          await until(screen, "solo explanation rendered", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
          await screen.rest(160);
          const mainText = await screen.run(() => document.body.innerText);
          assert.equal(forbidden.test(mainText), false, `solo ${lang} main leaked team word: ${mainText.match(forbidden)?.[0]}`);

          await screen.click(await screen.at(".orbit-dependency-graph-change"));
          await until(screen, "solo goal picker open", () => Boolean(document.querySelector(".orbit-layer")));
          assert.equal(await screen.run(() => Boolean(document.querySelector(".orbit-dependency-graph-explains"))), true, `solo ${lang} explanation stays while the goal list is open`);
          const pickerText = await screen.run(() => document.querySelector<HTMLElement>(".orbit-layer")?.innerText ?? "");
          assert.equal(forbidden.test(pickerText), false, `solo ${lang} picker leaked team word: ${pickerText.match(forbidden)?.[0]}`);
          assert.ok(keys.has("S-001"));
        });
      }
    },
  );

  test(
    "the goal button opens the goal list and choosing a goal shows its way, with and without a chosen card, by pointer and by Enter",
    { timeout: 60_000, tags: ["graph.map", "graph.explain"] },
    () => openGraphPage({ data: "ugly", team: true, lang: "en", size: [1440, 900] }, async screen => {
      await until(screen, "due-first goal U-109", () =>
        Boolean(document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("潮沟演变")));

      const choose = async (fragment: string) => {
        await until(screen, `goal option ${fragment}`, (frag: string) =>
          [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")]
            .some(el => el.innerText.includes(frag)), fragment);
        const point = await screen.run((frag: string) => {
          const option = [...document.querySelectorAll<HTMLElement>(".orbit-layer [role=option], .orbit-layer button, .orbit-layer [data-id]")]
            .find(el => el.innerText.includes(frag));
          if (!option) return null;
          option.scrollIntoView({ block: "nearest" });
          const box = option.getBoundingClientRect();
          return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        }, fragment);
        assert.ok(point, `goal option ${fragment} not found`);
        await screen.click(point);
        await until(screen, `heading shows ${fragment}`, (frag: string) =>
          Boolean(document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes(frag)), fragment);
        await screen.rest(80);
      };

      const openGoals = async (by: "pointer" | "Enter", chosen: boolean) => {
        await screen.rest(160);
        const point = await screen.run(() => {
          const button = document.querySelector<HTMLElement>(".orbit-dependency-graph-change");
          if (!button) return null;
          button.scrollIntoView({ block: "nearest", inline: "nearest" });
          const box = button.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
          return { x, y, hit: button.contains(document.elementFromPoint(x, y)) };
        });
        assert.ok(point?.hit, `goal button reachable by ${by}${chosen ? " with a chosen card" : ""}`);
        if (by === "pointer") await screen.click(point);
        else {
          const focused = await screen.run(() => {
            const button = document.querySelector<HTMLElement>(".orbit-dependency-graph-change");
            button?.focus();
            return document.activeElement === button;
          });
          assert.equal(focused, true, "goal button takes the focus");
          await screen.key("Enter");
        }
        await until(screen, `goal list opens by ${by}${chosen ? " with a chosen card" : ""}`, () => Boolean(document.querySelector(".orbit-layer")));
        assert.equal(await screen.run(() => Boolean(document.querySelector(".orbit-dependency-graph-explains"))), chosen, `explanation ${chosen ? "stays" : "is absent"} while the goal list is open by ${by}`);
      };

      const chooseCard = async () => {
        await screen.rest(160);
        await screen.click(await screen.at("[data-map] [data-id] .orbit-dependency-graph-sign"));
        await until(screen, "chosen card explained", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
      };

      await openGoals("pointer", false);
      await choose("候鸟手册");

      await openGoals("Enter", false);
      await choose("潮沟演变");

      await chooseCard();
      await openGoals("pointer", true);
      await choose("候鸟手册");

      await chooseCard();
      await openGoals("Enter", true);
      await choose("潮沟演变");
    }),
  );

  test(
    "graph.walk keyboard navigation, ARIA roles, parent drill-down, back, and task dialog work end-to-end",
    { timeout: 50_000, tags: ["graph.walk", "graph.collapse", "graph.map"] },
    () => openGraphPage({ data: "ugly", team: true, lang: "en", size: [1440, 900] }, async (screen, keys) => {
      await until(screen, "initial goal", () => Boolean(document.querySelector("[data-map]")));
      await switchGoal(screen, "候鸟手册");

      const u001Key = keys.get("U-001")!;
      const u015Key = keys.get("U-015")!;

      const aria = await screen.run(() => {
        const grid = document.querySelector<HTMLElement>("[data-map]");
        const firstRow = grid?.querySelector<HTMLElement>("[role=row]");
        const firstCell = firstRow?.querySelector<HTMLElement>("[role=gridcell]");
        return {
          gridRole: grid?.getAttribute("role"),
          gridLabelledBy: grid?.getAttribute("aria-labelledby"),
          rowRole: firstRow?.getAttribute("role"),
          cellRole: firstCell?.getAttribute("role"),
          colIndex: firstCell?.getAttribute("aria-colindex"),
          colCount: grid?.getAttribute("aria-colcount"),
        };
      });
      assert.equal(aria.gridRole, "grid");
      assert.ok(aria.gridLabelledBy);
      assert.equal(aria.rowRole, "row");
      assert.equal(aria.cellRole, "gridcell");
      assert.ok(Number(aria.colIndex) >= 1 && Number(aria.colCount) >= 2);

      await screen.run(() => { document.querySelector<HTMLElement>("[data-map] [data-id][tabindex='0']")?.focus(); });
      await screen.key("Home");
      await screen.rest(60);
      const atHome = await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
      assert.ok(atHome, "Home focuses a Now card");

      await screen.key("ArrowDown");
      await screen.rest(60);
      const afterDown = await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
      assert.notEqual(afterDown, atHome, "ArrowDown moves in same step");

      await screen.key("ArrowUp");
      await screen.rest(60);
      assert.equal(await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null), atHome, "ArrowUp returns");

      await screen.key("ArrowRight");
      await screen.rest(60);
      const afterRight = await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
      assert.ok(afterRight && afterRight !== atHome, "ArrowRight moves to follower");

      await screen.key("ArrowLeft");
      await screen.rest(60);
      const afterLeft = await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
      assert.ok(afterLeft && afterLeft !== afterRight, "ArrowLeft moves back to prerequisite");

      await screen.key("End");
      await screen.rest(60);
      assert.equal(await screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null), u001Key, "End focuses goal");

      await screen.key("Enter");
      await until(screen, "first Enter explains goal", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));
      await screen.key("Enter");
      await until(screen, "second Enter opens task dialog", () => Boolean(document.querySelector(".orbit-dialog")));
      await screen.key("Escape");
      await until(screen, "Escape closes task dialog", () => !document.querySelector(".orbit-dialog"));
      await screen.key("Escape");
      await until(screen, "Escape closes explanation", () => !document.querySelector(".orbit-dependency-graph-explains"));
      await screen.rest(140);

      await screen.click(await screen.at(`[data-map] [data-into="${u015Key}"]`));
      await until(screen, "parent drill-down shows back link", () => Boolean(document.querySelector('[data-leads="back"]')));
      await screen.click(await screen.at('[data-leads="back"]'));
      await until(screen, "back returns to U-001", () =>
        Boolean(document.querySelector(".orbit-dependency-graph-heading")?.textContent?.includes("候鸟手册")));
    }),
  );

  test(
    "opened goal, parent trail, and chosen card survive zero-hit search unmount/remount and loose-only search",
    { timeout: 50_000, tags: ["graph.map", "graph.collapse"] },
    () => openGraphPage({ data: "ugly", team: true, lang: "en", size: [1440, 900] }, async (screen, keys) => {
      await until(screen, "initial goal", () => Boolean(document.querySelector("[data-map]")));
      await switchGoal(screen, "候鸟手册");
      const u015Key = keys.get("U-015")!;
      await screen.click(await screen.at(`[data-map] [data-into="${u015Key}"]`));
      await until(screen, "inside U-015", () => Boolean(document.querySelector('[data-leads="back"]')));
      const childCard = await screen.run(() => (document.querySelector<HTMLElement>("[data-map] [data-id]")?.dataset.id) ?? "");
      assert.ok(childCard.length > 0 && childCard !== u015Key);
      await screen.click(await screen.at(`[data-map] [data-id="${childCard}"] .orbit-dependency-graph-sign`));
      await until(screen, "child chosen", () => Boolean(document.querySelector(".orbit-dependency-graph-explains")));

      const setSearch = async (text: string) => {
        await screen.run((value: string) => {
          const input = document.querySelector<HTMLInputElement>(".orbit-page-find input")!;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
          setter.call(input, value);
          input.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }, text);
      };

      await setSearch("zzzz-nothing-matches-this");
      await until(screen, "zero-hit search unmounts graph", () =>
        !document.querySelector(".orbit-dependency-graph") && Boolean(document.querySelector(".orbit-empty-state")));
      await setSearch("");
      await until(screen, "remount restores parent goal, back link, and chosen explanation", (id: string) =>
        Boolean(document.querySelector('[data-leads="back"]'))
        && Boolean(document.querySelector(`[data-map] [data-id="${id}"][aria-selected="true"]`))
        && Boolean(document.querySelector(".orbit-dependency-graph-explains")), childCard);

      await setSearch("排查超长无空格标识符");
      await until(screen, "loose-only search renders emptyGraph", () =>
        Boolean(document.querySelector(".orbit-dependency-graph-empty .orbit-empty-state")));
      await setSearch("");
      await until(screen, "clearing loose-only search restores parent goal and trail", () =>
        Boolean(document.querySelector('[data-leads="back"]'))
        && Boolean(document.querySelector("[data-map]")));
    }),
  );

  test(
    "contradiction explanation marks only the first fault red and settles a cut via seat.does with Undo",
    { timeout: 50_000, tags: ["graph.contradictions", "graph.explain"] },
    () => openGraphPage({ data: "contradictions", lang: "en", size: [1280, 860] }, async (screen, keys) => {
      const t1Key = keys.get("T-1")!;
      const p1Key = keys.get("P-1")!;
      const p2Key = keys.get("P-2")!;
      await until(screen, "T-1 card stands", (id: string) => Boolean(document.querySelector(`[data-map] [data-id="${id}"]`)), t1Key);

      await screen.click(await screen.at(`[data-map] [data-id="${t1Key}"] .orbit-dependency-graph-sign`));
      await until(screen, "explanation lists both contradictions", () =>
        (document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? "").includes("Audit data")
        && (document.querySelector(".orbit-dependency-graph-explains")?.textContent ?? "").includes("Verify schema"));

      const redMarks = await screen.run(() =>
        document.querySelectorAll(".orbit-dependency-graph-explains .orbit-state-mark[data-state='failed']").length);
      assert.equal(redMarks, 1, "only the first contradiction uses red StateMark");

      const beforePrereqs = (await screen.run(() => graphPage.get("T-1")!.prerequisites)).slice().sort();
      assert.deepEqual(beforePrereqs, [p1Key, p2Key].sort());

      const cutBtn = await screen.run(() => {
        const btn = [...document.querySelectorAll<HTMLElement>(".orbit-dependency-graph-explains button")]
          .find(el => el.innerText.includes("Stop waiting for"));
        if (!btn) return null;
        btn.scrollIntoView({ block: "nearest" });
        const box = btn.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
      assert.ok(cutBtn, "settling cut button is shown");
      await screen.click(cutBtn);

      await until(screen, "prerequisite removed in kernel", () => graphPage.get("T-1")!.prerequisites.length === 1);
      await until(screen, "undo toast appears", () =>
        [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-layer button")]
          .some(el => el.innerText.trim() === "Undo"));

      const undoBtn = await screen.run(() => {
        const btn = [...document.querySelectorAll<HTMLElement>(".orbit-toast button, .orbit-layer button")]
          .find(el => el.innerText.trim() === "Undo");
        if (!btn) return null;
        const box = btn.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
      assert.ok(undoBtn, "Undo button is shown");
      await screen.click(undoBtn);

      await until(screen, "Undo restores prerequisite", () => graphPage.get("T-1")!.prerequisites.length === 2);
    }),
  );

  test(
    "loose-only workspace shows emptyGraph with standalone count and primary button switches to board list",
    { timeout: 40_000, tags: ["graph.map"] },
    () => openGraphPage({ data: "loose", lang: "en", size: [1100, 800] }, async screen => {
      await until(screen, "emptyGraph shown", () =>
        Boolean(document.querySelector(".orbit-dependency-graph-empty .orbit-empty-state")));
      const text = await screen.run(() => document.querySelector(".orbit-dependency-graph-empty")?.textContent ?? "");
      assert.ok(text.includes("3 tasks"), `expected standalone count in: ${text}`);
      await screen.click(await screen.at(".orbit-dependency-graph-empty button"));
      await until(screen, "switched to list layout", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 3);
    }),
  );
});

describe("graph-view scale measured alone in Chrome", () => {
  test(
    "opening 2,000 tasks into dependency graph renders under 500 ms with <= 4,000 DOM elements and one task edit redraws one card",
    { timeout: 120_000, tags: ["graph.map", "graph.deciding-chain"] },
    t => openGraphPage({ data: "2000", lang: "en", size: [1440, 900], view: { layout: "list" } }, async screen => {
      await untilTurns(screen, 400, "list ready on 2,000 tasks", () => document.querySelectorAll(".orbit-list-line").length > 5);

      const steps = await screen.countSteps();
      const drawn = await screen.run(async () => {
        const button = [...document.querySelectorAll<HTMLElement>(".orbit-page-views [role=radio]")]
          .find(el => el.innerText.includes("Dependency graph"));
        if (button) {
          button.click();
        } else {
          await graphPage.show({ view: { layout: "graph" } });
        }
        for (let i = 0; i < 200; i += 1) {
          if (document.querySelectorAll("[data-map] [data-id]").length > 0
            && document.querySelectorAll(".orbit-dependency-graph svg path").length > 0) {
            return true;
          }
          await new Promise<void>(done => { requestAnimationFrame(() => done()); });
        }
        return false;
      });
      assertSteps(t, await steps(), 1_200_000, "drawing the graph of 2,000 tasks");
      assert.ok(drawn, "graph rendered on 2,000 tasks");
      const elements = await screen.run(() => document.querySelectorAll("#place *").length);
      assert.ok(elements <= 4000, `DOM elements ${elements} > 4000`);

      const redrawn = await screen.run(async () => {
        const firstCard = document.querySelector<HTMLElement>("[data-map] [data-id]")!;
        const targetKey = firstCard.dataset.id!;
        const targetId = [...graphPage.keys].find(([, k]) => k === targetKey)![0];
        const touched = new Set<string>();
        const observer = new MutationObserver(records => {
          for (const rec of records) {
            const card = (rec.target instanceof Element ? rec.target : rec.target.parentElement)?.closest<HTMLElement>("[data-map] [data-id]");
            if (card?.dataset.id) touched.add(card.dataset.id);
          }
        });
        observer.observe(document.querySelector("[data-map]")!, { subtree: true, childList: true, characterData: true, attributes: true });
        await graphPage.change(targetId, { title: "Updated single card title" });
        for (let i = 0; i < 50; i += 1) {
          if (document.querySelector(`[data-map] [data-id="${targetKey}"]`)?.textContent?.includes("Updated single card title")) break;
          await new Promise(done => setTimeout(done, 20));
        }
        await new Promise(done => setTimeout(done, 100));
        observer.disconnect();
        return {
          touched: [...touched],
          updated: Boolean(document.querySelector(`[data-map] [data-id="${targetKey}"]`)?.textContent?.includes("Updated single card title")),
        };
      });
      assert.equal(redrawn.updated, true);
      assert.equal(redrawn.touched.length, 1, `expected 1 card mutated, got ${redrawn.touched.length}: ${redrawn.touched.join(", ")}`);
    }),
  );
});
