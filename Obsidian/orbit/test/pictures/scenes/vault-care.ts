import { checkPageEnd, closeModals, DIALOG, openSettingsPage, pageRows, snapBox, snapClip, stationRepository, untilLong, type Rect, type Stage } from "../kit.ts";
import { targetOf } from "../plates.ts";
import { paths, gatherSolo } from "../story.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const BOARD_VIEW = '.workspace-leaf-content[data-type="orbit-board.main"] .view-content';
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
  await stage.hand.until("running sync shown in switch dialog", () => /新版同步正在运行|Orbit sync is running/.test(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? ""));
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

async function maintenanceAndArchive(stage: Stage, path: string): Promise<void> {
  const { width } = targetOf("vault-care", "archive");
  await stage.bare();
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
    return group.getBoundingClientRect().bottom - content.getBoundingClientRect().top;
  }, width);

  const common = Math.ceil(settings);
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

  const impact = await stage.call("lifecycle.impact", { action: "archive", path });
  if (!impact.records.length) throw new Error("no tasks linked to the report in the archive preview");
  await stage.call("lifecycle.open", { action: "archive", path });
  await stage.hand.until("archive includes the linked tasks", () => !!document.querySelector('.orbit-dialog [data-fold="along"]'));
  await stage.hand.run(() => {
    const fold = document.querySelector<HTMLElement>('.orbit-dialog [data-fold="along"]')!;
    if (fold.getAttribute("aria-expanded") !== "true") fold.click();
  });
  await stage.hand.until("task choices visible", () => document.querySelectorAll('.orbit-dialog [role="checkbox"], .orbit-dialog input[type="checkbox"], .orbit-dialog .orbit-checkbox').length >= 3);
  const archive = await snapBox(stage, "vault-care", "archive", DIALOG, common);
  if (archive.height !== common || archive.cutY || archive.notices) throw new Error("archive preview does not fit " + JSON.stringify({ common, archive }));
  await closeModals(stage);
}

async function confirmSync(stage: Stage, note: string): Promise<void> {
  const { vault, root } = stage.session;
  const { git } = await stationRepository(stage, root);
  await git(vault, ["add", "--", note]);
  await git(vault, ["commit", "-qm", stage.say("秋季报告", "Autumn report")], "2026-11-18T09:12:00+0800");
  await git(vault, ["push", "-qu", "origin", "main"]);
  await stage.call("config.update", { for: "device", set: { "sync.git": true } });
  await stage.call("sync.now", {});
  await untilLong(stage, "Orbit confirms sync", async () => (await stage.call("transfer.inspect")).carrierRunning);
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
  const { file } = await stage.call("document.ensure-key", { path: at.report });
  const tasks = [
    tell("重数 B2 的 7 个样方", "Recount B2 quadrats"),
    tell("核对水温和盐度", "Check water data"),
    tell("画密度图", "Plot density"),
    tell("写方法", "Write methods"),
    tell("交秋季报告", "Submit the report"),
  ];
  for (const title of tasks) await stage.call("task.create", { title, files: [file], due: "2026-11-27" });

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

  await stage.at("2026-11-18T10:24:00");
  await confirmSync(stage, at.report);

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
    await stage.call("config.update", { for: "device", set: { "sync.git": false } });
    await maintenanceAndArchive(stage, at.report);
  } finally {
    await writeFile(join(stage.session.vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"]));
    for (const [id] of legacy) await rm(join(pluginsDir, id), { recursive: true, force: true });
    await stage.hand.run(async () => { await (window as any).app.plugins.loadManifests(); }).catch(() => {});
    await closeModals(stage).catch(() => {});
  }
}
