import { checkPageEnd, closeModals, DIALOG, openSettingsPage, pageRows, snapClip, untilLong, type Rect, type Stage } from "../kit.ts";
import { targetOf } from "../plates.ts";
import { paths, gatherSolo } from "../story.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const BOARD_VIEW = '.workspace-leaf-content[data-type="orbit-board.main"] .view-content';
const LOGS_VIEW = '.workspace-leaf-content[data-type="orbit-logs.page"] .view-content';
const SETTINGS_ROOT = ".modal.mod-settings";

async function capture(stage: Stage, pane: string, rect: Rect, rootSelector: string): Promise<void> {
  const shot = await snapClip(stage, "vault-care-" + pane, rect, { rootSelector });
  if (shot.cutY || shot.notices) throw new Error(pane + " cut or obscured: " + JSON.stringify(shot));
}

async function trashAndTransfer(stage: Stage, count: number): Promise<void> {
  const { width, height } = targetOf("vault-care", "trash");
  await stage.quiet();
  await stage.fit(BOARD_VIEW, width, height);
  const { rows, inset } = await pageRows(stage, BOARD_VIEW);
  if (rows.length !== count) throw new Error("expected " + count + " trash rows, saw " + rows.length);
  const last = rows.at(-1)!;
  const minimum = Math.ceil(last.bottom + inset);

  await stage.size(820, 1200);
  await stage.call("transfer.open", {});
  await stage.hand.until("transfer plugins fold", () => !!document.querySelector('.orbit-dialog [data-fold="plugins"]'));
  await stage.hand.run((width: number, minimum: number) => {
    const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
    Object.assign(dialog.style, { width: width + "px", minWidth: width + "px", maxWidth: width + "px", height: "auto", minHeight: minimum + "px", maxHeight: "none" });
    const fold = dialog.querySelector<HTMLElement>('[data-fold="plugins"]')!;
    if (fold.getAttribute("aria-expanded") !== "true") fold.click();
  }, width, minimum);
  await stage.hand.until("legacy plugin details", () => {
    const fold = document.querySelector<HTMLElement>('.orbit-dialog [data-fold="plugins"][aria-expanded="true"]');
    return !!document.getElementById(fold?.getAttribute("aria-controls") ?? "")?.querySelector("dd");
  });
  await stage.still();
  const dialog = await stage.hand.run(() => {
    const { top, left, width, height } = document.querySelector<HTMLElement>(".orbit-dialog")!.getBoundingClientRect();
    return { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.floor(height) };
  });
  const hidden = await stage.hidden(DIALOG);
  if (dialog.width !== width || dialog.height < minimum || hidden) throw new Error("transfer dialog does not fit " + JSON.stringify({ dialog, minimum, hidden }));
  await capture(stage, "transfer", dialog, DIALOG);
  await closeModals(stage);

  const trash = await stage.fit(BOARD_VIEW, width, dialog.height);
  await checkPageEnd(stage, BOARD_VIEW, last.id);
  await capture(stage, "trash", trash, BOARD_VIEW);
}

async function maintenanceAndLogs(stage: Stage): Promise<void> {
  const { width, height } = targetOf("vault-care", "diagnostics");
  await stage.bare();
  await stage.size(820, 1200);
  await stage.command("orbit:logs.open");
  await untilLong(stage, "log entries", () => stage.hand.run((sel: string) =>
    document.querySelectorAll(sel + ' [role="row"][data-id]').length >= 10, LOGS_VIEW), 25_000);
  await stage.quiet();
  await stage.fit(LOGS_VIEW, width, height);
  const logs = await pageRows(stage, LOGS_VIEW);

  await stage.size(820, 1200);
  await openSettingsPage(stage, ["maintenance"]);
  await stage.hand.until("maintenance actions", () => !!document.querySelector(".modal.mod-settings .orbit-settings-advanced"));
  const settings = await stage.hand.run((width: number) => {
    const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
    const content = modal.querySelector<HTMLElement>(".vertical-tab-content")!;
    for (const el of modal.querySelectorAll<HTMLElement>(".vertical-tab-header, .modal-close-button")) el.style.display = "none";
    Object.assign(modal.style, { width: width + "px", maxWidth: "none", height: "auto", maxHeight: "none", padding: "0", border: "0", borderRadius: "0", boxShadow: "none" });
    Object.assign(content.style, { width: width + "px", height: "auto", maxHeight: "none", overflow: "hidden", padding: "20px 22px" });
    content.scrollTop = 0;
    const group = content.querySelector<HTMLElement>(".setting-page-content .orbit-settings:not(.orbit-settings-plain, .orbit-settings-advanced)");
    if (!group?.querySelector("button")) throw new Error("missing maintenance actions");
    return { bottom: group.getBoundingClientRect().bottom - content.getBoundingClientRect().top, padding: parseFloat(getComputedStyle(content).paddingTop) };
  }, width);

  const last = logs.rows.filter(row => row.bottom + logs.inset <= settings.bottom + 0.5).at(-1);
  if (!last) throw new Error("no complete log entry beside maintenance");
  const spare = Math.round(settings.bottom) - Math.round(last.bottom + logs.inset);
  const trim = spare <= settings.padding / 2 ? spare : 0;
  const common = Math.round(settings.bottom) - trim;
  await stage.hand.run((pad: number) => {
    document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")!.style.paddingTop = pad + "px";
  }, settings.padding - trim);
  await stage.still();
  const content = await stage.rect(SETTINGS_ROOT + " .vertical-tab-content");
  await stage.hand.run((edge: number) => {
    const page = document.querySelector<HTMLElement>(".modal.mod-settings .setting-page-content")!;
    const group = page.querySelector<HTMLElement>(".orbit-settings:not(.orbit-settings-plain, .orbit-settings-advanced)")!;
    const next = page.querySelector<HTMLElement>(".orbit-settings-advanced")!;
    if (group.getBoundingClientRect().bottom > edge + 1 || next.getBoundingClientRect().top < edge - 1) throw new Error("maintenance does not end between groups");
  }, content.y + common);
  await capture(stage, "maintenance", { ...content, height: common }, SETTINGS_ROOT);
  await closeModals(stage);

  const rect = await stage.fit(LOGS_VIEW, width, common);
  const fitted = await pageRows(stage, LOGS_VIEW);
  const shown = fitted.rows.filter(row => row.bottom <= fitted.end + 0.5).at(-1);
  if (!shown) throw new Error("no whole log rows in the final window");
  await stage.hand.run((selector: string, height: number) => {
    document.querySelector<HTMLElement>(selector + " .orbit-page-body")!.style.maxHeight = height + "px";
  }, LOGS_VIEW, shown.bottom - fitted.top);
  await checkPageEnd(stage, LOGS_VIEW, shown.id);
  await capture(stage, "diagnostics", rect, LOGS_VIEW);
}

export default async function vaultCare(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);
  await gatherSolo(stage);

  const rev = async (k: string): Promise<string> => (await stage.call("task.get", { task: k })).revision;
  const mkTask = async (title: string, due: string): Promise<string> => (await stage.call("task.create", { title, due })).tasks[0]!;

  await stage.at("2026-10-14T09:10:00");
  await stage.call("project.create", {
    name: tell("秋季报告", "Autumn report"),
    about: tell("11 月 27 日前交给保护区。", "Due at the reserve office on 27 November."),
    folders: [at.home],
  });
  await stage.at("2026-10-20T10:00:00");
  const water = await mkTask(tell("核对水温和盐度记录", "Check temperature and salinity records"), "2026-11-20");
  const chart = await mkTask(tell("画 8 月到 11 月的密度图", "Draw the density from August to November"), "2026-11-20");
  await stage.at("2026-10-21T11:00:00");
  const finishA = await mkTask(tell("录入 10 月的样方", "Enter the October counts"), "2026-11-15");
  const battery = await mkTask(tell("换 C3 水位计的电池", "Replace the battery in the C3 tide gauge"), "2026-11-19");
  const finishB = await mkTask(tell("校准盐度探头", "Calibrate the salinity probe"), "2026-11-16");
  await stage.at("2026-10-22T09:30:00");
  await stage.call("task.update", { tasks: [water], status: "in-progress" });

  const dels = [
    { title: tell("誊抄 9 月盐度原始表", "Transcribe September salinity sheet"), status: "open", at: "2026-10-29T15:30:00" },
    { title: tell("外借备用盐度探头", "Lend spare salinity probe"), status: "in-progress", at: "2026-11-03T11:30:00" },
    { title: tell("重印 B2-07 样方编号牌", "Reprint B2-07 quadrat tag"), status: "done", at: "2026-11-06T15:20:00" },
    { title: tell("试采草稿核对", "Check the pilot survey draft"), status: "open", at: "2026-11-11T10:05:00" },
    { title: tell("预订大潮的渔船", "Book the boat for the spring tide"), status: "in-progress", at: "2026-11-17T16:45:00" },
    { title: tell("回收旧潮位计电池", "Return the old tide gauge battery"), status: "open", at: "2026-11-18T08:10:00" },
  ];
  for (const d of dels) {
    await stage.at(d.at);
    const k = await mkTask(d.title, "2026-11-20");
    if (d.status === "in-progress") await stage.call("task.update", { tasks: [k], status: "in-progress" });
    if (d.status === "done") await stage.call("task.finish", { tasks: [k] }, await rev(k));
    await stage.call("task.delete", { tasks: [k] }, await rev(k));
  }

  const logSteps: Array<[string, () => Promise<unknown>]> = [
    ["2026-11-18T08:15:00", () => stage.call("cite.create-reference", { kind: "article", label: "paine1981", title: "Intertidal Landscapes: Disturbance and the Dynamics of Pattern", authors: [{ family: "Paine", given: "R. T." }, { family: "Levin", given: "Simon A." }], issued: "1981", container: "Ecological Monographs", volume: "51", issue: "2", pages: "145-178", doi: "10.2307/2937261" })],
    ["2026-11-18T08:23:00", () => stage.agent("task.create", { title: tell("整理 17 张大风光斑照片", "Sort the 17 gale bare-patch photographs"), due: "2026-11-19" }, "")],
    ["2026-11-18T08:31:00", () => stage.call("project.create", { name: tell("冬季补测准备", "Winter resurvey preparation"), about: tell("十二月大潮前完成。", "Finish before the December spring tide.") })],
    ["2026-11-18T08:39:00", () => stage.call("task.update", { tasks: [chart], set: { due: "2026-11-23", priority: "high" } })],
    ["2026-11-18T08:47:00", () => stage.agent("task.create", { title: tell("核对十一月潮汐观测表", "Check the November tide gauge table"), due: "2026-11-22" }, "")],
    ["2026-11-18T08:55:00", async () => stage.agent("task.update", { tasks: [battery], status: "in-progress" }, await rev(battery))],
    ["2026-11-18T09:04:00", () => stage.call("decision.create", { question: tell("低潮线七个空斑样方要不要提前复测？", "Recount the seven bare-patch quadrats early?"), options: [{ words: tell("下一个大潮复测", "Recount on the next spring tide") }, { words: tell("等十二月船期", "Wait for the December boat") }] })],
    ["2026-11-18T09:12:00", async () => stage.call("task.finish", { tasks: [finishA] }, await rev(finishA))],
    ["2026-11-18T09:21:00", () => stage.agent("cite.create-reference", { kind: "report", label: "coast2025", title: tell("近岸潮间带固定断面监测技术规范", "Technical guidelines for fixed-transect intertidal surveys"), authors: [{ whole: tell("近岸生态监测中心", "Coastal Ecology Centre") }], issued: "2025" }, "")],
    ["2026-11-18T09:29:00", () => stage.call("task.update", { tasks: [water], set: { estimate: 2 } })],
    ["2026-11-18T09:38:00", async () => stage.call("task.finish", { tasks: [finishB] }, await rev(finishB))],
    ["2026-11-18T09:47:00", () => stage.agent("task.create", { title: tell("给保护区发复测日程", "Send the recount schedule to the reserve office"), due: "2026-11-24" }, "")],
    ["2026-11-18T09:56:00", () => stage.call("cite.create-reference", { kind: "article", label: "guichard2003", title: "Mussel Disturbance Dynamics: Signatures of Oceanographic Forcing from Local Interactions", authors: [{ family: "Guichard", given: "Frédéric" }, { family: "Halpin", given: "Patti M." }], issued: "2003", container: "The American Naturalist", volume: "161", issue: "6", pages: "889-904" })],
    ["2026-11-18T10:06:00", () => stage.call("decision.create", { question: tell("冬季大潮要不要加测一个断面？", "Add a fourth transect on winter spring tides?"), options: [{ words: tell("加测 A3 泥滩", "Add A3 mudflat") }, { words: tell("保持三个断面", "Keep three transects") }] })],
    ["2026-11-18T10:15:00", async () => stage.agent("task.update", { tasks: [chart], status: "in-progress" }, await rev(chart))],
  ];
  for (const [t, fn] of logSteps) {
    await stage.at(t);
    await fn();
  }
  await stage.at("2026-11-18T10:24:00");

  await closeModals(stage);
  await stage.call("board.open", { view: { layout: "list" } });
  await stage.bare();
  await untilLong(stage, "board open", () => stage.hand.run(() => !!document.querySelector('.workspace-leaf-content[data-type="orbit-board.main"]')), 20_000);
  await stage.hand.run(() => {
    const root = document.querySelector('.workspace-leaf-content[data-type="orbit-board.main"]')!;
    (root.querySelector('.orbit-page button[aria-haspopup="menu"][data-words="icon"]') as HTMLElement).click();
  });
  await stage.hand.until("board menu items", () => document.querySelectorAll('[role="menuitem"]').length > 0);
  await stage.hand.run(() => {
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(e => e.getClientRects().length);
    const item = items.find(e => e.getAttribute("data-line") === "board.trash") ?? items.find(e => e.outerHTML.includes("board.trash"));
    if (!item) throw new Error("no board.trash menu item");
    item.click();
  });
  await untilLong(stage, "six rows in trash", () => stage.hand.run((sel: string) => document.querySelectorAll(sel + ' [role="row"][data-id]').length === 6, BOARD_VIEW), 20_000);
  await stage.still();

  const pluginsDir = join(stage.session.vault, ".obsidian", "plugins");
  const legacy: Array<[string, string, string]> = [
    ["orbit-personal", "Orbit Personal", "0.1.19"],
    ["orbit-board", "Orbit Board", "0.2.7"],
    ["orbit-pdf", "Orbit PDF", "0.4.3"],
    ["orbit-diagrams", "Orbit Diagrams", "0.1.14"],
  ];
  for (const [id, name, version] of legacy) {
    const dir = join(pluginsDir, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ id, name, version, minAppVersion: "1.5.0" }));
    await writeFile(join(dir, "main.js"), "module.exports = class LegacyStub {};\n");
  }
  await writeFile(join(stage.session.vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"]));
  await stage.hand.run(async () => { await (window as any).app.plugins.loadManifests(); });
  try {
    await trashAndTransfer(stage, dels.length);
    await maintenanceAndLogs(stage);
  } finally {
    await writeFile(join(stage.session.vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"]));
    for (const [id] of legacy) await rm(join(pluginsDir, id), { recursive: true, force: true });
    await stage.hand.run(async () => { await (window as any).app.plugins.loadManifests(); }).catch(() => {});
    await closeModals(stage).catch(() => {});
  }
}
