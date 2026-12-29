import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { SaveAs } from "../../../src/contracts/services.ts";
import type { Gesture } from "../../../src/kernel/index.ts";
import type { Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

describe("diagram full-view shared dialog", () => {
  test("full view uses Orbit Dialog instead of Obsidian Modal and hides zoombar at desktop rest while keeping it on phones", { tags: ["diagram.full-view", "diagram.buttons"] }, () => {
    const adapterSrc = readFileSync(new URL("../../../src/platform/diagram-adapter.ts", import.meta.url), "utf8");
    const css = readFileSync(new URL("../../../src/modules/diagram/styles.css", import.meta.url), "utf8");
    assert.doesNotMatch(adapterSrc, /class\s+FullViewModal\s+extends\s+Modal/);
    assert.doesNotMatch(css, /\.modal\.orbit-diagrams-modal/);
    assert.match(css, /\.orbit-diagrams-zoombar[\s\S]*?opacity:\s*0/);
    assert.match(css, /\.orbit-diagram-fullview:hover\s*>\s*\.orbit-diagrams-zoombar,[\s\S]*?\.orbit-diagrams-zoombar:focus-within[\s\S]*?opacity:\s*1/);
    assert.match(css, /@media\s*\(hover:\s*none\)[\s\S]*?\.orbit-diagrams-zoombar[\s\S]*?opacity:\s*1/);
  });

  test("full view renders six distinct icons, handles mouse/touch/keyboard zoom and pan, copy, save, and live language", { tags: ["diagram.full-view", "diagram.copy-image", "diagram.language"] }, async () => {
    const { createDiagramFullView, FULL_VIEW_ICONS } = await import("../../../src/modules/diagram/full-view.ts");
    const iconValues = Object.values(FULL_VIEW_ICONS);
    assert.equal(iconValues.length, 6);
    assert.equal(new Set(iconValues).size, 6, "every full-view control must have its own distinct icon");
    assert.notEqual(FULL_VIEW_ICONS.fit, FULL_VIEW_ICONS.actual);

    const env = domHost();
    const icons: string[] = [];
    (env.host as { icon: (name: string) => SVGElement | null }).icon = (name: string) => {
      icons.push(name);
      const svg = env.win.document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("data-icon", name);
      return svg as unknown as SVGElement;
    };
    const fakeGesture = { at: Date.now() } as unknown as Gesture;
    const ui = {
      host: env.host,
      here: env.ground,
      pressed: (event: unknown) => (event ? fakeGesture : undefined),
    } as unknown as Screens;

    const copiedSvgs: SVGSVGElement[] = [];
    const savedCalls: { name: string; bytes: Uint8Array; by: Gesture }[] = [];
    let currentSaveAs: SaveAs | null = {
      async save(name, data, by) {
        savedCalls.push({ name, bytes: data, by });
        return name;
      },
    };
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    try {
      const viewer = createDiagramFullView({
        ui,
        copySvg: async svg => { copiedSvgs.push(svg); return true; },
        exportSvgPng: async () => fakePng,
        saveAs: () => currentSaveAs,
      });

      const doc = env.win.document;
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGSVGElement;
      svg.setAttribute("id", "diag-src-1");
      svg.setAttribute("viewBox", "-40 -20 300 200");
      svg.setAttribute("width", "300");
      svg.setAttribute("height", "200");
      const title = doc.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = "Release Flow";
      svg.appendChild(title);
      doc.body.appendChild(svg);

      const layer = viewer.open(svg);
      assert.ok(layer?.open);
      env.flushFrames();

      const dialog = doc.querySelector(".orbit-dialog") as HTMLElement | null;
      assert.ok(dialog, "must open Orbit shared .orbit-dialog");
      assert.equal(doc.querySelector(".modal.orbit-diagrams-modal"), null);
      assert.match(dialog.querySelector(".orbit-dialog-title")?.textContent ?? "", /Release Flow/);

      const stage = dialog.querySelector(".orbit-diagrams-stage") as HTMLElement | null;
      assert.ok(stage);
      stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON() {} });
      const stageSvg = stage.querySelector("svg") as SVGSVGElement | null;
      assert.ok(stageSvg);
      assert.equal(stageSvg.getAttribute("viewBox"), "-40 -20 300 200");
      assert.notEqual(stageSvg.getAttribute("id"), "diag-src-1");

      const bar = dialog.querySelector(".orbit-diagrams-zoombar") as HTMLElement | null;
      assert.ok(bar);
      const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button.orbit-unfolding-action")];
      assert.equal(buttons.length, 6);
      const renderedIcons = buttons.map(b => b.querySelector("svg")?.getAttribute("data-icon"));
      assert.deepEqual(renderedIcons, [
        FULL_VIEW_ICONS.zoomOut,
        FULL_VIEW_ICONS.fit,
        FULL_VIEW_ICONS.actual,
        FULL_VIEW_ICONS.zoomIn,
        FULL_VIEW_ICONS.copy,
        FULL_VIEW_ICONS.save,
      ]);
      assert.equal(new Set(renderedIcons).size, 6);

      const parseScale = () => {
        const m = /scale\(([-0-9.]+)\)/.exec(stageSvg.style.transform);
        return m ? Number(m[1]) : NaN;
      };
      const parseTranslate = () => {
        const m = /translate\(([-0-9.]+)px,\s*([-0-9.]+)px\)/.exec(stageSvg.style.transform);
        return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: NaN, y: NaN };
      };

      buttons[1]!.click();
      const fitScale = parseScale();
      assert.equal(fitScale, 2);

      buttons[2]!.click();
      assert.equal(parseScale(), 1);

      buttons[3]!.click();
      assert.ok(parseScale() > 1.2);

      buttons[0]!.click();
      assert.ok(Math.abs(parseScale() - 1) < 0.01);

      const beforeDrag = parseTranslate();
      const down = Object.assign(new env.win.Event("pointerdown", { bubbles: true }), { pointerId: 1, clientX: 100, clientY: 100 });
      const move = Object.assign(new env.win.Event("pointermove", { bubbles: true }), { pointerId: 1, clientX: 150, clientY: 130 });
      const up = Object.assign(new env.win.Event("pointerup", { bubbles: true }), { pointerId: 1, clientX: 150, clientY: 130 });
      stage.dispatchEvent(down);
      stage.dispatchEvent(move);
      stage.dispatchEvent(up);
      const afterDrag = parseTranslate();
      assert.ok(Math.abs((afterDrag.x - beforeDrag.x) - 50) < 1);
      assert.ok(Math.abs((afterDrag.y - beforeDrag.y) - 30) < 1);

      const beforePinch = parseScale();
      stage.dispatchEvent(Object.assign(new env.win.Event("pointerdown", { bubbles: true }), { pointerId: 10, clientX: 200, clientY: 200 }));
      stage.dispatchEvent(Object.assign(new env.win.Event("pointerdown", { bubbles: true }), { pointerId: 11, clientX: 300, clientY: 200 }));
      stage.dispatchEvent(Object.assign(new env.win.Event("pointermove", { bubbles: true }), { pointerId: 11, clientX: 400, clientY: 200 }));
      stage.dispatchEvent(Object.assign(new env.win.Event("pointerup", { bubbles: true }), { pointerId: 10, clientX: 200, clientY: 200 }));
      stage.dispatchEvent(Object.assign(new env.win.Event("pointerup", { bubbles: true }), { pointerId: 11, clientX: 400, clientY: 200 }));
      assert.ok(parseScale() > beforePinch * 1.5, "two-finger pinch must zoom in");

      const keyPlus = Object.assign(new env.win.Event("keydown", { bubbles: true, cancelable: true }), { key: "+", ctrlKey: false, metaKey: false, altKey: false });
      const beforeKey = parseScale();
      layer.element.dispatchEvent(keyPlus);
      assert.ok(parseScale() > beforeKey);

      const keyZero = Object.assign(new env.win.Event("keydown", { bubbles: true, cancelable: true }), { key: "0", ctrlKey: false, metaKey: false, altKey: false });
      layer.element.dispatchEvent(keyZero);
      assert.equal(parseScale(), 2);

      stage.dispatchEvent(new env.win.Event("dblclick", { bubbles: true }));
      assert.equal(parseScale(), 1);

      buttons[4]!.click();
      await new Promise(r => setImmediate(r));
      assert.equal(copiedSvgs.length, 1);
      assert.equal(copiedSvgs[0], svg);
      assert.match(doc.body.textContent ?? "", /Image copied to clipboard/);

      buttons[5]!.click();
      await new Promise(r => setImmediate(r));
      assert.equal(savedCalls.length, 1);
      assert.equal(savedCalls[0]?.name, "Release Flow.png");
      assert.deepEqual(savedCalls[0]?.bytes, fakePng);
      assert.equal(savedCalls[0]?.by, fakeGesture);
      assert.match(doc.body.textContent ?? "", /Saved image: Release Flow.png/);

      currentSaveAs = null;
      const origCreateUrl = env.win.URL.createObjectURL;
      const origRevokeUrl = env.win.URL.revokeObjectURL;
      let downloadedUrl = "";
      env.win.URL.createObjectURL = () => (downloadedUrl = "blob:diagram-png");
      env.win.URL.revokeObjectURL = () => {};
      try {
        buttons[5]!.click();
        await new Promise(r => setImmediate(r));
        assert.equal(downloadedUrl, "blob:diagram-png");
      } finally {
        env.win.URL.createObjectURL = origCreateUrl;
        env.win.URL.revokeObjectURL = origRevokeUrl;
      }

      (env.host.language as { value: "zh" | "en" }).value = "zh";
      await new Promise(r => setImmediate(r));
      assert.equal(buttons[1]!.textContent?.trim(), "适应窗口");
      assert.equal(buttons[2]!.textContent?.trim(), "原尺寸");
      assert.equal(buttons[5]!.textContent?.trim(), "保存图片");

      assert.equal(env.pressKey("Escape"), true);
      if (layer.open) assert.equal(env.pressKey("Escape"), true);
      assert.equal(layer.open, false);
      assert.equal(doc.querySelector(".orbit-dialog"), null);
    } finally {
      env.dispose();
    }
  });
});
