import { closeModals, snapClip, tryPart, untilLong, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

const DIALOG_SEL = ".orbit-dialog.orbit-export-window, .orbit-dialog:has(.orbit-export-look)";
const MARK_SEL = '.orbit-dialog[data-pic-export="1"]';
const W = 1160;

async function fitExportLook(stage: Stage, lookHeight: number): Promise<{ x: number; y: number; width: number; height: number }> {
  const h = Math.round(lookHeight);
  await stage.hand.run(({ sel, w, h }: { sel: string; w: number; h: number }) => {
    const dlg = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1)!;
    dlg.dataset["picExport"] = "1";
    dlg.style.width = w + "px";
    dlg.style.minWidth = w + "px";
    dlg.style.maxWidth = w + "px";
    dlg.style.height = "auto";
    dlg.style.minHeight = "0px";
    dlg.style.maxHeight = "none";
    const body = dlg.querySelector<HTMLElement>(".orbit-dialog-body");
    if (body) {
      body.style.maxHeight = "none";
      body.style.height = "auto";
      body.style.overflow = "visible";
    }
    const text = dlg.querySelector<HTMLElement>(".orbit-dialog-text")!;
    const look = dlg.querySelector<HTMLElement>(".orbit-export-look")!;
    text.style.height = "auto";
    text.style.flex = "none";
    const gap = parseFloat(getComputedStyle(text).rowGap) || 12;
    const rows = getComputedStyle(text).gridTemplateRows.split(" ").filter(Boolean);
    const lr = look.getBoundingClientRect(), tr = text.getBoundingClientRect();
    let acc = tr.top, idx = 1;
    for (let i = 0; i < rows.length; i++) {
      const rh = parseFloat(rows[i]!);
      if (lr.top >= acc - 2 && lr.top < acc + rh + 2) { idx = i; break; }
      acc += rh + gap;
    }
    rows[idx] = h + "px";
    text.style.gridTemplateRows = rows.join(" ");
    look.style.height = h + "px";
    look.style.minHeight = "0px";
    look.style.maxHeight = "none";
  }, { sel: DIALOG_SEL, w: W, h });
  await stage.still();
  return stage.hand.run((sel: string) => {
    const dlg = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1)!;
    const r = dlg.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
  }, DIALOG_SEL);
}

async function assertNoScroll(stage: Stage, label: string): Promise<void> {
  const info = await stage.hand.run(() => {
    const look = document.querySelector<HTMLElement>('.orbit-dialog[data-pic-export="1"] .orbit-export-look')!;
    const dlg = document.querySelector<HTMLElement>('.orbit-dialog[data-pic-export="1"]')!;
    return { ls: look.scrollHeight, lc: look.clientHeight, lw: look.scrollWidth, lcw: look.clientWidth };
  });
  if (info.ls > info.lc + 1 || info.lw > info.lcw + 1) {
    throw new Error(label + " overflows its window: " + JSON.stringify(info));
  }
}

export default async function exportScene(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);
  const galeLink = at.gale.replace(/\.md$/, "");
  const firstLink = at.first.replace(/\.md$/, "");
  const secondLink = at.second.replace(/\.md$/, "");
  const countingLink = at.counting.replace(/\.md$/, "");

  const reportNote = tell(
    [
      "---",
      "author: 林青",
      "date: 2026-11-18",
      "project: 秋季报告",
      "round: 第二轮",
      "---",
      "",
      "10 月 11–13 日和 11 月 10–12 日完成两轮大潮低潮调查，共覆盖 48 个样方：A1 泥滩 16 个，B2 岩礁 20 个，C3 牡蛎礁 12 个。两轮平均密度从每平方米 412 个降到 268 个。大风过程见 [[" + galeLink + "|10 月 28 日 B2 大风后]]，复测结果见 [[" + secondLink + "|11 月 11 日 B2 复测]]。",
      "",
      "> [!note] 主要结论",
      "> B2 岩礁低潮线贻贝平均密度从每平方米 588 个降至 308 个，高潮位变化很小（236 降到 228）；C3 牡蛎礁在 5% 计数误差内保持稳定。",
      "",
      "## 调查方法",
      "",
      "每个断面在低潮前后两小时内完成，样方用 50 × 50 厘米铁框随机放置。每个样方由同一个人数两遍；两遍相差超过 5%，换一个人再数。密度按每平方米个体数记录，同时记录荔枝螺数量、空斑面积和照片编号。首轮水温 21.4 °C、盐度 28.9，低潮最低潮高 0.3 米，20 个样方在 80 分钟内数完。",
      "",
      "## 结果",
      "",
      "B2 低潮线 10 个样方平均从 588 降到 308，高潮位 10 个样方从 236 到 228，变化很小。A1 泥滩和 C3 牡蛎礁没有明显变化。",
      "",
      "| 断面 | 样方数 | 10 月均值 | 11 月均值 | 变化 |",
      "| --- | ---: | ---: | ---: | ---: |",
      "| A1 泥滩 | 16 | 148 | 141 | -5% |",
      "| B2 低潮线 | 10 | 588 | 308 | -48% |",
      "| B2 高潮位 | 10 | 236 | 228 | -3% |",
      "| C3 牡蛎礁 | 12 | 187 | 180 | -4% |",
      "",
      "物种数也以 B2 岩礁下降最多，从 37 种降到 31 种；A1 泥滩从 24 种降到 23 种，C3 牡蛎礁从 31 种降到 30 种。",
      "",
      "| 断面 | 10 月物种数 | 11 月物种数 |",
      "| --- | ---: | ---: |",
      "| A1 泥滩 | 24 | 23 |",
      "| B2 岩礁 | 37 | 31 |",
      "| C3 牡蛎礁 | 31 | 30 |",
      "",
      "## 讨论",
      "",
      "10 月 26 日夜里起东北风 9 级，27 日傍晚才减弱，站上的测波仪最高记到 3.1 米。28 日上礁时，低潮线的贻贝成片剥落，足丝还留在石头上，最大一块空斑约 40 × 30 厘米。",
      "",
      "11 月 11 日复测时，低潮线的 10 个样方有 7 个出现空斑。荔枝螺每平方米 4 个，10 月是 5 个，不像是被吃掉的。高潮位没有看到成片剥落，说明这一次损失集中在低潮线。",
      "",
      "C3 牡蛎礁同期从 187 个降到 180 个，仍在两遍计数允许的 5% 之内；A1 泥滩从 148 个降到 141 个，幅度同样很小。",
      "",
      "10 月 28 日来不及数样方，只拍了 17 张照片。7 个有空斑的样方正在用 11 月 11 日的照片重数。",
      "",
      "## 结论与后续工作",
      "",
      "- 重数有空斑的 7 个样方",
      "- 决定 B2 要不要设永久样方",
      "- 核对水温和盐度",
      "- 画出 8 月到 11 月的密度变化",
    ].join("\n") + "\n",
    [
      "---",
      "author: Qing Lin",
      "date: 2026-11-18",
      "project: Autumn report",
      "round: Second round",
      "---",
      "",
      "Two spring-tide rounds (11–13 October and 10–12 November) covered 48 quadrats: 16 on the A1 mudflat, 20 on the B2 reef and 12 on the C3 oyster bed. Mean density across both fell from 412 to 268 per m². See [[" + galeLink + "|28 Oct B2 after the gale]] and [[" + secondLink + "|11 Nov B2 second round]].",
      "",
      "> [!note] Key finding",
      "> Low-shore mussel density on B2 fell from 588 to 308 per m² while the upper shore barely changed (236 to 228); C3 remained within the 5% count margin.",
      "",
      "## Methods",
      "",
      "Each transect was surveyed within two hours of low water with 50 × 50 cm frames. One person counted every quadrat twice; if the two counts differed by more than 5%, somebody else counted it again. We recorded mussels per m² alongside whelks and bare patches. Round one water was 21.4 °C at salinity 28.9.",
      "",
      "## Results",
      "",
      "Across the ten low-shore quadrats of B2 the mean fell from 588 to 308, while the upper shore barely moved from 236 to 228. A1 and C3 stayed close to October.",
      "",
      "| Transect | Quadrats | October | November | Change |",
      "| --- | ---: | ---: | ---: | ---: |",
      "| A1 mudflat | 16 | 148 | 141 | -5% |",
      "| B2 low shore | 10 | 588 | 308 | -48% |",
      "| B2 upper shore | 10 | 236 | 228 | -3% |",
      "| C3 oyster bed | 12 | 187 | 180 | -4% |",
      "",
      "Species richness dropped most on B2 reef, from 37 to 31; A1 went from 24 to 23 and C3 from 31 to 30.",
      "",
      "| Transect | Oct species | Nov species |",
      "| --- | ---: | ---: |",
      "| A1 mudflat | 24 | 23 |",
      "| B2 reef | 37 | 31 |",
      "| C3 oyster bed | 31 | 30 |",
      "",
      "## Discussion",
      "",
      "A force-9 north-easterly blew from the night of 26 October until the evening of the 27th, with a maximum 3.1 m wave height on the station gauge. On the reef on the 28th, low-shore mussels had come off in sheets, their threads still on the rock; the largest bare patch was about 40 × 30 cm.",
      "",
      "On 11 November seven of the ten low-shore quadrats had bare patches. Whelks stood at 4 per m² against 5 in October, so hardly eaten. No sheet loss appeared on the upper shore, so the loss stayed on the low shore.",
      "",
      "Over the same weeks C3 oyster bed went from 187 to 180 per m², still within the 5% allowed between two counts, and A1 mudflat from 148 to 141.",
      "",
      "On 28 October there was no time to count; 17 photographs show the damage. Seven quadrats are being counted again from the photographs of 11 November.",
      "",
      "## Conclusions and next steps",
      "",
      "- Recount the seven quadrats with bare patches",
      "- Decide on permanent quadrats on B2",
      "- Check the water data",
      "- Draw the density from August to November",
    ].join("\n") + "\n",
  );

  const mdNotePath = at.home + tell("/复测摘要.md", "/Recount summary.md");
  const mdNote = tell(
    [
      "---",
      "author: 林青",
      "date: 2026-11-18",
      "round: 第二轮",
      "station: 东岸测站",
      "---",
      "",
      "10 月 26–27 日的大风把 B2 低潮线的贻贝成片掀掉。大风前的计数见[[" + firstLink + "|首轮记录]]，现场情况见[[" + galeLink + "|大风记录]]，复测结果见[[" + secondLink + "|复测记录]]。",
      "",
      "| 断面 | 10 月 | 11 月 |",
      "| --- | ---: | ---: |",
      "| A1 泥滩 | 148 | 141 |",
      "| B2 低潮线 | 588 | 308 |",
      "| B2 高潮位 | 236 | 228 |",
      "| C3 牡蛎礁 | 187 | 180 |",
    ].join("\n") + "\n",
    [
      "---",
      "author: Qing Lin",
      "date: 2026-11-18",
      "round: Second round",
      "station: East Shore station",
      "---",
      "",
      "The gale of 26–27 October tore the mussels off the low shore of B2 in sheets. The counts before it are in [[" + firstLink + "|First round]], the damage in [[" + galeLink + "|Gale damage]], the recount in [[" + secondLink + "|Second round]].",
      "",
      "| Transect | October | November |",
      "| --- | ---: | ---: |",
      "| A1 mudflat | 148 | 141 |",
      "| B2 low shore | 588 | 308 |",
      "| B2 upper shore | 236 | 228 |",
      "| C3 oyster bed | 187 | 180 |",
    ].join("\n") + "\n",
  );

  await gatherSolo(stage, { [at.report]: reportNote, [mdNotePath]: mdNote });
  await stage.hand.run(() => { (window as any).app.vault.setConfig("showInlineTitle", false); });

  let mdLookH = 0;
  await tryPart("export-md", stage, async () => {
    await closeModals(stage);
    await stage.bare();
    await stage.size(1320, 1750);
    await stage.openNote(mdNotePath, "source");
    await stage.command("workspace:export-pdf");
    await stage.hand.until("export dialog ready", () => {
      const dlg = document.querySelector<HTMLElement>(".orbit-dialog");
      return !!dlg && !!dlg.querySelector(".orbit-export-look") && !dlg.querySelector(".orbit-loading-state");
    });
    await stage.hand.run(() => {
      const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1)!;
      (dlg.querySelector('[data-orbit-option="md"]') as HTMLElement)?.click();
    });
    await stage.hand.until("markdown look drawn", () => !!document.querySelector(".orbit-dialog .orbit-export-md") && !document.querySelector(".orbit-dialog .orbit-loading-state"));
    await wait(350);
    await stage.still();
    await fitExportLook(stage, 600);
    mdLookH = await stage.hand.run(() => {
      const look = document.querySelector<HTMLElement>('.orbit-dialog[data-pic-export="1"] .orbit-export-look')!;
      const main = look.querySelector<HTMLElement>(".orbit-export-md-main")!;
      const side = look.querySelector<HTMLElement>(".orbit-export-md-side")!;
      const lr = look.getBoundingClientRect();
      return Math.ceil(Math.max(main.getBoundingClientRect().bottom, side.getBoundingClientRect().bottom) - lr.top) + 6;
    });
    const clip = await fitExportLook(stage, mdLookH);
    await assertNoScroll(stage, "export-md");
    const info = await snapClip(stage, "export-md", clip, { rootSelector: MARK_SEL });
    console.log("EXPORT MD " + JSON.stringify({ mdLookH, h: clip.height, cutY: info.cutY, ovX: info.overflowX }));
    await closeModals(stage);
  });

  const pdfLookH = Math.round(866 - mdLookH);
  await tryPart("export-pdf", stage, async () => {
    if (pdfLookH < 540 || pdfLookH > 816) throw new Error("pdf look height out of budget: " + pdfLookH + " (mdLookH=" + mdLookH + ")");
    await closeModals(stage);
    await stage.bare();
    await stage.size(1320, 1750);
    await stage.openNote(at.report, "source");
    await stage.command("workspace:export-pdf");
    await stage.hand.until("export dialog ready", () => {
      const dlg = document.querySelector<HTMLElement>(".orbit-dialog");
      return !!dlg && !!dlg.querySelector(".orbit-export-look") && !dlg.querySelector(".orbit-loading-state");
    });
    await stage.hand.run(() => {
      const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1)!;
      const bar = dlg.querySelector(".orbit-alert-bar");
      if (bar) {
        const bs = [...bar.querySelectorAll<HTMLButtonElement>("button")];
        bs.at(-1)?.click();
      }
    });
    await untilLong(stage, "pdf two pages painted without alert", () => stage.hand.run(() => {
      if (document.querySelector(".orbit-dialog .orbit-alert-bar") || document.querySelector(".orbit-dialog .orbit-loading-state")) return false;
      const pages = document.querySelector<HTMLElement>(".orbit-dialog .orbit-export-pages");
      if (!pages || getComputedStyle(pages).visibility !== "visible") return false;
      const slots = [...pages.querySelectorAll<HTMLElement>(".orbit-export-page")];
      return slots.length === 2 && slots.every(s => (s.querySelector("canvas")?.width ?? 0) > 0);
    }), 45_000);
    await stage.still();
    const clip = await fitExportLook(stage, pdfLookH);
    await assertNoScroll(stage, "export-pdf");
    const info = await snapClip(stage, "export-pdf", clip, { rootSelector: MARK_SEL });
    console.log("EXPORT PDF " + JSON.stringify({ pdfLookH, h: clip.height, cutY: info.cutY, ovX: info.overflowX }));
    await closeModals(stage);
  });
}
