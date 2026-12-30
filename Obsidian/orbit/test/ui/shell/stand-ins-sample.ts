import { createElement } from "preact";
import { createObsidianExportAdapter } from "../../../src/platform/export-adapter.ts";
import { Component } from "../../../src/ui/rich-field/internals.ts";
import { renderSafeMarkdown } from "../../../src/ui/rich-field/safe-markdown.ts";
import { command, contract, implement, operation, shape, type Module } from "../../../src/kernel/index.ts";
import { screens, state } from "../../../src/ui/index.ts";
import { drawCard } from "../../../src/modules/card/draw/index.ts";
import { DEFAULT_LOOK } from "../../modules/card/draw/page/page.ts";

const name = { en: "Reading sample", zh: "阅读示例" };
const begin = operation({ id: "reading-sample.begin", feature: "card.show", name, what: name, does: "read", agent: "may", input: shape({}) });
const of = contract({ id: "reading-sample", name, uses: [screens], operations: { begin }, gives: [command(begin)] });
export const sample: Module[] = [{ of, load: async () => ({ default: implement(of, context => {
  const ui = context.use(screens);
  let presses = 0;
  const owner = new Component();
  owner.load();
  const registered = ui.standIns!({
    where: "line",
    of(link) {
      if (link.title !== "card") return null;
      const url = link.to;
      return {
        key: url,
        draw(place) {
          return () => createElement("div", { ref: (node: HTMLDivElement | null) => {
            if (node) Object.assign(node, { currentLine: place.line });
          } }, drawCard({
            ref: { id: url, provider: "web", key: url, url }, look: DEFAULT_LOOK,
            ownWidth: null, on: place.in === "paper" ? "paper" : "screen",
            face: url.endsWith("/load") ? { is: "press" } : { is: "card", isOld: false, isRenewing: false, data: {
              kind: "web", v: 1, url, site: "Example", title: "The reading room", description: "Notes from the library",
              picture: "", icon: "", author: "", date: "",
            } },
            picture: () => state({ is: "press" }), does: { load: () => { presses++; } },
          }));
        },
      };
    },
  });
  Object.assign(window, { sample: {
    line: (selector: string) => (document.querySelector(selector + " .orbit-card-box")?.parentElement?.parentElement as any)?.currentLine?.(),
    async render(markdown: string, mode: string) {
      const root = document.createElement("div"), app = (window as any).app;
      if (mode === "paper") {
        const adapter = createObsidianExportAdapter(app.plugins.plugins.orbit, () => navigator.language, () => { throw new Error("The reading sample cannot save files."); });
        const lifetime = adapter.createRenderLifetime();
        lifetime.load();
        try {
          await adapter.renderMarkdown(markdown, root, "Read.md", lifetime);
          const desktop = await adapter.desktop();
          if (!desktop) throw new Error("Missing PDF backend");
          const popup = await desktop.openPrintWindow({ width: 720, height: 960 });
          try {
            popup.doc.body.innerHTML = root.innerHTML;
            const data = await popup.printToBytes({ open: false, printBackground: true, preferCSSPageSize: true, scale: 1, generateDocumentOutline: false, generateTaggedPDF: false });
            const pdf = await (await adapter.loadPdfJs()).getDocument({ data }).promise;
            try {
              const page = await pdf.getPage(1) as any;
              const text = (await page.getTextContent()).items.map((item: any) => item.str).join(" ");
              return { card: root.querySelector(".orbit-card-box")?.getAttribute("data-on"), buttons: root.querySelectorAll("button").length, text };
            } finally { await pdf.destroy(); }
          } finally { popup.close(); }
        } finally { lifetime.unload(); }
      } else {
        await renderSafeMarkdown(app, markdown, root, "Read.md", owner, { policy: mode === "strict" ? "strict" : "default" });
      }
      const button = root.querySelector("button");
      button?.click();
      return { presses, card: root.querySelector(".orbit-card-box")?.getAttribute("data-on"), buttons: root.querySelectorAll("button").length, link: Boolean(root.querySelector("a.external-link")) };
    },
  } });
  context.signal.addEventListener("abort", () => { registered.end(); owner.unload(); }, { once: true });
  return { operations: { begin: () => undefined } };
}) }) }];
