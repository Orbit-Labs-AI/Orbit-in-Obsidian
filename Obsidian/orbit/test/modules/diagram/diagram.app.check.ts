import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);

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

const session = await openOrbitApp({
  name: "diagram-app-check",
  deadlineMs: 170_000,
  seedFiles: {
    "Diagrams.md": diagramsNote,
    "Broken.md": brokenNote,
    "Product/Spec.md": "# Spec\n",
    "Memory/Tasks.md": "# Tasks\n",
    ".obsidian/plugins/orbit-diagrams/data.json": JSON.stringify({
      theme: true, fit: true, fullView: true, crop: true, maxHeight: 360, minFont: 10, growth: 1.4,
    }),
  },
});

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, ""));
const ready = () => hand.until("orbit diagram runtime is ready", () => {
  const plugin = (window as any).app?.plugins?.plugins?.orbit;
  return Boolean(plugin?.running && typeof plugin.checkDiagrams === "function" && document.body.classList.contains("orbit-diagrams-theme"));
});

await walk(session, hand, "diagram-app-check", ready, [
  ["dismiss onboarding and open Diagrams.md in reading view", async () => {
    await hand.run(() => {
      const { vault } = (window as any).app;
      vault.setConfig("settingsPopoutWindow", false);
      vault.setConfig("nativeMenus", false);
    });
    const hasDialog = await hand.run(() => Boolean(document.querySelector(".orbit-dialog")));
    if (hasDialog) {
      const btnText = await hand.run(() => {
        const b = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(el => /开始使用|Start/.test(el.innerText));
        return b?.innerText.trim() ?? null;
      });
      if (btnText) {
        await hand.press("dismiss first page", btnText);
        await hand.until("first page closes", () => !document.querySelector(".orbit-dialog"));
      }
    }
    await hand.run(async () => {
      const { app } = window as any;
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
    await hand.picture("1-light-diagrams");
  }],
  ["open FullViewModal from diagram corner button and close cleanly", async () => {
    await hand.run(() => {
      const btn = document.querySelector<HTMLButtonElement>('.markdown-preview-view [data-action="full"]');
      btn?.click();
    });
    await hand.until("full view modal opens with SVG stage and zoombar", () => {
      const modal = document.querySelector(".modal.orbit-diagrams-modal");
      const svg = modal?.querySelector(".orbit-diagrams-stage svg");
      const btns = modal?.querySelectorAll(".orbit-diagrams-zoombar button").length ?? 0;
      return Boolean(modal && svg && btns === 5);
    });
    await hand.picture("2-full-view-modal");
    await hand.key("Escape", "Escape", 27);
    await hand.until("full view modal closes", () => !document.querySelector(".modal.orbit-diagrams-modal"));
  }],
  ["create a folder and verify live folder map updates automatically", async () => {
    await hand.run(async () => {
      await (window as any).app.vault.createFolder("DesignLive");
    });
    await hand.until("folder map reflects newly created DesignLive folder", () => {
      return [...document.querySelectorAll(".orbit-folder-map")].some(el => (el.textContent ?? "").includes("DesignLive"));
    });
  }],
  ["checkDiagrams passes valid Diagrams.md and reports line errors for Broken.md", async () => {
    const okReport = await hand.run(async () => (window as any).app.plugins.plugins.orbit.checkDiagrams("Diagrams.md"));
    assert.equal(okReport.failed, 0, JSON.stringify(okReport));
    assert.ok(okReport.blocks >= 4, JSON.stringify(okReport));

    const badReport = await hand.run(async () => (window as any).app.plugins.plugins.orbit.checkDiagrams("Broken.md"));
    assert.equal(badReport.blocks, 2, JSON.stringify(badReport));
    assert.equal(badReport.failed, 2, JSON.stringify(badReport));
    assert.equal(badReport.results[1].type, "heatmap");
    assert.equal(badReport.results[1].errorLine, 10);
  }],
  ["switch to dark theme and verify diagram colors follow live", async () => {
    await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    await hand.until("dark theme applies", () => document.body.classList.contains("theme-dark"));
    await new Promise(r => setTimeout(r, 300));
    await hand.picture("3-dark-diagrams");
  }],
]);
