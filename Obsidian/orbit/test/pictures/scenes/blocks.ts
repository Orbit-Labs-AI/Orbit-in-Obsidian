import { captureNote, noteContentHeight, prepareNote, tryPart, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

const FENCE = String.fromCharCode(96).repeat(3);
const MARGIN = 24;

export default async function blocks(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);

  const formNotePath = at.home + tell("/现场补录.md", "/Field entry.md");
  const formTitle = tell("补录一条样方", "Log a quadrat");
  const formNote = tell(
    [
      "| 样方 | 潮位 | 贻贝（个/㎡） |",
      "| --- | --- | ---: |",
      "| B2-03 | 低潮线 | 312 |",
      "| B2-04 | 低潮线 | 296 |",
      "| B2-12 | 高潮位 | 232 |",
      "",
      FENCE + "orbit",
      "form: 补录一条样方",
      FENCE,
      "",
    ].join("\n") + "\n",
    [
      "| Quadrat | Zone | Mussels (/m²) |",
      "| --- | --- | ---: |",
      "| B2-03 | Low shore | 312 |",
      "| B2-04 | Low shore | 296 |",
      "| B2-12 | Upper shore | 232 |",
      "",
      FENCE + "orbit",
      "form: Log a quadrat",
      FENCE,
      "",
    ].join("\n") + "\n",
  );

  const flowNotePath = at.home + tell("/采样复测流程.md", "/Counting workflow.md");
  const flowNote = [
    FENCE + "mermaid",
    "flowchart LR",
    "  A[" + tell("大潮低潮上礁", "Spring low tide") + "] --> B[" + tell("50cm样方数两遍", "Count 50cm twice") + "]",
    "  B --> C{" + tell("相差超5%?", "Diff > 5%?") + "}",
    "  C -->|" + tell("是", "Yes") + "| D[" + tell("换人复测", "Second counter") + "]",
    "  C -->|" + tell("否", "No") + "| E[" + tell("写入现场记录", "Save field log") + "]",
    "  D --> E",
    FENCE,
    "",
  ].join("\n");

  const heatNotePath = at.home + tell("/断面密度热力图.md", "/Transect density heatmap.md");
  const heatNote = tell(
    [
      "## 断面密度",
      "",
      "八到十一月，B2 和 C3 每月大潮各测一轮，B2 分低潮线和高潮位记。",
      "",
      FENCE + "heatmap",
      "title: B2 和 C3 月度平均密度（个/㎡）",
      "columns [8月, 9月, 10月, 11月]",
      "row B2低潮 [640, 618, 588, 308]",
      "row B2高潮 [252, 244, 236, 228]",
      "row C3牡蛎 [183, 190, 187, 180]",
      "values on",
      FENCE,
      "",
      "B2 低潮线从 588 降到 308，其他两行变化很小。",
      "",
    ].join("\n") + "\n",
    [
      "## Density by transect",
      "",
      "From August to November B2 and C3 were surveyed once a month on a spring tide, B2 on its low and upper shore.",
      "",
      FENCE + "heatmap",
      "title: Monthly mean density on B2 and C3 (per m²)",
      "columns [Aug, Sep, Oct, Nov]",
      "row B2-low [640, 618, 588, 308]",
      "row B2-high [252, 244, 236, 228]",
      "row C3-oyster [183, 190, 187, 180]",
      "values on",
      FENCE,
      "",
      "B2 low shore fell from 588 to 308 while the other two rows barely moved.",
      "",
    ].join("\n") + "\n",
  );

  await gatherSolo(stage, { [formNotePath]: formNote, [heatNotePath]: heatNote, [flowNotePath]: flowNote });
  await stage.hand.run(() => { (window as any).app.vault.setConfig("showInlineTitle", false); });

  const heatReady = async () => {
    await prepareNote(stage, heatNotePath, 580, MARGIN);
    await stage.hand.until("heatmap svg rendered", () => {
      const svgs = [...document.querySelectorAll<SVGSVGElement>(".markdown-preview-view svg")].filter(s => s.querySelectorAll("rect").length >= 10 && s.getBoundingClientRect().height > 100);
      return svgs.length > 0;
    });
    await wait(300);
    await stage.still();
  };
  const formReady = async () => {
    await prepareNote(stage, formNotePath, 560, MARGIN);
    await stage.hand.until("form rendered with fields", () =>
      document.querySelectorAll(".markdown-preview-view [data-orbit-form] input, .markdown-preview-view [data-orbit-form] select, .markdown-preview-view [data-orbit-form] button").length >= 2,
    );
    await wait(250);
    await stage.still();
  };

  let rowNeed = 0;
  await tryPart("blocks-measure", stage, async () => {
    await formReady();
    const formNeed = await noteContentHeight(stage) + 2 * MARGIN;
    await heatReady();
    const heatNeed = await noteContentHeight(stage) + 2 * MARGIN;
    rowNeed = Math.max(formNeed, heatNeed);
  });

  await tryPart("blocks-heatmap", stage, async () => {
    await heatReady();
    await captureNote(stage, "blocks-heatmap", 580, { height: rowNeed, margin: MARGIN });
  });

  await tryPart("blocks-form", stage, async () => {
    await formReady();
    await captureNote(stage, "blocks-form", 560, { height: rowNeed, margin: MARGIN });
  });

  await tryPart("blocks-mermaid", stage, async () => {
    await prepareNote(stage, flowNotePath, 1160, MARGIN);
    await stage.hand.until("mermaid svg rendered", () => {
      const svg = document.querySelector<SVGSVGElement>(".markdown-preview-view .mermaid svg");
      return !!svg && svg.getBoundingClientRect().height > 40;
    });
    await wait(350);
    await stage.still();
    await captureNote(stage, "blocks-mermaid", 1160, { margin: MARGIN });
  });
}
