import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { measureCentre } from "../../kit/visual/centre.ts";

const { shots } = appCheckArgs();
const MEASURE_SOURCE = measureCentre.toString();

const diagramsNote = [
  "# Diagrams Verification",
  "",
  "```mermaid",
  "flowchart LR",
  "  A[Core]:::accent --> B[Build]:::ok",
  "  B --> C[Warning]:::warn",
  "  C --> D[Critical]:::crit",
  "  D --> E[Muted]:::muted",
  "```",
  "",
  "```mermaid",
  "heatmap",
  '  title "Team SLA"',
  "  columns [Q1, Q2, Q3]",
  "  row Kernel [10, 20, 30]",
  "  row Content [5, -, 25]",
  "```",
  "",
  "```heatmap",
  "title: Personal Load",
  "columns[Mon, Tue, Wed]",
  "row Alice [2, 4, 6]",
  "colors risk",
  "values on",
  "```",
  "",
  "```orbit-folders",
  "title: Vault Folders",
  "depth: 2",
  "```",
].join("\n");

const brokenNote = [
  "# Broken Diagrams",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> --> B",
  "```",
  "",
  "```heatmap",
  "columns [A, B]",
  "row X [1, nope]",
  "```",
].join("\n");

const secretNote = [
  "# Private Plan",
  "",
  "```heatmap",
  "columns [Q1, Q2]",
  "row Secret [1, 2]",
  "```",
].join("\n");

const session = await openOrbitApp({
  name: "diagram-app-check",
  deadlineMs: 170_000,
  seedFiles: {
    "Diagrams.md": diagramsNote,
    "Broken.md": brokenNote,
    "Private/Secret.md": secretNote,
    "Map.md": "```orbit-folders\nroot: Product\ndepth: all\n```\n\n```orbit-folders\nroot: Private\n```\n",
    "Product/Spec.md": "# Spec\n",
    "Product/Plans/Launch.md": "# Launch\n",
    "Product/私人/Hidden/Notes.md": "# Notes\n",
    "Memory/Tasks.md": "# Tasks\n",
    ".obsidian/plugins/orbit-diagrams/data.json": JSON.stringify({
      theme: true, fit: true, fullView: true, crop: true, maxHeight: 360, minFont: 10, growth: 1.4,
    }),
  },
});

const cdp = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const shotPrefix = shots ? (shots.endsWith("/") ? shots : shots + "/") : undefined;
const hand = new Hand(cdp, shotPrefix);
const ready = () => hand.until("orbit diagram runtime is ready", () => {
  const plugin = (window as any).app?.plugins?.plugins?.orbit;
  return Boolean(plugin?.running && typeof plugin.checkDiagrams === "function" && document.body.classList.contains("orbit-diagrams-theme"));
});

const readTransform = () => hand.run(() => {
  const svg = document.querySelector<SVGSVGElement>(".orbit-dialog .orbit-diagrams-stage > svg");
  const tf = svg?.style.transform ?? "";
  const tr = /translate\(([-0-9.]+)px,\s*([-0-9.]+)px\)/.exec(tf);
  const sc = /scale\(([-0-9.]+)\)/.exec(tf);
  return { x: tr ? Number(tr[1]) : NaN, y: tr ? Number(tr[2]) : NaN, scale: sc ? Number(sc[1]) : NaN };
});

await walk(session, hand, "diagram-app-check", ready, [
  ["render Mermaid, heatmaps and folder map in reading view at 1100x800", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(async () => {
      const { app } = window as any;
      app.vault.setConfig("nativeMenus", false);
      app.changeTheme("moonstone");
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath("Diagrams.md"), { state: { mode: "preview" } });
    });
    await hand.until("all diagrams render as SVGs", () => {
      const svgs = document.querySelectorAll(".markdown-preview-view svg").length;
      const tools = document.querySelectorAll(".markdown-preview-view .orbit-diagrams-tools button").length;
      return svgs >= 4 && tools >= 4;
    });
    const bodyClasses = await hand.run(() => ({
      orbitDiagrams: document.body.classList.contains("orbit-diagrams"),
      orbitTheme: document.body.classList.contains("orbit-diagrams-theme"),
      orbitPele: document.body.classList.contains("orbit-diagrams-pele"),
      orbitFull: document.body.classList.contains("orbit-diagrams-full"),
      svgs: document.querySelectorAll(".markdown-preview-view svg").length,
      copyBtns: document.querySelectorAll('.markdown-preview-view [data-action="copy"]').length,
      fullBtns: document.querySelectorAll('.markdown-preview-view [data-action="full"]').length,
    }));
    assert.equal(bodyClasses.orbitDiagrams, true);
    assert.equal(bodyClasses.orbitTheme, true);
    assert.equal(bodyClasses.orbitPele, true);
    assert.equal(bodyClasses.orbitFull, true);
    assert.ok(bodyClasses.svgs >= 4, JSON.stringify(bodyClasses));
    assert.ok(bodyClasses.copyBtns >= 2, JSON.stringify(bodyClasses));
    assert.ok(bodyClasses.fullBtns >= 2, JSON.stringify(bodyClasses));
    const heat = await hand.run(() => [...document.querySelectorAll<SVGRectElement>(".markdown-preview-view .orbit-diagrams-heat-cell")].map(cell => { const probe = document.createElement("i"); probe.style.color = cell.getAttribute("fill")!; document.body.append(probe); const { color } = getComputedStyle(probe); probe.remove(); return getComputedStyle(cell).fill === color; }));
    assert.ok(heat.length >= 6 && heat.every(Boolean), "every cell of a heatmap shows its own color: " + JSON.stringify(heat));
    await hand.picture("1-light-diagrams");
  }],
  ["a press on a diagram shows it large, named after its heading, with a quiet bar that hides, its scale, zoom, pan, copy and dark theme", async () => {
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 10, y: 10 });
    await hand.reach("the picture itself", () => document.querySelector(".markdown-preview-view .mermaid > svg"));
    await hand.until("the full view stands with the picture and its controls", () => {
      const dialog = document.querySelector(".orbit-dialog");
      const svg = dialog?.querySelector(".orbit-diagrams-stage > svg");
      const btns = dialog?.querySelectorAll(".orbit-diagrams-zoombar button").length ?? 0;
      return Boolean(dialog && svg && btns === 5);
    });
    assert.equal(await hand.run(() => document.querySelector(".orbit-dialog-title")!.textContent), "Diagrams Verification");
    assert.equal(await hand.run(() => Boolean(document.querySelector(".modal.orbit-diagrams-modal"))), false);

    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 10, y: 10 });
    await new Promise(r => setTimeout(r, 250));

    const restInfo = await hand.run((measureSrc: string) => {
      const dialog = document.querySelector(".orbit-dialog")!;
      const bar = dialog.querySelector(".orbit-diagrams-zoombar")!;
      const barOpacity = Number(getComputedStyle(bar).opacity);
      const iconPaths = [...bar.querySelectorAll("button.orbit-unfolding-action")].map(b => b.querySelector("svg")?.innerHTML ?? "");
      const measure = new Function("return (" + measureSrc + ")")() as typeof measureCentre;
      const centre = measure(dialog, { kind: "dialog", viewportWidth: 1100, viewportHeight: 800 });
      return {
        barOpacity,
        iconCount: iconPaths.length,
        uniqueIcons: new Set(iconPaths).size,
        scale: bar.querySelector(".orbit-button")?.textContent ?? "",
        excesses: centre.excesses,
        counts: {
          levels: centre.metrics.levels.count,
          bars: centre.metrics.bars.count,
          actions: centre.metrics.actions.count,
          lineKinds: centre.metrics.lineKinds.count,
          columns: centre.metrics.columns.count,
          accent: centre.metrics.accent.count,
        },
      };
    }, MEASURE_SOURCE);
    const geom1100 = await hand.run(() => {
      const dialog = document.querySelector(".orbit-dialog")!.getBoundingClientRect();
      const stage = document.querySelector(".orbit-dialog .orbit-diagrams-stage")!.getBoundingClientRect();
      const svg = document.querySelector(".orbit-dialog .orbit-diagrams-stage > svg")!.getBoundingClientRect();
      const bar = document.querySelector(".orbit-dialog .orbit-diagrams-zoombar")!.getBoundingClientRect();
      const active = document.activeElement?.className ?? "";
      return { dialog: dialog.toJSON(), stage: stage.toJSON(), svg: svg.toJSON(), bar: bar.toJSON(), active };
    });
    console.log("desktop-rest:", JSON.stringify({ counts: restInfo.counts, barOpacity: restInfo.barOpacity, stageH: Math.round(geom1100.stage.height), svgW: Math.round(geom1100.svg.width), svgH: Math.round(geom1100.svg.height) }));
    assert.equal(restInfo.barOpacity, 0, "quiet control row must hide at desktop rest when nobody points at it: " + JSON.stringify(geom1100));
    assert.deepEqual([restInfo.iconCount, restInfo.uniqueIcons], [4, 4]);
    assert.match(restInfo.scale, /^\d+%$/);
    assert.ok(geom1100.stage.height >= 450, JSON.stringify(geom1100));
    assert.ok(geom1100.bar.width >= 180 && geom1100.bar.height <= 64, "zoombar must be one horizontal row: " + JSON.stringify(geom1100.bar));
    assert.ok(geom1100.svg.width > 100 && geom1100.svg.height > 40, JSON.stringify(geom1100));
    assert.ok(restInfo.counts.levels <= 1 && restInfo.counts.bars <= 1 && restInfo.counts.actions <= 4 && restInfo.counts.lineKinds <= 4 && restInfo.counts.accent <= 1, JSON.stringify(restInfo));
    await hand.picture("after-1100-light-rest");

    const stageBox = await hand.run(() => {
      const r = document.querySelector(".orbit-dialog .orbit-diagrams-stage")!.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const cx = Math.round(stageBox.left + stageBox.width / 2);
    const cy = Math.round(stageBox.top + stageBox.height / 2);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
    await hand.until("quiet row reveals on pointer hover", () => {
      const bar = document.querySelector(".orbit-dialog .orbit-diagrams-zoombar");
      return Boolean(bar && Number(getComputedStyle(bar).opacity) > 0.9);
    });
    await new Promise(r => setTimeout(r, 200));
    await hand.picture("after-1100-light");

    const beforeWheel = await readTransform();
    await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: cx, y: cy, deltaX: 0, deltaY: -180 });
    await new Promise(r => setTimeout(r, 100));
    const afterWheel = await readTransform();
    assert.ok(afterWheel.scale > beforeWheel.scale, JSON.stringify({ beforeWheel, afterWheel }));

    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx + 70, y: cy + 45, button: "left", buttons: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: cx + 70, y: cy + 45, button: "left", clickCount: 1 });
    const afterPan = await readTransform();
    assert.ok(Math.abs((afterPan.x - afterWheel.x) - 70) < 3, JSON.stringify({ afterWheel, afterPan }));
    assert.ok(Math.abs((afterPan.y - afterWheel.y) - 45) < 3, JSON.stringify({ afterWheel, afterPan }));

    await hand.key("+", "Equal", 187);
    const afterKeyPlus = await readTransform();
    assert.ok(afterKeyPlus.scale > afterPan.scale);
    await hand.key("0", "Digit0", 48);
    const afterKeyZero = await readTransform();
    assert.ok(Math.abs(afterKeyZero.scale - beforeWheel.scale) < 0.05);

    await hand.run(() => {
      const copyBtn = document.querySelectorAll<HTMLButtonElement>(".orbit-dialog .orbit-diagrams-zoombar button.orbit-unfolding-action")[2];
      copyBtn?.click();
    });
    await hand.until("copy shows Orbit toast", () => Boolean(document.querySelector(".orbit-toast")));

    await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    await hand.until("dark theme applies", () => document.body.classList.contains("theme-dark"));
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
    await new Promise(r => setTimeout(r, 250));
    await hand.picture("after-1100-dark");

    await hand.key("Escape", "Escape", 27);
    await hand.until("Orbit Dialog full view closes", () => !document.querySelector(".orbit-dialog"));
  }],
  ["open full view on 390x844 phone by touch, verify persistent quiet bar, 1-finger pan, 2-finger pinch, light & dark", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
    await hand.until("light theme applies on phone", () => !document.body.classList.contains("theme-dark"));
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.shell.host.hands.value = { form: "phone", keyboard: "screen" }; });

    await hand.run(() => {
      const btn = document.querySelector<HTMLButtonElement>('.markdown-preview-view [data-action="full"]');
      btn?.click();
    });
    await hand.until("full view opens as phone page with visible control bar", () => {
      const dialog = document.querySelector(".orbit-dialog[data-page]");
      const bar = dialog?.querySelector(".orbit-diagrams-zoombar");
      const svg = dialog?.querySelector(".orbit-diagrams-stage > svg");
      return Boolean(dialog && svg && bar && Number(getComputedStyle(bar).opacity) > 0.9);
    });
    await new Promise(r => setTimeout(r, 250));
    const phoneInfo = await hand.run((measureSrc: string) => {
      const dialog = document.querySelector(".orbit-dialog[data-page]")!;
      const stage = dialog.querySelector(".orbit-diagrams-stage")!.getBoundingClientRect();
      const svg = dialog.querySelector(".orbit-diagrams-stage > svg")!.getBoundingClientRect();
      const bar = dialog.querySelector(".orbit-diagrams-zoombar")!.getBoundingClientRect();
      const btns = [...dialog.querySelectorAll(".orbit-diagrams-zoombar button.orbit-unfolding-action")].map(b => b.getBoundingClientRect().toJSON());
      const measure = new Function("return (" + measureSrc + ")")() as typeof measureCentre;
      const centre = measure(dialog, { kind: "dialog", viewportWidth: 390, viewportHeight: 844 });
      return {
        stage: stage.toJSON(), svg: svg.toJSON(), bar: bar.toJSON(), btns,
        counts: {
          levels: centre.metrics.levels.count,
          bars: centre.metrics.bars.count,
          actions: centre.metrics.actions.count,
          lineKinds: centre.metrics.lineKinds.count,
          columns: centre.metrics.columns.count,
          accent: centre.metrics.accent.count,
        },
      };
    }, MEASURE_SOURCE);
    console.log("phone:", JSON.stringify({ counts: phoneInfo.counts, barLeft: Math.round(phoneInfo.bar.left), barRight: Math.round(phoneInfo.bar.right), stageH: Math.round(phoneInfo.stage.height), btnW: Math.round(phoneInfo.btns[0]!.width) }));
    assert.ok(phoneInfo.bar.left >= 8 && phoneInfo.bar.right <= 382 && phoneInfo.bar.width >= 200 && phoneInfo.bar.height <= 64, "phone zoombar must be one horizontal row within 390px: " + JSON.stringify(phoneInfo.bar));
    assert.ok(phoneInfo.stage.height >= 600, JSON.stringify(phoneInfo.stage));
    assert.ok(phoneInfo.svg.width > 100 && phoneInfo.svg.height > 20, JSON.stringify(phoneInfo.svg));
    assert.ok(phoneInfo.counts.levels <= 1 && phoneInfo.counts.bars <= 1 && phoneInfo.counts.columns <= 1 && phoneInfo.counts.accent <= 1, JSON.stringify(phoneInfo.counts));
    await hand.picture("after-390-light");

    const beforeTouch = await readTransform();
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 380, id: 1 }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 245, y: 420, id: 1 }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const afterTouchPan = await readTransform();
    assert.ok(Math.abs((afterTouchPan.x - beforeTouch.x) - 50) < 5, JSON.stringify({ beforeTouch, afterTouchPan }));
    assert.ok(Math.abs((afterTouchPan.y - beforeTouch.y) - 40) < 5, JSON.stringify({ beforeTouch, afterTouchPan }));

    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 140, y: 400, id: 2 }, { x: 250, y: 400, id: 3 }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 90, y: 400, id: 2 }, { x: 300, y: 400, id: 3 }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const afterPinch = await readTransform();
    assert.ok(afterPinch.scale > afterTouchPan.scale * 1.4, JSON.stringify({ afterTouchPan, afterPinch }));

    await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    await hand.until("dark theme applies on phone", () => document.body.classList.contains("theme-dark"));
    await new Promise(r => setTimeout(r, 250));
    await hand.picture("after-390-dark");

    await hand.key("Escape", "Escape", 27);
    await hand.until("phone full view closes", () => !document.querySelector(".orbit-dialog"));
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.shell.host.hands.value = { form: "computer", keyboard: "keys" }; });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  }],
  ["create a folder and verify live folder map updates automatically", async () => {
    await hand.run(async () => {
      await (window as any).app.vault.createFolder("DesignLive");
    });
    await hand.until("folder map reflects newly created DesignLive folder", () => {
      return [...document.querySelectorAll(".orbit-folder-map")].some(el => (el.textContent ?? "").includes("DesignLive"));
    });
  }],
  ["omit renamed and nested private folders and show only a question mark for a private root", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      app.changeTheme("moonstone");
      app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
      await app.vault.rename(app.vault.getAbstractFileByPath("DesignLive"), "Product/私人/DesignLive");
    });
    await hand.until("the moved folder disappears but its public sibling stays", () =>
      [...document.querySelectorAll(".orbit-folder-map")].some(el => el.textContent?.includes("Plans") && !el.textContent.includes("DesignLive")));
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Map.md"), { state: { mode: "preview" } });
    });
    await hand.until("the private root renders as a question mark", () =>
      [...document.querySelectorAll<HTMLElement>(".orbit-folder-map")].some(el => el.getClientRects().length && el.innerText.trim() === "?"));
    const labels = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-folder-map")]
      .filter(el => el.getClientRects().length).map(el => el.innerText.trim().split(/\s+/)));
    assert.deepEqual(labels, [["Product", "Plans"], ["?"]]);
    if (shots) for (const width of [1100, 390]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width === 390 });
      await hand.until("the map fits in the note pane", () => {
        const maps = [...document.querySelectorAll(".orbit-folder-map .mermaid > svg")].filter(svg => svg.getClientRects().length);
        return maps.length === 2 && maps.every(svg => {
          const box = svg.getBoundingClientRect();
          return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
        });
      });
      for (const lang of ["en", "zh"]) {
        await hand.run((language: string) => { (window as any).app.plugins.plugins.orbit.shell.host.language.value = language; }, lang);
        await hand.picture(`folder-map-${lang}-${width}`);
      }
    }
  }],
  ["diagram.check validates notes, reports errors, and hides private notes from shared agents identically to missing notes", async () => {
    const okReport = await hand.run(async () => (window as any).app.plugins.plugins.orbit.checkDiagrams("Diagrams.md"));
    assert.equal(okReport.failed, 0, JSON.stringify(okReport));
    assert.ok(okReport.blocks >= 4, JSON.stringify(okReport));

    const badReport = await hand.run(async () => (window as any).app.plugins.plugins.orbit.checkDiagrams("Broken.md"));
    assert.equal(badReport.blocks, 2, JSON.stringify(badReport));
    assert.equal(badReport.failed, 2, JSON.stringify(badReport));
    assert.equal(badReport.results[1].type, "heatmap");
    assert.equal(badReport.results[1].errorLine, 10);

    const privacy = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.part("diagram").start();
      const op = orbit.named("diagram.check");
      const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "tool");
      const [personSecret, agentSecret, agentMissing, agentShared] = await Promise.all([
        orbit.me.call(op, { target: "Private/Secret.md" }),
        agent.call(op, { target: "Private/Secret.md" }),
        agent.call(op, { target: "Private/Missing.md" }),
        agent.call(op, { target: "Diagrams.md" }),
      ]);
      return {
        personSecret: personSecret.out,
        agentSecret: agentSecret.out,
        agentMissing: agentMissing.out,
        agentShared: agentShared.out,
      };
    });
    assert.equal(privacy.personSecret.path, "Private/Secret.md");
    assert.equal(privacy.personSecret.blocks, 1);
    assert.equal(privacy.personSecret.failed, 0);
    assert.equal(privacy.agentSecret.path, null);
    assert.equal(privacy.agentSecret.failed, 1);
    assert.deepEqual(privacy.agentSecret, privacy.agentMissing, "shared agent must get identical output for private vs missing note");
    assert.equal(privacy.agentShared.failed, 0);
    assert.ok(privacy.agentShared.blocks >= 4);
  }],
]);
