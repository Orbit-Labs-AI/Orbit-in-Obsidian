import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import {
  CENTRE_METRICS,
  checkBaseline,
  formatBaselineDiff,
  formatExcesses,
  measureCentre,
  type BaselineEntry,
  type CentreLimits,
  type CentreMeasure,
  type MeasureCentreOptions,
  type MeasuredSurface,
} from "./centre.ts";

const MEASURE_SOURCE = measureCentre.toString();

async function evalCentre(
  screen: Screen,
  html: string,
  css: string,
  selector: string,
  options: MeasureCentreOptions = {},
  beforeMeasure?: string,
): Promise<CentreMeasure> {
  return await screen.run(
    (payload: {
      html: string;
      css: string;
      selector: string;
      options: MeasureCentreOptions;
      fnSource: string;
      beforeMeasure?: string | undefined;
    }) => {
      document.head.innerHTML = '<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0;font-family:system-ui,sans-serif;font-size:16px;color:#1f2328;background:#ffffff;--text-normal:#1f2328;--text-muted:#656d76;--interactive-accent:#7c3aed;--text-accent:#7c3aed;}' + payload.css + "</style>";
      document.body.innerHTML = payload.html;
      if (payload.beforeMeasure) {
        const setup = new Function(payload.beforeMeasure);
        setup();
      }
      const root = document.querySelector(payload.selector);
      if (!root) throw new Error("root not found: " + payload.selector);
      const fn = new Function("return (" + payload.fnSource + ")")() as typeof measureCentre;
      return fn(root, payload.options);
    },
    { html, css, selector, options, fnSource: MEASURE_SOURCE, beforeMeasure },
  );
}

const LIMITS: CentreLimits = { levels: 2, bars: 2, actions: 8, lineKinds: 4, columns: 1, accent: 2 };

function fakeMeasure(counts: Record<(typeof CENTRE_METRICS)[number], number>): CentreMeasure {
  const metrics = Object.fromEntries(
    CENTRE_METRICS.map(m => [
      m,
      {
        count: counts[m],
        limit: LIMITS[m],
        items: Array.from({ length: counts[m] }, (_, i) => ({ words: m + "-" + String(i + 1) })),
      },
    ]),
  ) as unknown as CentreMeasure["metrics"];
  const excesses = CENTRE_METRICS
    .filter(m => metrics[m].count > metrics[m].limit)
    .map(m => ({ metric: m, count: metrics[m].count, limit: metrics[m].limit, items: metrics[m].items }));
  return { kind: "page", viewport: { width: 1100, height: 800 }, metrics, excesses };
}

describe("one-centre baseline ratchet and formatting", () => {
  test("passes when counts stay within limits or match baseline exactly", () => {
    const measured: MeasuredSurface[] = [
      { page: "inbox", size: "1100x800", owner: "talk", measure: fakeMeasure({ levels: 1, bars: 3, actions: 2, lineKinds: 4, columns: 1, accent: 1 }) },
      { page: "settings/general", size: "1100x800", owner: "ui", measure: fakeMeasure({ levels: 2, bars: 1, actions: 0, lineKinds: 4, columns: 1, accent: 2 }) },
    ];
    const baseline: BaselineEntry[] = [
      { page: "inbox", size: "1100x800", owner: "talk", metric: "bars", count: 3, limit: 2, why: "user's word 2026-12-30 09:00" },
    ];
    const diff = checkBaseline(measured, baseline);
    assert.deepEqual(diff.regressions, []);
    assert.deepEqual(diff.improvements, []);
    assert.equal(formatBaselineDiff(diff), "");
  });

  test("fails on new excesses, worsened excesses, lowered excesses, and fixed entries still listed", () => {
    const measured: MeasuredSurface[] = [
      { page: "board/list", size: "1100x800", owner: "work", measure: fakeMeasure({ levels: 2, bars: 4, actions: 9, lineKinds: 4, columns: 1, accent: 10 }) },
      { page: "decisions", size: "1100x800", owner: "work", measure: fakeMeasure({ levels: 2, bars: 3, actions: 2, lineKinds: 4, columns: 1, accent: 1 }) },
      { page: "inbox", size: "1100x800", owner: "talk", measure: fakeMeasure({ levels: 1, bars: 1, actions: 2, lineKinds: 4, columns: 1, accent: 1 }) },
    ];
    const baseline: BaselineEntry[] = [
      { page: "board/list", size: "1100x800", owner: "work", metric: "bars", count: 3, limit: 2, why: "user's word 2026-12-30 09:00" },
      { page: "board/list", size: "1100x800", owner: "work", metric: "accent", count: 14, limit: 2, why: "user's word 2026-12-30 09:00" },
      { page: "decisions", size: "1100x800", owner: "work", metric: "bars", count: 4, limit: 2, why: "user's word 2026-12-30 09:00" },
      { page: "inbox", size: "1100x800", owner: "talk", metric: "bars", count: 3, limit: 2, why: "user's word 2026-12-30 09:00" },
      { page: "gallery/removed#0", size: "1100x800", owner: "ui", metric: "bars", count: 3, limit: 2 },
    ];
    const diff = checkBaseline(measured, baseline);
    assert.equal(diff.regressions.length, 2);
    assert.equal(diff.regressions[0]!.metric, "bars");
    assert.equal(diff.regressions[0]!.baseline, 3);
    assert.equal(diff.regressions[1]!.metric, "actions");
    assert.equal(diff.regressions[1]!.baseline, null);
    assert.equal(diff.improvements.length, 4);
    const formatted = formatBaselineDiff(diff);
    assert.ok(formatted.includes("REGRESSION [work] board/list (1100x800) bars: 4 > limit 2 (was 3)"));
    assert.ok(formatted.includes("REGRESSION [work] board/list (1100x800) actions: 9 > limit 8 (new excess)"));
    assert.ok(formatted.includes("IMPROVED [work] board/list (1100x800) accent: 10 (limit 2, baseline 14) — lower baseline from 14 to 10"));
    assert.ok(formatted.includes("IMPROVED [talk] inbox (1100x800) bars: 1 (limit 2, baseline 3) — now passes; remove from baseline"));
    const excessText = formatExcesses("board/list", "1100x800", measured[0]!.measure);
    assert.ok(excessText.includes('board/list (1100x800): bars = 4 > limit 2 — "bars-1"'));
  });
});


test("an app baseline entry without the user's word is red while gallery entries carry none", () => {
  const measured: MeasuredSurface[] = [
    { page: "board/columns", size: "1100x800", owner: "work", measure: fakeMeasure({ levels: 1, bars: 1, actions: 2, lineKinds: 2, columns: 3, accent: 1 }) },
  ];
  const bare: BaselineEntry[] = [
    { page: "board/columns", size: "1100x800", owner: "work", metric: "columns", count: 3, limit: 1 },
  ];
  const unreasonedDiff = checkBaseline(measured, bare);
  assert.equal(unreasonedDiff.unreasoned.length, 1, "app baseline entry without why is flagged");
  assert.match(formatBaselineDiff(unreasonedDiff), /UNREASONED/);
  const reasoned = checkBaseline(measured, [{ ...bare[0]!, why: '2026-12-29 17:07 "挺好的"' }]);
  assert.equal(reasoned.unreasoned.length, 0);
  const galleryBare = checkBaseline(measured, [{ ...bare[0]!, page: "gallery/columns#0" }]);
  assert.equal(galleryBare.unreasoned.length, 0, "gallery baseline entries need no why");
});

describe("one-centre DOM geometry and computed-style probe in Chrome", () => {
  test("counts all six metrics, enforces exclusions, ignores class names, and separates dialog before/after", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank");
      await screen.size(1100, 800, false);

      const cleanPage = await evalCentre(
        screen,
        `<main id="root">
          <header class="top"><h1>Tasks</h1><button class="main">New task</button><button>Filter</button></header>
          <ul class="rows">
            <li><span>Sort chapter three</span><button>Done</button></li>
            <li><span>Check the scale</span><button>Done</button></li>
          </ul>
        </main>`,
        `#root{padding:16px}
         .top{display:flex;align-items:center;gap:12px;margin-bottom:16px}
         .top h1{font-size:26px;font-weight:700;margin:0}
         button{font-size:14px;padding:6px 10px;background:transparent;border:none;color:#1f2328}
         button.main{background:#7c3aed;color:#ffffff;border-radius:6px}
         .rows{list-style:none;margin:0;padding:0}
         .rows li{display:flex;justify-content:space-between;padding:8px 0}`,
        "#root",
        { kind: "page" },
      );
      assert.deepEqual(cleanPage.excesses, []);
      assert.equal(cleanPage.metrics.levels.count, 1, "a filled button is no surface");
      assert.equal(cleanPage.metrics.bars.count, 1);
      assert.equal(cleanPage.metrics.actions.count, 2);
      assert.equal(cleanPage.metrics.columns.count, 1);
      assert.equal(cleanPage.metrics.accent.count, 1);

      const overAllSix = await evalCentre(
        screen,
        `<main id="root">
          <header class="bar1"><h1>Overview</h1><button class="a">Act 1</button><button class="a">Act 2</button><button class="a">Act 3</button></header>
          <div class="bar2"><button>Act 4</button><button>Act 5</button><button>Act 6</button></div>
          <div class="bar3"><button>Act 7</button><button>Act 8</button><button>Act 9</button></div>
          <div class="cols">
            <section class="card1">
              <div class="card2">
                <div class="card3">
                  <p class="k1">Heading note</p>
                  <p class="k2">Muted detail</p>
                  <p class="k3">Large quote</p>
                  <p class="k4">Tiny caption</p>
                  <p class="k5">Bold warning</p>
                </div>
              </div>
            </section>
            <aside class="side"><p>Side panel with real content of its own for column check.</p></aside>
          </div>
        </main>`,
        `#root{padding:16px}
         .bar1,.bar2,.bar3{display:flex;gap:8px;align-items:center;margin-bottom:8px}
         .bar1 h1{font-size:26px;font-weight:700;margin:0}
         button{font-size:14px;padding:6px 10px;background:transparent;border:none;color:#1f2328}
         button.a{background:#7c3aed;color:#ffffff}
         .cols{display:grid;grid-template-columns:1fr 300px;gap:16px}
         .card1{background:#f6f8fa;border:1px solid #d0d7de;padding:12px}
         .card2{background:#eef2f7;border:1px solid #b6c2cf;padding:12px}
         .card3{background:#ffffff;border:1px solid #8c959f;padding:12px}
         .side{background:#f6f8fa;padding:12px;min-height:120px}
         .k1{font-size:20px;font-weight:700;color:#1f2328;margin:4px 0}
         .k2{font-size:14px;font-weight:400;color:#656d76;margin:4px 0}
         .k3{font-size:18px;font-weight:400;color:#1f2328;margin:4px 0}
         .k4{font-size:12px;font-weight:400;color:#0a6640;margin:4px 0}
         .k5{font-size:16px;font-weight:700;color:#b42318;margin:4px 0}`,
        "#root",
        { kind: "page" },
      );
      const excessMap = new Map(overAllSix.excesses.map(e => [e.metric, e]));
      for (const m of CENTRE_METRICS) assert.ok(excessMap.has(m), "expected excess on " + m);
      assert.ok(overAllSix.metrics.levels.count >= 3);
      assert.ok(overAllSix.metrics.bars.count >= 3);
      assert.equal(overAllSix.metrics.actions.count, 9);
      assert.ok(overAllSix.metrics.lineKinds.count >= 5);
      assert.equal(overAllSix.metrics.columns.count, 2);
      assert.equal(overAllSix.metrics.accent.count, 3);
      assert.ok(overAllSix.metrics.actions.items.some(i => i.words === "Act 1"));
      assert.ok(overAllSix.metrics.accent.items.some(i => i.words === "Act 3"));

      const openedBesideWide = await evalCentre(
        screen,
        `<main id="root">
          <header><h1>List</h1></header>
          <div class="cols">
            <section class="c1"><p>Primary list column content with enough height and text.</p></section>
            <section class="c2"><p>Detail pane opened beside the list on wide screen.</p></section>
          </div>
        </main>`,
        `#root{padding:16px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}.c1,.c2{min-height:120px}`,
        "#root",
        { kind: "page", openedBeside: true },
      );
      assert.equal(openedBesideWide.metrics.columns.count, 2);
      assert.equal(openedBesideWide.metrics.columns.limit, 2);
      assert.ok(!openedBesideWide.excesses.some(e => e.metric === "columns"));

      const flat = await evalCentre(
        screen,
        `<main id="root">
          <h1>Board</h1>
          <div class="acts"><button class="flat">Filter</button><button class="flat">Display</button><button class="main">New task</button></div>
          <div class="tabs"><button>Today</button><button>List</button></div>
          <p>Written in <a href="#note" class="flat">Harbour</a>.</p>
        </main>`,
        `#root{padding:16px}.acts,.tabs{display:flex;gap:8px;margin:12px 0}
         button{font-size:14px;padding:6px 10px;background:transparent;border:none;color:#1f2328}
         .flat{color:#7c3aed}.main{background:#7c3aed;color:#fff}`,
        "#root",
        { kind: "page" },
      );
      assert.deepEqual(flat.metrics.accent.items.map(i => i.words), ["New task", "Harbour"], "a flat button wears the accent; what is filled and what is no button counts");
      assert.equal(flat.metrics.lineKinds.items.filter(i => i.detail?.startsWith("controls")).length, 1, "flat buttons and tabs are one kind of line");

      const named = (id: string, control: string, says = true) => '<div role="group" class="set" aria-labelledby="' + id + '-n"' + (says ? ' aria-describedby="' + id + '-w"' : "") + '><div><span class="name" id="' + id + '-n">Name ' + id + '</span><p class="what" id="' + id + '-w">What ' + id + ' does, and what follows from it.</p></div><div>' + control + "</div></div>";
      const rowsStyle = "#root{padding:16px}.set{display:grid;grid-template-columns:1fr auto;padding:16px 0}.name{font-size:14px;font-weight:600}.what{font-size:12.5px;color:#656d76;margin:4px 0 0}button{font-size:14px;background:none;border:none}.on{color:#7c3aed}";
      const settings = await evalCentre(screen, '<main id="root"><h1>General</h1>' + named("a", "<button>English</button>") + named("b", '<button class="on">Open</button>') + "</main>", rowsStyle, "#root", { kind: "page" });
      assert.deepEqual(settings.metrics.lineKinds.items.map(i => i.detail?.split(" ")[0]).sort(), ["heading", "row"], "a name with its explanation and its control is one kind of line");
      const unexplained = await evalCentre(screen, '<main id="root"><h1>General</h1>' + named("a", "<button>English</button>", false) + "</main>", rowsStyle, "#root", { kind: "page" });
      assert.ok(unexplained.metrics.lineKinds.count > 2, "a group that does not say which words explain it is counted line by line");

      const figStyle = "#root{padding:16px}header,.views,.acts{display:flex;gap:12px;margin-bottom:10px}h1{font-size:22px;margin:0}button{font-size:14px;padding:4px 8px;background:none;border:none}.fig-head{display:flex;gap:6px;align-items:center}.fig-val{font-size:22px;font-weight:700;margin:4px 0}";
      const figureGroup = await evalCentre(
        screen,
        `<main id="root">
          <header><h1>Statistics</h1><button>More</button></header>
          <div class="views" role="radiogroup"><button role="radio">7 days</button><button role="radio">30 days</button></div>
          <div role="group" aria-labelledby="fig-n">
            <div class="fig-head"><span id="fig-n">My words</span><button>How it is counted</button></div>
            <p class="fig-val">0 words</p>
          </div>
        </main>`,
        figStyle,
        "#root",
        { kind: "page" },
      );
      assert.equal(figureGroup.metrics.bars.count, 2, "a named group holding the first paragraph begins content at the group top");

      const controlGroup = await evalCentre(
        screen,
        `<main id="root">
          <header><h1>Tasks</h1><button>More</button></header>
          <div class="views" role="radiogroup"><button role="radio">List</button><button role="radio">Board</button></div>
          <div class="acts" role="group" aria-label="Filters"><button>Open</button><button>Mine</button></div>
          <p>Main paragraph below the filter bar.</p>
        </main>`,
        figStyle,
        "#root",
        { kind: "page" },
      );
      assert.equal(controlGroup.metrics.bars.count, 3, "a named group of controls only stays counted as a bar");

      const sixKindsHtml = `<main id="root">
        <h1>Notifications</h1>
        <p class="intro">Manage system notification banners on this device.</p>
        <div role="group" class="set" aria-labelledby="s-n" aria-describedby="s-w"><div><span class="name" id="s-n">System banners</span><p class="what" id="s-w">Controls whether banners appear.</p></div><div><button>On</button></div></div>
        <div role="status" class="banner">Banners have not been tested yet.</div>
        <p class="sub">Notification events</p>
        <p class="tiny">Choose which events trigger notifications.</p>
      </main>`;
      const sixKindsCss = "#root{padding:16px}h1{font-size:22px;font-weight:700;margin:0 0 8px}.intro{font-size:14px;color:#656d76;margin:0 0 8px}.set{display:grid;grid-template-columns:1fr auto;padding:8px 0}.name{font-size:14px;font-weight:600}.what{font-size:12.5px;color:#656d76;margin:2px 0 0}button{font-size:14px;background:none;border:none}.banner{font-size:14px;color:#1f2328;margin:8px 0}.sub{font-size:14px;font-weight:700;color:#1f2328;margin:8px 0 4px}.tiny{font-size:12px;color:#656d76;margin:0}";
      const settingsSix = await evalCentre(screen, sixKindsHtml, sixKindsCss, "#root", { kind: "page", page: "settings/notify" });
      assert.equal(settingsSix.metrics.lineKinds.limit, 6, "settings pages allow six kinds of lines");
      assert.equal(settingsSix.metrics.lineKinds.count, 6);
      assert.equal(settingsSix.excesses.some(e => e.metric === "lineKinds"), false);
      const identitySix = await evalCentre(screen, sixKindsHtml, sixKindsCss, "#root", { kind: "page", page: "identity" });
      assert.equal(identitySix.metrics.lineKinds.limit, 6, "identity allows six kinds of lines");
      assert.equal(identitySix.excesses.some(e => e.metric === "lineKinds"), false);
      const boardFour = await evalCentre(screen, sixKindsHtml, sixKindsCss, "#root", { kind: "page", page: "board/list" });
      assert.equal(boardFour.metrics.lineKinds.limit, 4, "a board page still has a limit of four kinds of lines");
      assert.equal(boardFour.excesses.some(e => e.metric === "lineKinds"), true);

      const exclusions = await evalCentre(
        screen,
        `<div id="root" role="dialog" aria-modal="true">
          <header class="head">
            <h2>Task title</h2>
            <button aria-label="Close">×</button>
          </header>
          <div class="field-wrap">
            <label for="search-box">Find items</label>
            <input id="search-box" type="text" value="" />
            <p role="status"></p>
            <p></p>
          </div>
          <p class="sentence">Status is <button class="word">In progress</button>, due <button class="word">Friday</button>, with <code>orbit-core</code>.</p>
          <div class="repeat-list">
            <div class="row-item"><span>Anchors</span><button role="switch" aria-checked="true">On</button></div>
            <div class="row-item"><span>Board</span><button role="switch" aria-checked="true">On</button></div>
            <div class="row-item"><span>Calendar</span><button role="switch" aria-checked="false">Off</button></div>
            <div class="row-item"><span>Comments</span><button role="switch" aria-checked="true">On</button></div>
          </div>
          <ul class="native-list">
            <li aria-selected="true" class="chosen-row"><input type="checkbox" checked /><span>Chosen item</span><button>Edit</button></li>
          </ul>
          <div class="acts">
            <button class="primary">Start</button>
            <button aria-pressed="true" class="chosen-btn">Pinned</button>
          </div>
        </div>`,
        `#root{width:640px;padding:16px;background:#fff}
         .head{display:flex;justify-content:space-between;align-items:center}
         .head h2{margin:0;font-size:20px;font-weight:700}
         .field-wrap label{display:block;font-size:13px;color:#656d76}
         .field-wrap input{border:2px solid #7c3aed;background:#f6f8fa;padding:6px;width:240px}
         .field-wrap p{min-height:18px;margin:0}
         .sentence{margin:12px 0;font-size:16px}
         .word{display:inline;background:transparent;border:none;padding:0;font:inherit;color:inherit;text-decoration:underline}
         code{background:#f0f2f5;border:1px solid #d0d7de;padding:2px 4px}
         .repeat-list{margin:12px 0}
         .row-item{display:flex;justify-content:space-between;align-items:center;padding:8px 0;width:600px}
         .native-list{list-style:none;margin:8px 0;padding:0}
         .chosen-row{background:#ede9fe;border:1px solid #7c3aed;padding:8px;display:flex;gap:8px;align-items:center}
         .acts{display:flex;gap:8px;margin-top:12px}
         button.primary{background:#7c3aed;color:#fff;border:none;padding:6px 12px}
         button.chosen-btn{background:#7c3aed;color:#fff;border:none;padding:6px 12px}`,
        "#root",
        { kind: "dialog" },
        `document.getElementById("search-box").focus();`,
      );
      assert.equal(exclusions.metrics.levels.count, 0, "a dialog whose only grounds are its buttons has no panel");
      assert.equal(exclusions.metrics.bars.count, 2);
      assert.equal(exclusions.metrics.bars.items[1]!.words, "Find items");
      assert.equal(exclusions.metrics.actions.count, 2);
      assert.deepEqual(exclusions.metrics.actions.items.map(i => i.words), ["Start", "Pinned"]);
      assert.equal(exclusions.metrics.accent.count, 1);
      assert.deepEqual(exclusions.metrics.accent.items.map(i => i.words), ["Start"]);

      const twoSiblingNotList = await evalCentre(
        screen,
        `<main id="root">
          <header><h1>Page</h1></header>
          <div class="pair">
            <div class="item"><span>One</span><button>Act A</button></div>
            <div class="item"><span>Two</span><button>Act B</button></div>
          </div>
        </main>`,
        `#root{padding:16px}.item{display:flex;justify-content:space-between;width:500px;padding:8px 0}`,
        "#root",
        { kind: "page" },
      );
      assert.equal(twoSiblingNotList.metrics.actions.count, 2);

      const clickableRowsPage = await evalCentre(
        screen,
        `<main id="root">
          <div class="search"><input type="search" placeholder="Find" /></div>
          <div class="nav-list">
            <div class="nav-row" tabindex="0"><div>General</div><div>Language and look</div></div>
            <div class="nav-row" tabindex="0"><div>Features</div><div>Switch features on or off</div></div>
            <div class="nav-row" tabindex="0"><div>Sync</div><div>Stay in step</div></div>
            <div class="nav-row" tabindex="0"><div>Writing</div><div>Comments and export</div></div>
          </div>
        </main>`,
        `#root{padding:16px}.search input{width:300px;height:32px;margin-bottom:12px}.nav-row{width:500px;min-height:48px;padding:8px 0;cursor:pointer}`,
        "#root",
        { kind: "page" },
      );
      assert.equal(clickableRowsPage.metrics.bars.count, 1);
      assert.equal(clickableRowsPage.metrics.actions.count, 0);

      const cardContentDialog = await evalCentre(
        screen,
        `<div id="root" role="dialog" aria-modal="true">
          <header class="head"><h2>Export to Word</h2><button aria-label="Close">×</button></header>
          <div class="card"><div>Guide</div><div><span>1 headings</span></div></div>
        </div>`,
        `#root{width:460px;padding:16px;background:#fff}.head{display:flex;justify-content:space-between}.head h2{margin:0 0 12px;font-size:20px}.card{border:1px solid #d0d7de;background:#f6f8fa;padding:16px;min-height:80px}`,
        "#root",
        { kind: "dialog" },
      );
      assert.equal(cardContentDialog.metrics.bars.count, 1);

      const labelAndInputBar = await evalCentre(
        screen,
        `<main id="root">
          <header class="top"><h1>Decisions</h1><button>New decision</button></header>
          <div class="controls">
            <div class="field">
              <label for="dec-find">Find decisions</label>
              <input id="dec-find" type="text" />
              <p role="status"></p>
            </div>
            <div role="radiogroup"><button role="radio" aria-checked="true">Current</button><button role="radio" aria-checked="false">Archive</button></div>
          </div>
          <ul class="list"><li>Which paper for the cover?</li><li>How large is the guide?</li></ul>
        </main>`,
        `#root{padding:16px}
         .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
         .top h1{margin:0;font-size:26px;font-weight:700}
         .controls{display:flex;gap:16px;align-items:center;margin-bottom:12px}
         .field label{display:block;font-size:14px;margin-bottom:4px}
         .field input{display:block;height:28px;width:220px}
         .field p{margin:0;min-height:20px}
         .list{list-style:none;margin:0;padding:0}
         .list li{padding:10px 0}`,
        "#root",
        { kind: "page" },
      );
      assert.equal(labelAndInputBar.metrics.bars.count, 2);
      assert.ok(labelAndInputBar.metrics.bars.items[1]!.words.includes("Find decisions"));

      const baseCss = `
        .orbit-shell{padding:16px}
        .orbit-header{display:flex;gap:8px;align-items:center;margin-bottom:8px}
        .orbit-header h1{margin:0;font-size:26px;font-weight:700}
        .orbit-subbar{display:flex;gap:8px;margin-bottom:12px}
        .orbit-btn{font-size:14px;padding:6px 10px;background:transparent;border:none;color:#1f2328}
        .orbit-btn-accent{background:#7c3aed;color:#ffffff}
        .orbit-grid{display:grid;grid-template-columns:1fr 280px;gap:16px}
        .orbit-surface-a{background:#f6f8fa;border:1px solid #d0d7de;padding:12px}
        .orbit-surface-b{background:#eef2f7;border:1px solid #b6c2cf;padding:12px}
        .orbit-surface-c{background:#ffffff;border:1px solid #8c959f;padding:12px}
        .orbit-aside{background:#f6f8fa;padding:12px;min-height:120px}
        .orbit-t1{font-size:20px;font-weight:700;margin:4px 0}
        .orbit-t2{font-size:14px;color:#656d76;margin:4px 0}
        .orbit-t3{font-size:18px;margin:4px 0}
        .orbit-t4{font-size:12px;color:#0a6640;margin:4px 0}
        .orbit-t5{font-size:16px;font-weight:700;color:#b42318;margin:4px 0}
      `;
      const baseHtml = `
        <main id="root" class="orbit-shell">
          <header class="orbit-header"><h1>Board</h1><button class="orbit-btn orbit-btn-accent">New</button><button class="orbit-btn orbit-btn-accent">Share</button><button class="orbit-btn orbit-btn-accent">Export</button></header>
          <div class="orbit-subbar"><button class="orbit-btn">Filter</button><button class="orbit-btn">Sort</button><button class="orbit-btn">Group</button></div>
          <div class="orbit-grid">
            <section class="orbit-surface-a"><div class="orbit-surface-b"><div class="orbit-surface-c">
              <p class="orbit-t1">Title line</p><p class="orbit-t2">Muted line</p><p class="orbit-t3">Body line</p><p class="orbit-t4">Note line</p><p class="orbit-t5">Alert line</p>
            </div></div></section>
            <aside class="orbit-aside"><p>Second column with its own prose content.</p></aside>
          </div>
        </main>
      `;
      const renameMap: readonly [string, string][] = [
        ["orbit-shell", "x9a1"],
        ["orbit-header", "x9a2"],
        ["orbit-subbar", "x9a3"],
        ["orbit-btn-accent", "x9a5"],
        ["orbit-btn", "x9a4"],
        ["orbit-grid", "x9a6"],
        ["orbit-surface-a", "x9a7"],
        ["orbit-surface-b", "x9a8"],
        ["orbit-surface-c", "x9a9"],
        ["orbit-aside", "x9aa"],
        ["orbit-t1", "x9ab"],
        ["orbit-t2", "x9ac"],
        ["orbit-t3", "x9ad"],
        ["orbit-t4", "x9ae"],
        ["orbit-t5", "x9af"],
      ];
      let renamedHtml = baseHtml;
      let renamedCss = baseCss;
      for (const [from, to] of renameMap) {
        renamedHtml = renamedHtml.replaceAll(from, to);
        renamedCss = renamedCss.replaceAll("." + from, "." + to);
      }
      const beforeRename = await evalCentre(screen, baseHtml, baseCss, "#root", { kind: "page" });
      const afterRename = await evalCentre(screen, renamedHtml, renamedCss, "#root", { kind: "page" });
      assert.deepEqual(
        Object.fromEntries(CENTRE_METRICS.map(m => [m, afterRename.metrics[m].count])),
        Object.fromEntries(CENTRE_METRICS.map(m => [m, beforeRename.metrics[m].count])),
      );
      assert.deepEqual(afterRename.excesses.map(e => [e.metric, e.count]), beforeRename.excesses.map(e => [e.metric, e.count]));

      const dialogBeforeHtml = `
        <div id="dlg" role="dialog" aria-modal="true" class="dlg">
          <header class="crumb"><button class="q">Put it elsewhere</button><button class="q">Spring bird guide</button><button aria-label="Close">×</button></header>
          <div class="title-row"><input type="text" value="Sort chapter three: waders in winter plumage" /></div>
          <div class="split">
            <div class="main-col">
              <div class="act-row"><button class="acc">Start</button><button class="acc">Done</button><button class="acc">Add</button><button class="acc">All actions</button></div>
              <textarea class="desc">Put the 36 photographs in the order of the moult.</textarea>
              <h3 class="sub-h">Subtasks</h3>
              <button class="acc">Add a subtask</button>
              <ul class="subs"><li>Check the scale</li><li>Write the captions</li></ul>
            </div>
            <aside class="side-col">
              <p class="meta-k">Priority</p>
              <p class="meta-v">High</p>
              <p class="meta-k">Due date</p>
              <p class="meta-v">Fri, Jan 1</p>
            </aside>
          </div>
        </div>
      `;
      const dialogBeforeCss = `
        .dlg{width:min(760px,100vw);padding:16px;background:#fff;box-sizing:border-box}
        .crumb{display:flex;gap:8px;align-items:center;margin-bottom:8px}
        .title-row input{width:100%;font-size:16px;padding:6px;border:1px solid #d0d7de;margin-bottom:10px;box-sizing:border-box}
        .split{display:grid;grid-template-columns:1fr 220px;gap:16px}
        @media (max-width:500px){.split{grid-template-columns:1fr}}
        .act-row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
        button{font-size:14px;padding:4px 8px;background:transparent;border:none;color:#1f2328}
        button.acc{color:#7c3aed}
        .desc{width:100%;height:72px;font-size:16px;border:none;box-sizing:border-box}
        .sub-h{font-size:13px;font-weight:700;color:#656d76;margin:8px 0 4px}
        .subs{list-style:none;margin:4px 0;padding:0}
        .subs li{padding:4px 0}
        .side-col{padding:8px;background:#f6f8fa;min-height:140px}
        .meta-k{font-size:12px;color:#656d76;margin:4px 0 0}
        .meta-v{font-size:14px;font-weight:700;color:#1f2328;margin:0 0 8px}
      `;
      const dialogAfterHtml = `
        <div id="dlg" role="dialog" aria-modal="true" class="dlg">
          <header class="head"><h1 class="title">Sort chapter three: waders in winter plumage</h1><button aria-label="Close">×</button></header>
          <p class="facts"><button class="word">In progress</button>, due <button class="word">Fri, Jan 1</button>, in <button class="word">Spring bird guide</button>.</p>
          <p class="body">Put the 36 photographs in the order of the moult, each with its date, place and tide.</p>
          <div class="acts"><button class="main">Done</button><button>Add</button><button>Comment</button><button>More</button></div>
          <button aria-expanded="false" class="fold">3 subtasks, 2 comments, waits for 1 decision</button>
        </div>
      `;
      const dialogAfterCss = `
        .dlg{width:min(640px,100vw);padding:20px;background:#fff;box-sizing:border-box}
        .head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px}
        .title{margin:0;font-size:24px;font-weight:700;color:#1f2328}
        .facts{margin:0 0 12px;font-size:14px;color:#656d76}
        .word{display:inline;padding:0;margin:0;border:none;background:transparent;font:inherit;color:inherit;text-decoration:underline}
        .body{margin:0 0 16px;font-size:16px;color:#1f2328}
        .acts{display:flex;gap:8px;margin-bottom:12px}
        button{font-size:14px;padding:6px 10px;border:none;background:transparent;color:#1f2328}
        button.main{background:#7c3aed;color:#ffffff;border-radius:6px}
        .fold{font-size:14px;color:#1f2328;padding:4px 0}
      `;

      for (const [w, h, touch] of [[1100, 800, false], [390, 844, true]] as const) {
        await screen.size(w, h, touch);
        const beforeRes = await evalCentre(screen, dialogBeforeHtml, dialogBeforeCss, "#dlg", { kind: "dialog" });
        const afterRes = await evalCentre(screen, dialogAfterHtml, dialogAfterCss, "#dlg", { kind: "dialog" });
        assert.ok(beforeRes.excesses.length >= 2, "dialog-before must fail at " + String(w) + "x" + String(h) + ", got " + JSON.stringify(beforeRes.excesses));
        assert.deepEqual(afterRes.excesses, [], "dialog-after must pass at " + String(w) + "x" + String(h) + ": " + formatExcesses("dialog-after", String(w) + "x" + String(h), afterRes));
      }

      await screen.size(390, 844, true);
      const openedBesidePhone = await evalCentre(
        screen,
        `<main id="root">
          <header><h1>List</h1></header>
          <div class="cols">
            <section class="c1"><p>First column content squeezed side by side on phone.</p></section>
            <section class="c2"><p>Second column content squeezed side by side on phone.</p></section>
          </div>
        </main>`,
        `#root{padding:8px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:8px}.c1,.c2{min-height:120px}`,
        "#root",
        { kind: "page", openedBeside: true },
      );
      assert.equal(openedBesidePhone.metrics.columns.limit, 1);
      assert.ok(openedBesidePhone.excesses.some(e => e.metric === "columns"));
    } finally {
      await chrome.close();
    }
  });

  test("counts neither what a clipping ancestor hides nor a level for a control or a mark, while overload and a nested panel still fail", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank");
      await screen.size(1100, 800, false);
      const buttons = ["One", "Two", "Three", "Four", "Five", "Six"].map(name => `<button>${name}</button>`).join("");
      const content = "<p>A paragraph of content that is long enough to stand as the first row of the page.</p>";
      const css = `#root{padding:16px}
        .bar{display:flex;align-items:center;gap:8px}
        .track{width:120px;overflow-x:auto}
        .group{display:flex;width:max-content;gap:8px}
        button{font-size:14px;padding:6px 10px;width:64px;flex:none;background:transparent;border:1px solid #d0d7de;color:#1f2328}
        .more{width:auto}`;

      const clipped = await evalCentre(screen, `<main id="root"><div class="bar"><div class="track"><div class="group">${buttons}</div></div><button class="more">More</button></div>${content}</main>`, css, "#root", { kind: "page" });
      assert.deepEqual(clipped.metrics.actions.items.map(i => i.words), ["One", "Two", "More"], "only what the track shows is an action");
      assert.deepEqual(clipped.excesses, []);

      const tools = (count: number) => `<div class="bar"><div class="group">${Array.from({ length: count }, (_, index) => `<button>T${index}</button>`).join("")}</div></div>`;
      const switched = '<div class="bar"><div role="radiogroup"><button role="radio">List</button><button role="radio">Table</button></div><button aria-pressed="false">Overdue 4</button><button aria-pressed="false">Ready 32</button></div>';
      const page = (top: string, options: MeasureCentreOptions = {}) => evalCentre(screen, `<main id="root">${top}${content}</main>`, css, "#root", { kind: "page", ...options });
      const over = (measure: CentreMeasure) => measure.excesses.map(({ metric, count, limit }) => [metric, count, limit]);
      assert.deepEqual(over(await page(tools(8) + switched)), [], "two lines, eight tools; the views and what filters by its count are no tools");
      assert.deepEqual(over(await page(tools(9) + switched)), [["actions", 9, 8]]);
      assert.deepEqual(over(await page(tools(3) + switched + tools(2))), [["bars", 3, 2]]);
      assert.deepEqual(over(await page(tools(6), { viewportWidth: 390 })), [["actions", 6, 5]]);
      assert.deepEqual(over(await page(tools(7), { kind: "dialog" })), [["actions", 7, 6]]);
      assert.equal((await page(switched + switched)).metrics.actions.count, 1, "a second switch is a tool");

      const marks = await evalCentre(screen,
        `<main id="root"><section class="card"><div class="head"><h2>Today</h2><button class="chip">29</button><i class="seal" aria-hidden="true">S</i></div><p>One row of content inside the card.</p></section></main>`,
        `#root{padding:16px}.card{background:#f6f8fa;border:1px solid #d0d7de;padding:12px}.head{display:flex;align-items:center;gap:8px}.head h2{margin:0;font-size:20px}.chip{background:#7c3aed;color:#fff;border:none;border-radius:12px;width:26px;height:24px}.seal{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:#d0d7de;font-style:normal}`,
        "#root", { kind: "page" });
      assert.equal(marks.metrics.levels.count, 2);
      assert.deepEqual(marks.excesses, []);

      const nested = await evalCentre(screen,
        `<main id="root"><section class="card"><section class="inner"><p>A panel inside the card, with a ground of its own.</p></section></section></main>`,
        `#root{padding:16px}.card{background:#f6f8fa;border:1px solid #d0d7de;padding:12px}.inner{background:#ffffff;border:1px solid #8c959f;padding:12px}`,
        "#root", { kind: "page" });
      assert.equal(nested.metrics.levels.count, 3);
      assert.ok(nested.excesses.some(e => e.metric === "levels"), "a panel inside a panel still fails");
    } finally {
      await chrome.close();
    }
  });
test("dialogs of one thing allow five line kinds and document sheet preview lines are content, not dialog lines", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank");
      await screen.size(1100, 800, false);
      const fiveHtml = '<div id="root" role="dialog" aria-modal="true"><h2>Title</h2><p class="a">Alpha words</p><p class="b">Beta words</p><p class="c">Gamma words</p><p class="d">Delta words</p></div>';
      const fiveCss = "#root{padding:16px}h2{font-size:22px;font-weight:700;margin:4px 0}.a{font-size:14px;color:#656d76;margin:4px 0}.b{font-size:16px;color:#1f2328;margin:4px 0}.c{font-size:12px;color:#1f2328;margin:4px 0}.d{font-size:18px;color:#1f2328;margin:4px 0}";
      for (const [page, vw] of [["dialog/task", 1100], ["dialog/decision", 390], ["dialog/comment", 390]] as const) {
        const m = await evalCentre(screen, fiveHtml, fiveCss, "#root", { kind: "dialog", page, viewportWidth: vw, viewportHeight: 800 });
        assert.equal(m.metrics.lineKinds.limit, 5, page + " lineKinds limit");
        assert.equal(m.metrics.lineKinds.count, 5, page + " five kinds counted: " + JSON.stringify(m.metrics.lineKinds.items));
        assert.equal(m.excesses.some(e => e.metric === "lineKinds"), false);
      }
      const twoControlRows = '<div id="root" role="dialog" aria-modal="true"><div class="tabs"><button style="font-weight:600">Subtasks</button><button>Comments</button></div><div class="acts"><button class="main">Done</button><button>All actions</button></div></div>';
      const twoCss = "#root{padding:16px}.tabs,.acts{display:flex;gap:8px;margin:12px 0}button{font-size:14px;padding:4px 8px;background:transparent;border:none;color:#1f2328}.main{background:#7c3aed;color:#ffffff}";
      const merged = await evalCentre(screen, twoControlRows, twoCss, "#root", { kind: "dialog", page: "dialog/task" });
      assert.equal(merged.metrics.lineKinds.count, 1, "in a dialog of one thing tabs and its row of acts are one kind of control line: " + JSON.stringify(merged.metrics.lineKinds.items));
      const otherDialog = await evalCentre(screen, twoControlRows, twoCss, "#root", { kind: "dialog", page: "dialog/other" });
      assert.ok(otherDialog.metrics.lineKinds.count >= 1 && otherDialog.metrics.lineKinds.limit === 4, "other dialogs keep limit 4");

      for (const page of ["dialog/export-word", undefined] as const) {
        const m = await evalCentre(screen, fiveHtml, fiveCss, "#root", { kind: "dialog", ...(page && { page }) });
        assert.equal(m.metrics.lineKinds.limit, 4, String(page) + " lineKinds limit stays 4");
        assert.equal(m.excesses.some(e => e.metric === "lineKinds"), true);
      }

      const withSheet = '<div id="root" role="dialog" aria-modal="true"><h2>Export title</h2><p class="own">Dialog own summary line</p><div class="orbit-export-sheet"><h3 class="ph">Preview doc heading</h3><ul><li>Preview item alpha</li><li>Preview item beta</li></ul></div></div>';
      const sheetCss = "#root{padding:16px}h2{font-size:22px;font-weight:700;margin:0 0 8px}.own{font-size:13px;color:#555555;margin:0 0 8px}.ph{font-size:28px;font-weight:700;color:#123456;margin:8px 0}li{font-size:15px;color:#234567;margin:4px 0}";
      const excluded = await evalCentre(screen, withSheet, sheetCss, "#root", { kind: "dialog", page: "dialog/export-word" });
      const exWords = excluded.metrics.lineKinds.items.map(i => i.words).join(" | ");
      assert.ok(exWords.includes("Export title") && exWords.includes("Dialog own summary line"), "dialog's own heading and line still counted: " + exWords);
      assert.ok(!exWords.includes("Preview doc heading") && !exWords.includes("Preview item"), "preview headings and lists not counted as dialog lines: " + exWords);

      const outsideSheet = '<div id="root" role="dialog" aria-modal="true"><h2>Export title</h2><h3 class="ph">Preview doc heading</h3><ul><li>Preview item alpha</li></ul></div>';
      const counted = await evalCentre(screen, outsideSheet, sheetCss, "#root", { kind: "dialog", page: "dialog/export-word" });
      const cWords = counted.metrics.lineKinds.items.map(i => i.words).join(" | ");
      assert.ok(cWords.includes("Preview doc heading") && cWords.includes("Preview item alpha"), "outside the sheet preview such lines still count: " + cWords);
    } finally {
      await chrome.close();
    }
  });
});
