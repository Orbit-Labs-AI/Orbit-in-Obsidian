import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { SaveAs } from "../../../src/contracts/services.ts";
import type { Gesture } from "../../../src/kernel/index.ts";
import type { Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import { serve } from "../../ui/kit/serve.ts";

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

  test("the zoombar row clears the dialog stack margin so its five controls stay one line within 58 px on a phone", { tags: ["diagram.full-view", "diagram.buttons"] }, () => {
    const base = readFileSync(new URL("../../../src/ui/base.css", import.meta.url), "utf8");
    const shared = readFileSync(new URL("../../../src/ui/shared.css", import.meta.url), "utf8");
    const css = readFileSync(new URL("../../../src/modules/diagram/styles.css", import.meta.url), "utf8");
    const body = (text: string, selector: RegExp) => selector.exec(text)?.[1] ?? "";
    const stack = body(base, /\.orbit-layer\[data-kind="dialog"\] \.orbit-root > :not\(\[hidden\]\) ~ :not\(\[hidden\]\) \{([^}]*)\}/);
    assert.match(stack, /margin-block-start:\s*14px/, "the dialog stack margin that pushed four controls down is still what the override answers");
    const row = body(css, /\.orbit-diagrams-zoombar > \.orbit-root \{([^}]*)\}/);
    assert.match(row, /flex-wrap:\s*nowrap/);
    const override = body(css, /\.orbit-layer\[data-kind="dialog"\] \.orbit-diagrams-zoombar > \.orbit-root > :not\(\[hidden\]\) ~ :not\(\[hidden\]\) \{([^}]*)\}/);
    assert.match(override, /margin-block-start:\s*0/, "the zoombar row has to reset the dialog sibling margin");
    assert.match(shared, /\.orbit-diagrams-zoombar,[\s\S]*?\.orbit-diagrams-zoombar > \.orbit-root,[\s\S]*?display:\s*inline-flex/);
    const bar = body(css, /\.orbit-diagrams-zoombar \{([^}]*)\}/);
    const padding = Number(/padding:\s*(\d+)px/.exec(bar)?.[1]);
    const touch = Number(/@media \(hover: none\)[\s\S]*?--orbit-target:\s*max\((\d+)px/.exec(base)?.[1]);
    assert.ok(Number.isFinite(padding) && Number.isFinite(touch), JSON.stringify({ padding, touch }));
    assert.ok(touch + 2 * padding <= 58, JSON.stringify({ touch, padding, height: touch + 2 * padding }));
  });

  test("the full view shows its scale, zooms and pans by mouse, touch and keyboard, copies, saves, and follows the language", { tags: ["diagram.full-view", "diagram.copy-image"] }, async () => {
    const { createDiagramFullView, FULL_VIEW_ICONS } = await import("../../../src/modules/diagram/full-view.ts");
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
    const savedCalls: { name: string; bytes: Uint8Array }[] = [];
    let currentSaveAs: SaveAs | null = {
      async save(name, data) {
        savedCalls.push({ name, bytes: data });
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
      env.dom.place(stage, { left: 0, top: 70, width: 800, height: 600 });
      const stageSvg = stage.querySelector("svg") as SVGSVGElement | null;
      assert.ok(stageSvg);
      assert.equal(stageSvg.getAttribute("viewBox"), "-40 -20 300 200");
      assert.notEqual(stageSvg.getAttribute("id"), "diag-src-1");

      const bar = dialog.querySelector(".orbit-diagrams-zoombar") as HTMLElement | null;
      assert.ok(bar);
      env.dom.place(bar, { left: 280, top: 602, width: 240, height: 52 });
      const barLabel = bar.querySelector(".orbit-sr-only") as HTMLElement | null;
      assert.equal(bar.getAttribute("role"), "toolbar");
      assert.equal(bar.getAttribute("aria-labelledby"), barLabel?.id);
      assert.equal(barLabel?.textContent, "Diagram controls");
      const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")], [zoomOut, shown, zoomIn, copy, save] = buttons;
      assert.deepEqual(buttons.map(b => b.querySelector("svg")?.getAttribute("data-icon") ?? null), [FULL_VIEW_ICONS.zoomOut, null, FULL_VIEW_ICONS.zoomIn, FULL_VIEW_ICONS.copy, FULL_VIEW_ICONS.save]);
      const percent = async () => { await new Promise(r => setImmediate(r)); env.flushFrames(); return shown!.textContent?.trim(); };

      const parseScale = () => {
        const m = /scale\(([-0-9.]+)\)/.exec(stageSvg.style.transform);
        return m ? Number(m[1]) : NaN;
      };
      const parseTranslate = () => {
        const m = /translate\(([-0-9.]+)px,\s*([-0-9.]+)px\)/.exec(stageSvg.style.transform);
        return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: NaN, y: NaN };
      };

      layer.element.dispatchEvent(Object.assign(new env.win.Event("keydown", { bubbles: true, cancelable: true }), { key: "0", ctrlKey: false, metaKey: false, altKey: false }));
      assert.deepEqual([parseScale(), await percent()], [2, "200%"]);
      assert.equal(parseTranslate().y, 66, "reset centers the picture between the title and the toolbar");

      shown!.click();
      assert.deepEqual([parseScale(), await percent()], [1, "100%"], "a press on the scale goes to the real size");
      shown!.click();
      assert.equal(parseScale(), 2, "and from there back to the whole picture");
      shown!.click();

      zoomIn!.click();
      assert.deepEqual([parseScale(), await percent()], [1.25, "125%"]);

      zoomOut!.click();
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

      copy!.click();
      await new Promise(r => setImmediate(r));
      assert.equal(copiedSvgs.length, 1);
      assert.equal(copiedSvgs[0], svg);
      assert.match(doc.body.textContent ?? "", /Image copied to clipboard/);

      save!.click();
      await new Promise(r => setImmediate(r));
      assert.equal(savedCalls.length, 1);
      assert.equal(savedCalls[0]?.name, "Release Flow.png");
      assert.deepEqual(savedCalls[0]?.bytes, fakePng);
      assert.match(doc.body.textContent ?? "", /Saved image: Release Flow.png/);

      currentSaveAs = null;
      const origCreateUrl = env.win.URL.createObjectURL;
      const origRevokeUrl = env.win.URL.revokeObjectURL;
      let downloadedUrl = "";
      env.win.URL.createObjectURL = () => (downloadedUrl = "blob:diagram-png");
      env.win.URL.revokeObjectURL = () => {};
      try {
        save!.click();
        await new Promise(r => setImmediate(r));
        assert.equal(downloadedUrl, "blob:diagram-png");
      } finally {
        env.win.URL.createObjectURL = origCreateUrl;
        env.win.URL.revokeObjectURL = origRevokeUrl;
      }

      (env.host.language as { value: "zh" | "en" }).value = "zh";
      await new Promise(r => setImmediate(r));
      assert.deepEqual([zoomOut, zoomIn, copy, save].map(one => one!.textContent?.trim()), ["缩小", "放大", "复制图片", "保存图片"]);
      assert.equal(barLabel?.textContent, "示意图控件");

      assert.equal(env.pressKey("Escape"), true);
      if (layer.open) assert.equal(env.pressKey("Escape"), true);
      assert.equal(layer.open, false);
      assert.equal(doc.querySelector(".orbit-dialog"), null);
    } finally {
      env.dispose();
    }
  });

  test("the full view fits the picture above one row of controls, even in a short dialog", { tags: ["diagram.full-view", "diagram.buttons"] }, async () => {
    const [files, chrome] = await Promise.all([serve(), openChrome()]);
    try {
      const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
      for (let turn = 0; turn < 100; turn += 1) {
        if (await screen.run(() => "orbit" in window).catch(() => false)) break;
        await new Promise(done => setTimeout(done, 40));
      }
      const measure = async (form: "phone" | "computer", width: number, height: number, strip = 0, barZ = 0) => {
        await screen.size(width, height, form === "phone");
        await screen.rest(80);
        return screen.run(async (baseUrl: string, form: string, strip: number, barZ: number) => {
          const orbit = (window as unknown as { orbit: Record<string, any> }).orbit;
          document.querySelector(".mobile-toolbar")?.remove();
          if (strip > 0) {
            const bar = document.createElement("div");
            bar.className = "mobile-toolbar";
            bar.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${strip}px${barZ > 0 ? `;z-index:${barZ}` : ""}`;
            document.body.append(bar);
          }
          Object.assign(orbit.host.hands, { value: { form, keyboard: form === "phone" ? "screen" : "keys" } });
          const { createDiagramFullView } = await import(`${baseUrl}/src/modules/diagram/full-view.ts`) as { createDiagramFullView: (deps: unknown) => { open(svg: SVGSVGElement): unknown; close(): void } };
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", innerHeight > innerWidth ? "0 0 120 432" : "0 0 300 200");
          document.body.append(svg);
          if (!orbit.grounds.has("diagram-full")) orbit.stand("diagram-full", () => null);
          const viewer = createDiagramFullView({ ui: { host: orbit.host, here: orbit.grounds.get("diagram-full"), pressed: () => undefined }, copySvg: async () => true, exportSvgPng: async () => null });
          viewer.open(svg as unknown as SVGSVGElement);
          await new Promise(done => setTimeout(done, 300));
          const dialog = document.querySelector(".orbit-dialog")!;
          const rect = (selector: string) => {
            const at = (selector === "" ? dialog : dialog.querySelector(selector)!).getBoundingClientRect();
            return { left: at.left, right: at.right, top: at.top, bottom: at.bottom, width: at.width, height: at.height };
          };
          const bar = rect(".orbit-diagrams-zoombar"), hit = document.elementFromPoint(bar.left + bar.width / 2, bar.top + bar.height / 2);
          const box = {
            page: dialog.hasAttribute("data-page"), short: dialog.hasAttribute("data-short"), reach: hit !== null && dialog.contains(hit),
            dialog: rect(""), stage: rect(".orbit-diagrams-stage"), bar, button: rect(".orbit-diagrams-zoombar button"), picture: rect(".orbit-diagrams-stage > svg"),
          };
          viewer.close();
          svg.remove();
          document.querySelector(".mobile-toolbar")?.remove();
          await new Promise(done => setTimeout(done, 150));
          return box;
        }, files.url, form, strip, barZ);
      };

      const inside = (box: Awaited<ReturnType<typeof measure>>, width: number, what: string) => {
        assert.ok(box.stage.height >= 100 && box.stage.bottom <= box.dialog.bottom && box.stage.top >= box.dialog.top, `${what}: the picture stands in the dialog ` + JSON.stringify(box));
        assert.ok(box.picture.top >= box.stage.top && box.picture.bottom <= box.bar.top, `${what}: the fitted picture clears the controls ` + JSON.stringify(box));
        assert.ok(box.bar.height <= 64 && box.bar.top >= box.dialog.top && box.bar.bottom <= box.dialog.bottom, `${what}: the controls stand in one row inside the dialog ` + JSON.stringify(box.bar));
        assert.ok(box.bar.left >= 8 && box.bar.right <= width - 8 && box.reach, `${what}: a finger reaches the controls ` + JSON.stringify(box.bar));
      };

      const phone = await measure("phone", 390, 844);
      assert.equal(phone.page, true, "the full view is a page on a phone");
      assert.ok(phone.stage.height >= 600 && phone.stage.width === 390, JSON.stringify(phone.stage));
      inside(phone, 390, "phone");
      assert.equal(phone.button.width, 44);
      assert.ok(phone.picture.width > 100 && phone.picture.height > 20, JSON.stringify(phone.picture));

      const desk = await measure("computer", 1100, 800);
      assert.ok(desk.stage.height >= 600, JSON.stringify(desk.stage));
      inside(desk, 1100, "desktop");

      const side = await measure("phone", 667, 375, 44);
      assert.deepEqual([side.page, side.short], [true, false], "a phone on its side covers a toolbar below the dialog and keeps the full height");
      assert.ok(side.dialog.bottom >= 374, "phone on its side reaches over the covered toolbar " + JSON.stringify(side.dialog));
      inside(side, 667, "phone on its side");

      const above = await measure("phone", 667, 375, 44, 999);
      assert.deepEqual([above.page, above.short], [true, true], "a toolbar standing in front of the dialog leaves little room: the page turns short");
      assert.ok(above.dialog.bottom <= 332, "phone on its side keeps clear of a front toolbar " + JSON.stringify(above.dialog));
      inside(above, 667, "phone on its side above a front toolbar");

      const small = await measure("phone", 568, 320, 44);
      assert.deepEqual([small.page, small.short], [true, true], "a small phone on its side has little room: the page turns short");
      inside(small, 568, "small phone on its side");

      const low = await measure("computer", 1100, 320);
      assert.equal(low.short, true, "a low window has little room: the dialog turns short");
      inside(low, 1100, "low window");
    } finally {
      await chrome.close();
      files.close();
    }
  });
});
