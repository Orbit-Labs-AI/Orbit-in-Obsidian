import assert from "node:assert/strict";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CENTRE_SIZES,
  checkBaseline,
  formatBaselineDiff,
  measureCentre,
  type BaselineEntry,
  type CentreKind,
  type CentreMeasure,
  type MeasuredSurface,
} from "../kit/visual/centre.ts";
import { stock } from "./stock.ts";
import { codeOf } from "./gallery/code.ts";
import { pageHost } from "./gallery/host.ts";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import type { Win } from "../../src/ui/life.ts";
import { openChrome } from "./kit/chrome.ts";
import { oneFile } from "./kit/one-file.ts";

type Book = { orbit: { errors: string[]; settings: Record<"page" | "language" | "theme" | "size" | "width", { value: string }> } };

test("the gallery carries each icon named literally by a source", t => {
  const dom = createDom({ language: "en" }), { host } = pageHost("en", dom.window as unknown as Win);
  t.after(() => { host.life.end(); dom.dispose?.(); });
  const src = new URL("../../src/", import.meta.url), names = new Set<string>();
  for (const file of globSync("**/*.ts", { cwd: src })) {
    const text = readFileSync(new URL(file, src), "utf8");
    for (const [, name] of text.matchAll(/(?:\bicon|^\s*"icon")\s*[:=]\s*"([a-z0-9-]+)"/gm)) {
      names.add(name!);
    }
  }
  const missing = [...names].filter(name => {
    const icon = host.icon(name);
    return icon?.localName !== "svg" || !icon.querySelector("path[d], circle[r], rect[width], line[x1], polyline[points], polygon[points], ellipse[rx]");
  });
  assert.deepEqual(missing.sort(), []);
});

test("the gallery is one file that opens from the disk, finds by purpose, and draws every page in both languages", async () => {
  const folder = mkdtempSync(join(tmpdir(), "orbit-gallery-")), file = join(folder, "index.html"), page = oneFile();
  assert.equal(/<(?:link|script)[^>]+(?:href|src)=(?!"data:)/.test(page), false, "it loads nothing beside itself");
  writeFileSync(file, page);
  const chrome = await openChrome();
  try {
    const screen = await chrome.page(`file://${file}`);
    await screen.size(1100, 800);
    for (let turn = 0; turn < 100 && !await screen.run(() => "orbit" in window).catch(() => false); turn += 1) await new Promise(done => setTimeout(done, 50));
    await screen.click(await screen.at(".gallery-find"));
    await screen.type("就地修改");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".gallery-entry")].map(entry => entry.firstChild!.textContent)), ["可改词"]);
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => [location.hash, document.querySelector(".gallery-name")!.firstChild!.textContent, document.querySelector(".gallery-code")!.textContent!.startsWith("sentence(")]), ["#editable-word", "可改词", true]);
    const stockIds = stock.map(one => one.declaration.id);
    const drawn = await screen.run(async (ids: string[]) => {
      const { settings, errors } = (window as unknown as Book).orbit, empty: string[] = [];
      for (const language of ["en", "zh"]) for (const id of ["start", "rules", "whole", ...ids]) {
        settings.language.value = language; settings.page.value = id;
        await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
        const stage = document.querySelector(".gallery-stage")!, grounds = [...stage.querySelectorAll(".gallery-ground")];
        if (!stage.textContent!.trim() || grounds.some(ground => !ground.querySelector(".orbit-root")?.childElementCount)) empty.push(`${language} ${id}`);
      }
      return { empty, errors: errors.splice(0) };
    }, stockIds);
    assert.deepEqual(drawn, { empty: [], errors: [] });

    await screen.run(() => {
      const style = document.createElement("style");
      style.id = "orbit-centre-gallery-style";
      style.textContent = [
        ".gallery-list,.gallery-settings,.gallery-head,.gallery-caption,.gallery-code,.gallery-foot{display:none!important;}",
        ".gallery-book{grid-template-columns:minmax(0,1fr)!important;}",
        ".gallery-main{padding:0 0 100vh 0!important;}",
        ".gallery-stage{max-inline-size:none!important;}",
        ".gallery-states{grid-template-columns:minmax(0,1fr)!important;margin:0!important;gap:24px!important;}",
        ".gallery-ground{padding:0!important;}",
        ".gallery-part+.gallery-part{margin:0!important;}",
      ].join("");
      document.head.appendChild(style);
      const { settings } = (window as unknown as Book).orbit;
      settings.theme.value = "default-light";
      settings.language.value = "en";
      settings.size.value = "16";
      settings.width.value = "";
    });

    const fnSource = measureCentre.toString();
    const beside = stock.flatMap(({ declaration, examples }) => examples.map((example, index) => example.beside ? `${declaration.id}-${index}` : null)).filter((id): id is string => id !== null);
    const measured: MeasuredSurface[] = [];
    for (const sz of CENTRE_SIZES) {
      await screen.size(sz.width, sz.height, sz.touch);
      const batch = await screen.run(
        async (payload: { ids: string[]; beside: string[]; width: number; height: number; sizeName: string; fnSource: string }) => {
          const { settings } = (window as unknown as Book).orbit;
          const measureFn = new Function("return (" + payload.fnSource + ")")() as typeof measureCentre;
          const out: { page: string; size: string; owner: string; measure: CentreMeasure }[] = [];
          const settle = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 25))));
          for (const id of payload.ids) {
            settings.page.value = id;
            await settle();
            for (let turn = 0; turn < 25; turn += 1) {
              const probing = [...document.body.children].some(
                el => el instanceof HTMLElement && el.style.opacity === "0" && el.style.pointerEvents === "none",
              );
              if (!probing) break;
              await new Promise(done => setTimeout(done, 20));
            }
            const figures = [...document.querySelectorAll<HTMLElement>(".gallery-stage .gallery-example")];
            for (let idx = 0; idx < figures.length; idx += 1) {
              const fig = figures[idx]!;
              const still = fig.querySelector<HTMLElement>(".gallery-still");
              const ground = fig.querySelector<HTMLElement>(".gallery-ground");
              const groundRoot = fig.querySelector<HTMLElement>(".gallery-ground > .orbit-root") ?? ground;
              if (!groundRoot) continue;
              if (["list", "table", "thread", "action-row", "segmented"].includes(id)) {
                const over = groundRoot.scrollWidth - groundRoot.clientWidth;
                if (over > 1) throw new Error(`${id}#${idx} overflows by ${over}px at ${payload.sizeName}`);
              }
              let target: HTMLElement = groundRoot;
              let kind: CentreKind = "page";
              let restoreInert = false;
              if (still) {
                if (still.inert) {
                  still.inert = false;
                  restoreInert = true;
                }
                const dlg = still.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
                if (dlg) {
                  target = dlg;
                  kind = "dialog";
                } else {
                  const layer = still.querySelector<HTMLElement>(".orbit-layer");
                  if (layer) target = layer;
                }
              } else {
                const dlg = groundRoot.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
                if (dlg) {
                  target = dlg;
                  kind = "dialog";
                }
              }
              target.scrollIntoView({ block: "start", behavior: "instant" });
              try {
                const measure = measureFn(target, {
                  kind,
                  viewportWidth: payload.width,
                  viewportHeight: payload.height,
                  clipToViewport: true,
                  openedBeside: payload.beside.includes(ground?.id ?? ""),
                });
                out.push({ page: "gallery/" + id + "#" + String(idx), size: payload.sizeName, owner: "ui", measure });
              } finally {
                if (restoreInert && still) still.inert = true;
              }
            }
          }
          return out;
        },
        { ids: stockIds, beside, width: sz.width, height: sz.height, sizeName: sz.name, fnSource },
      );
      measured.push(...batch);
    }

    await screen.run(() => { document.getElementById("orbit-centre-gallery-style")?.remove(); });
    assert.deepEqual(chrome.logs, []);

    const baselineAll = JSON.parse(
      readFileSync(new URL("./centre-baseline.json", import.meta.url), "utf8"),
    ) as BaselineEntry[];
    const galleryBaseline = baselineAll.filter(entry => entry.page.startsWith("gallery/"));
    const diff = checkBaseline(measured, galleryBaseline);
    assert.ok(
      diff.regressions.length === 0 && diff.improvements.length === 0,
      "Gallery one-centre check failed against Obsidian/orbit/test/ui/centre-baseline.json:\n" + formatBaselineDiff(diff),
    );
  } finally { await chrome.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("the code below an example is what a session writes, without the box that lines it up", () => {
  const createElement = (..._: unknown[]) => null, Button = {}, nothing = () => {}, line = (...kids: unknown[]) => kids;
  assert.equal(codeOf(() => line(createElement(Button, { label: ["保存", "Save (all)"], onPress: nothing }), createElement("div", null))), 'h(Button, { label: ["保存", "Save (all)"], onPress })');
});
