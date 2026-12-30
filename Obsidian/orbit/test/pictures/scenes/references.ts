import { captureNote, closeModals, noteContentHeight, prepareNote, snapBox, snapClip, tryPart, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

const MARGIN = 24;
const CARD_H = 420;

export default async function references(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);

  const url1 = "https://marinelab.example.org/intertidal-mussel-monitoring-2026";
  const url2 = "https://tidegauge.example.org/station-b2-october-gale-log";
  const cardsNotePath = at.home + tell("/参考链接.md", "/Reference links.md");
  const cardsNote = [
    tell("本轮分析对照了两份站外资料，网址在文中显示为卡片。", "Two external sources used for this round, shown as cards in the text."),
    "[" + tell("岩礁潮间带贻贝群落监测手册", "Intertidal mussel monitoring manual") + "](" + url1 + " \"card\")",
    "[" + tell("B2 测波仪 10 月实测记录", "B2 wave gauge record, October") + "](" + url2 + " \"card\")",
  ].join("\n\n") + "\n";

  const citeNotePath = at.home + tell("/文献引用.md", "/Citations.md");
  const citeNote = tell(
    "风浪会把礁石上的贻贝成片掀掉[^paine1981]，空斑多久长满，要看浪有多大、周围还剩多少贻贝[^guichard2003]。大风后两周复测，低潮线的 10 个样方里有 7 个出现空斑。\n",
    "Gales tear mussels off the reef in sheets[^paine1981], and how soon a bare patch fills depends on the waves and on the mussels left around it[^guichard2003]. Two weeks after the gale, seven of the ten quadrats on the low shore had bare patches.\n",
  );

  const draftLintPath = at.home + tell("/草稿核对.md", "/Draft check.md");
  const draftLint = tell(
    [
      "### B2 样方摘要",
      "",
      "| 样方 | 10 月 | 11 月 |",
      "| --- | ---: | ---: |",
      "| B2-03 | 588 |",
      "",
      "大风当晚测波记录见 [[冬季船期安排]]，后续补测见 [[志愿者名单]]。",
      "",
      "低潮线样方均值 ^b2-low",
      "",
      "高潮位样方均值 ^b2-low",
    ].join("\n") + "\n",
    [
      "### B2 quadrat summary",
      "",
      "| Quadrat | Oct | Nov |",
      "| --- | ---: | ---: |",
      "| B2-03 | 588 |",
      "",
      "Wave log in [[Winter boat booking]], follow-up in [[Volunteer rota]].",
      "",
      "Low-shore mean ^b2-low",
      "",
      "Upper-shore mean ^b2-low",
    ].join("\n") + "\n",
  );

  await gatherSolo(stage, { [cardsNotePath]: cardsNote, [draftLintPath]: draftLint, [citeNotePath]: citeNote });
  await stage.call("config.update", { for: "device", set: { "card.fetch-online": false } });
  await stage.hand.run(() => { (window as any).app.vault.setConfig("showInlineTitle", false); });

  for (const item of [
    { url: url1, site: "marinelab.example.org", title: tell("温带岩礁潮间带贻贝群落监测手册（第 3 版）", "Temperate rocky intertidal mussel monitoring manual (3rd ed.)"), description: tell("50 × 50 厘米样方双人重复计数规程、空斑面积记录方法与大风后复测周期说明。", "Double-count protocol for 50 × 50 cm quadrats, bare-patch area scoring, and post-gale recount intervals."), author: tell("滨海生态观测网", "Coastal Monitoring Network"), date: "2026-04-12" },
    { url: url2, site: "tidegauge.example.org", title: tell("东岸 B2 测波仪 2026 年 10 月实测记录", "East Shore B2 wave gauge record, October 2026"), description: tell("10 月 26–27 日东北大风期间有效波高 3.1 米，伴随低潮位强涌浪过程。", "Significant wave height reached 3.1 m during the 26–27 October north-easterly gale."), author: tell("近岸水文站", "Coastal Hydrography Station"), date: "2026-10-29" },
  ]) {
    await tryPart("card-cache " + item.site, stage, async () => {
      const { refId } = await stage.call<{ refId: string }>("card.get", { url: item.url, titled: true });
      await stage.call("card.set-cache", {
        put: {
          refId, url: item.url, kind: "web",
          fetched: Date.parse("2026-11-18T09:50:00"), used: Date.parse("2026-11-18T09:50:00"),
          publicOnly: true, partial: false, heights: [],
          data: { kind: "web", url: item.url, site: item.site, title: item.title, description: item.description, picture: "", icon: "", author: item.author, date: item.date },
        },
      });
    });
  }

  await tryPart("references-refs", stage, async () => {
    const refs = [
      { kind: "article", label: "paine1981", title: "Intertidal Landscapes: Disturbance and the Dynamics of Pattern", authors: [{ family: "Paine", given: "R. T." }, { family: "Levin", given: "Simon A." }], issued: "1981", container: "Ecological Monographs", volume: "51", issue: "2", pages: "145-178", doi: "10.2307/2937261" },
      { kind: "article", label: "guichard2003", title: "Mussel Disturbance Dynamics: Signatures of Oceanographic Forcing from Local Interactions", authors: [{ family: "Guichard", given: "Frédéric" }, { family: "Halpin", given: "Patti M." }, { family: "Allison", given: "Gary W." }, { family: "Lubchenco", given: "Jane" }, { family: "Menge", given: "Bruce A." }], issued: "2003", container: "The American Naturalist", volume: "161", issue: "6", pages: "889-904", doi: "10.1086/375300" },
      { kind: "report", label: "coast2025", title: tell("近岸潮间带固定断面监测技术规范", "Technical guidelines for fixed-transect intertidal surveys"), authors: [{ whole: tell("近岸生态监测中心", "Coastal Ecology Centre") }], issued: "2025", publisher: tell("海洋保护区联合观测网", "Marine Reserve Network") },
      { kind: "page", label: "coast2024sheet", title: tell("大潮低潮带样方记录表填写说明", "How to fill in the quadrat sheet at low water"), authors: [{ whole: tell("近岸生态监测中心", "Coastal Ecology Centre") }], issued: "2024" },
    ];
    for (const ref of refs) await stage.call("cite.create-reference", ref);
    await stage.call("cite.update-bibliography", { file: citeNotePath });
  });

  let cardsNeed = CARD_H;
  await tryPart("references-cards", stage, async () => {
    await prepareNote(stage, cardsNotePath, 570, MARGIN);
    await stage.hand.until("two link cards drawn", () => document.querySelectorAll(".markdown-preview-view .orbit-card-box, .workspace-leaf.mod-active .orbit-card-box").length >= 2);
    await wait(300);
    await stage.still();
    cardsNeed = await captureNote(stage, "references-cards", 570, { margin: MARGIN });
  });

  await tryPart("references-picker", stage, async () => {
    await closeModals(stage);
    await stage.bare();
    await stage.openNote(at.report, "source");
    await stage.hand.run(() => {
      const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0];
      const editor = leaf.view.editor;
      editor.setCursor({ line: 2, ch: editor.getLine(2).length });
      editor.focus();
    });
    await stage.command("orbit:cite.open-cite");
    await stage.hand.until("citation picker dialog", () => !!document.querySelector(".orbit-dialog") && /Paine|风浪扰动|Intertidal/.test(document.querySelector<HTMLElement>(".orbit-dialog")!.innerText));
    await wait(250);
    const info = await snapBox(stage, "references", "picker", ".orbit-dialog", cardsNeed);
    if (info.height > cardsNeed) {
      await closeModals(stage);
      await prepareNote(stage, cardsNotePath, 570, MARGIN);
      await stage.hand.until("two link cards drawn", () => document.querySelectorAll(".markdown-preview-view .orbit-card-box, .workspace-leaf.mod-active .orbit-card-box").length >= 2);
      await wait(250);
      await captureNote(stage, "references-cards", 570, { height: info.height, margin: MARGIN });
    }
    await closeModals(stage);
  });

  let lintHeight = 0;
  let citeNeed = 0;
  await tryPart("references-cite-measure", stage, async () => {
    await prepareNote(stage, citeNotePath, 570, MARGIN);
    await stage.hand.until("citations and bibliography rendered", () => {
      const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view");
      return !!view && /参考文献|References/.test(view.innerText) && view.querySelectorAll(".footnotes li, [data-footnote-ref]").length >= 2;
    });
    await wait(350);
    await stage.still();
    citeNeed = await noteContentHeight(stage) + 2 * MARGIN;
  });

  await tryPart("references-lint", stage, async () => {
    await closeModals(stage);
    await stage.bare();
    await stage.openNote(draftLintPath, "source");
    await stage.call("lint.check", { file: draftLintPath });
    await stage.command("orbit:lint.open-note");
    await stage.hand.run(() => {
      const { app } = window as any;
      app.workspace.rightSplit?.expand?.();
      for (const leaf of app.workspace.getLeavesOfType("orbit-lint.findings")) app.workspace.revealLeaf(leaf);
    });
    await stage.hand.until("lint findings listed", () => {
      const leaves = (window as any).app.workspace.getLeavesOfType("orbit-lint.findings");
      let count = 0;
      for (const leaf of leaves) count = Math.max(count, [...leaf.view.contentEl.querySelectorAll('[role="row"][data-id]')].filter((el: HTMLElement) => el.getClientRects().length).length);
      return count >= 4;
    });
    await stage.size(1400, 800);
    await stage.hand.run(() => { (window as any).app.workspace.rightSplit.setSize(570); });
    await stage.still();
    await wait(200);
    const box = await stage.hand.run((citeNeed: number) => {
      const el = document.querySelector<HTMLElement>(".workspace-leaf-content[data-type='orbit-lint.findings']");
      const view = el!.querySelector<HTMLElement>(".view-content")!;
      const vr = view.getBoundingClientRect();
      const rows = [...view.querySelectorAll<HTMLElement>("[role=row][data-id]")]
        .filter(one => one.getClientRects().length)
        .map(one => one.getBoundingClientRect().bottom);
      const bottom = Math.max(...rows) - vr.top;
      return { x: Math.round(vr.left), y: Math.round(vr.top), width: 570, height: Math.max(Math.ceil(bottom + 22), citeNeed) };
    }, citeNeed);
    lintHeight = box.height;
    const info = await snapClip(stage, "references-lint", box);
    console.log("LINT SHOT " + JSON.stringify({ height: box.height, citeNeed, cutY: info.cutY, minFont: info.minFontPx, ovX: info.overflowX }));
  });

  await tryPart("references-cite", stage, async () => {
    await prepareNote(stage, citeNotePath, 570, MARGIN);
    await stage.hand.until("citations and bibliography rendered", () => {
      const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .markdown-preview-view");
      return !!view && /参考文献|References/.test(view.innerText) && view.querySelectorAll(".footnotes li, [data-footnote-ref]").length >= 2;
    });
    await wait(350);
    await stage.still();
    await captureNote(stage, "references-cite", 570, { height: lintHeight, margin: MARGIN });
  });
}
