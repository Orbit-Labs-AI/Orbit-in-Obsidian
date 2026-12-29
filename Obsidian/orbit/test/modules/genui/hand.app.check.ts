import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const table = "| Month | Count |\n| --- | ---: |\n| Jan | 2 |\n| Feb | 17 |\n| Mar | 6 |\n| Apr | 4 |\n\n";
const session = await openOrbitApp({ name: "genui-hand", deadlineMs: 120_000, seedFiles: { "Birds.md": table, "Beach.md": table } });
const shots = process.env["ORBIT_GATE_OUT"];
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "hand-"));
const ready = () => hand.until("the kernel runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));

async function exercise(width: number, path: string) {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: false });
  if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
    await hand.key("Escape", "Escape", 27);
    await hand.until("the dialog left from the step before closes", () => !document.querySelector(".orbit-dialog"));
  }
  await hand.run(async file => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse();
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath(file), { state: { mode: "source", source: false } });
    const view = leaf.view.editor.cm;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
  }, path);
  await hand.type("/chart");
  await hand.until("the chart is suggested", () => [...document.querySelectorAll(".suggestion-item")].some(one => /^(Chart|统计图)$/.test(one.textContent?.trim() ?? "")));
  await hand.picture(width + "-slash");
  await hand.key("Enter", "Enter", 13);
  await hand.until("the selected fence is inserted", () => (window as any).app.workspace.activeLeaf.view.editor.getValue().includes("chart:"));
  await hand.run(async () => {
    const { app } = window as any, leaf = app.workspace.activeLeaf;
    await leaf.view.save();
    await leaf.setViewState({ type: "markdown", state: { file: leaf.view.file.path, mode: "preview" } });
  });
  const more = ".markdown-preview-view .orbit-block .orbit-unfolding-action";
  await hand.until("the block has a menu", selector => Boolean(document.querySelector(selector)), more);
  await hand.clickOn(more);
  await hand.clickOn('[data-line="genui.edit"]');
  await hand.until("the chart styles appear", () => Boolean(document.querySelector(".orbit-segmented [role=radio]")));
  await hand.picture(width + "-edit");
  await hand.clickOn(".orbit-segmented [role=radio]:nth-of-type(2)");
  await hand.until("the block editor offers Save", () => Boolean(document.querySelector('.orbit-dialog .orbit-button[data-tone="main"]')));
  await hand.press("save the block", "Save");
  await hand.until("the block editor closes after Save", () => !document.querySelector(".orbit-dialog"));
  await hand.until("the chart changes to bars", () => Boolean(document.querySelector(".orbit-bar-chart")));
  await hand.picture(width + "-bars");
  await hand.clickOn(more);
  await hand.clickOn('[data-line="component.to-text"]');
  await hand.until("the frozen chart is a second table", () => {
    const el = document.querySelector(".workspace-leaf.mod-active .markdown-preview-view");
    const tables = el?.querySelectorAll("table");
    return tables?.length === 2 && Boolean(tables[1]?.textContent?.includes("17")) && !el?.querySelector(".orbit-bar-chart");
  });
  await hand.picture(width + "-text");
  await hand.run(() => {
    const card = [...document.querySelectorAll(".orbit-toast-card")].find(node => /Turned into text|已转成文字/.test(node.textContent ?? ""));
    const button = card?.querySelector<HTMLButtonElement>(".orbit-button");
    if (!button) throw new Error("Missing Undo for the conversion");
    button.click();
  });
  await hand.until("Undo restores the live block", () => Boolean(document.querySelector(".orbit-bar-chart")));
}

await walk(session, hand, "genui-hand", ready, [
  ["desktop slash, bars, plain table", () => exercise(1180, "Birds.md")],
  ["phone slash, bars, plain table", () => exercise(390, "Beach.md")],
]);
