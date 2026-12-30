import { closeModals, openSettingsPage, snapClip, untilLong, type Rect, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const BOARD_VIEW = '.workspace-leaf-content[data-type="orbit-board.main"] .view-content';
const LOGS_VIEW = '.workspace-leaf-content[data-type="orbit-logs.page"] .view-content';
const SETTINGS_ROOT = ".modal.mod-settings";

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

  const logCheck = await stage.call("logs.list", { limit: 60 });
  console.log("VC LOGS " + logCheck.day + " n=" + logCheck.entries.length + " " + logCheck.entries.map((e: { title?: { zh?: string; en?: string } }) => e.title?.zh ?? e.title?.en ?? "").slice(0, 20).join("/"));

  // 1. Trash: six deleted items with their days, whole rows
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

  let trashH = 560;
  for (let turn = 0; turn < 8; turn++) {
    await stage.size(1400, Math.max(1000, trashH + 300));
    await stage.fit(BOARD_VIEW, 570, trashH);
    await stage.still();
    const m = await stage.hand.run((sel: string) => {
      const v = document.querySelector<HTMLElement>(sel)!;
      const vr = v.getBoundingClientRect();
      const rows = [...v.querySelectorAll<HTMLElement>('[role="row"][data-id]')].map(r => r.getBoundingClientRect());
      const btns = [...v.querySelectorAll<HTMLElement>("button")].filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect());
      const maxBtnTop = Math.max(...btns.map(b => b.top));
      const footBtns = btns.filter(b => Math.abs(b.top - maxBtnTop) < 8);
      const footTopRel = Math.min(...footBtns.map(b => b.top)) - vr.top;
      const footBottomRel = Math.max(...footBtns.map(b => b.bottom)) - vr.top;
      const lastBottomRel = rows.length ? Math.max(...rows.map(r => r.bottom)) - vr.top : 0;
      return { lastBottomRel, footTopRel, footBottomRel, rowCount: rows.length, w: vr.width };
    }, BOARD_VIEW);
    if (m.rowCount !== 6) throw new Error("expected six trash rows, saw " + m.rowCount);
    const overlap = m.lastBottomRel - (m.footTopRel - 8);
    if (overlap > 0) trashH += Math.ceil(overlap);
    else if (overlap < -20) trashH -= Math.min(50, Math.floor(-overlap - 10));
    else break;
  }
  await stage.fit(BOARD_VIEW, 570, trashH);
  await stage.still();
  const trashNaturalH = await stage.hand.run((sel: string) => Math.round(document.querySelector<HTMLElement>(sel)!.getBoundingClientRect().height), BOARD_VIEW);

  // 2. Transfer beside trash at exact same height H1
  const openTransfer = async (): Promise<number> => {
    await closeModals(stage);
    await stage.bare();
    await stage.size(820, Math.max(1200, trashNaturalH + 320));
    await stage.call("transfer.open", {});
    await stage.hand.until("transfer plugins fold button", () => !!document.querySelector('.orbit-dialog [data-fold="plugins"]'));
    await stage.hand.run(() => {
      const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1)!;
      dlg.style.width = "570px";
      dlg.style.minWidth = "570px";
      dlg.style.maxWidth = "570px";
    });
    await stage.still();
    await stage.hand.run(() => {
      const b = document.querySelector<HTMLElement>('.orbit-dialog [data-fold="plugins"]')!;
      if (b.getAttribute("aria-expanded") !== "true") b.click();
    });
    await untilLong(stage, "transfer plugins fold expanded", () => stage.hand.run(() => {
      const b = document.querySelector<HTMLElement>('.orbit-dialog [data-fold="plugins"]');
      if (!b || b.getAttribute("aria-expanded") !== "true") return false;
      const body = document.getElementById(b.getAttribute("aria-controls") ?? "");
      return !!body && body.getBoundingClientRect().height > 60;
    }), 15_000);
    await stage.still();
    return stage.hand.run(() => {
      const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1)!;
      dlg.dataset["picVcTransfer"] = "1";
      dlg.style.height = "auto";
      dlg.style.minHeight = "0px";
      dlg.style.maxHeight = "none";
      return 0;
    }).then(() => stage.still()).then(() => stage.hand.run(() => {
      const dlg = document.querySelector<HTMLElement>('.orbit-dialog[data-pic-vc-transfer="1"]')!;
      return Math.round(dlg.getBoundingClientRect().height);
    }));
  };
  const sizeTransfer = async (targetH: number) => {
    await stage.hand.run(({ h, mark }: { h: number; mark: boolean }) => {
      const dlg = mark
        ? document.querySelector<HTMLElement>('.orbit-dialog[data-pic-vc-transfer="1"]')!
        : [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(e => e.getClientRects().length).at(-1)!;
      if (mark) dlg.dataset["picVcTransfer"] = "1";
      dlg.style.width = "570px";
      dlg.style.minWidth = "570px";
      dlg.style.maxWidth = "570px";
      dlg.style.height = h + "px";
      dlg.style.minHeight = h + "px";
      dlg.style.maxHeight = h + "px";
      const body = dlg.querySelector<HTMLElement>(".orbit-dialog-body");
      if (body) { body.style.maxHeight = "none"; body.style.overflow = "visible"; }
    }, { h: targetH, mark: true });
    await stage.still();
  };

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
    const tNatural = await openTransfer();
    const H1 = Math.max(trashNaturalH, tNatural);
    await sizeTransfer(H1);
    await closeModals(stage);

    // Restore trash window to exact 570 x H1 and capture
    await stage.bare();
    await stage.fit(BOARD_VIEW, 570, H1);
    await stage.still();
    const trashRect: Rect = await stage.hand.run((sel: string) => {
      const v = document.querySelector<HTMLElement>(sel)!;
      const r = v.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), width: 570, height: Math.round(r.height) };
    }, BOARD_VIEW);
    const trashInfo = await snapClip(stage, "vault-care-trash", trashRect, { rootSelector: BOARD_VIEW });
    console.log("VC TRASH " + JSON.stringify({ h: H1, naturalT: tNatural, trashNaturalH, cutY: trashInfo.cutY, ovX: trashInfo.overflowX }));
    if (trashInfo.cutY > 0 || trashRect.height !== H1) throw new Error("trash cuts or height mismatch");

    // Re-open transfer at H1 for its clean window shot
    await openTransfer();
    await sizeTransfer(H1);
    const tR1 = await stage.hand.run(() => {
      const dlg = document.querySelector<HTMLElement>('.orbit-dialog[data-pic-vc-transfer="1"]')!;
      const r = dlg.getBoundingClientRect();
      return { clip: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } };
    });
    const tInfo = await snapClip(stage, "vault-care-transfer", tR1.clip, { rootSelector: '.orbit-dialog[data-pic-vc-transfer="1"]' });
    console.log("VC TRANSFER " + JSON.stringify({ H1, clipH: tR1.clip.height, cutY: tInfo.cutY, ovX: tInfo.overflowX }));
    await closeModals(stage);
    if (tInfo.cutY > 0 || tR1.clip.height !== H1) throw new Error("transfer cut or height mismatch");

    // Compute maintenance whole-row candidates
    await openSettingsPage(stage, ["maintenance"]);
    await untilLong(stage, "maintenance settings ready", () => stage.hand.run(() => {
      const c = document.querySelector('.modal.mod-settings .vertical-tab-content');
      return !!c && c.querySelectorAll('.setting-page-content .setting-item').length >= 4;
    }), 20_000);
    const mCands = await stage.hand.run(() => {
      const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
      const content = modal.querySelector<HTMLElement>(".vertical-tab-content")!;
      let el: HTMLElement | null = content;
      while (el && el !== document.body) { el.scrollTop = 0; el = el.parentElement; }
      const nav = modal.querySelector<HTMLElement>(".vertical-tab-header");
      const close = modal.querySelector<HTMLElement>(".modal-close-button");
      if (nav) nav.style.display = "none";
      if (close) close.style.display = "none";
      modal.style.width = "570px";
      modal.style.maxWidth = "none";
      modal.style.maxHeight = "none";
      modal.style.height = "auto";
      modal.style.padding = "0";
      modal.style.border = "0";
      modal.style.borderRadius = "0";
      modal.style.boxShadow = "none";
      content.style.width = "570px";
      content.style.maxHeight = "none";
      content.style.height = "auto";
      content.style.overflow = "hidden";
      content.style.paddingLeft = "22px";
      content.style.paddingRight = "22px";
      content.style.paddingTop = "20px";
      content.style.paddingBottom = "20px";
      const cr = content.getBoundingClientRect();
      const body = content.querySelector<HTMLElement>(".setting-page-content")!;
      const allRows = [...body.querySelectorAll<HTMLElement>(".setting-item, .orbit-disclosure")]
        .filter(r => r.getClientRects().length && !(r.parentElement?.closest(".setting-item")) && !(r.parentElement?.closest(".orbit-disclosure")));
      const actionRows = allRows.filter(r => r.querySelector("button"));
      const targetRow = actionRows[3];
      if (!targetRow) return [];
      const nextRow = allRows[allRows.indexOf(targetRow) + 1] ?? null;
      const out: Array<{ k: number; p: number; baseRel: number; lo: number; hi: number }> = [];
      for (const pad of [14, 16, 18, 20, 22, 24]) {
        const k = 4;
        const rowBottomRel = targetRow.getBoundingClientRect().bottom - cr.top + (pad - 20);
        const nextBoxTopRel = nextRow ? nextRow.getBoundingClientRect().top - cr.top + (pad - 20) : Infinity;
        let nextTextRel = Infinity;
        if (nextRow) {
          const walker = document.createTreeWalker(nextRow, NodeFilter.SHOW_TEXT);
          let tn: Node | null;
          while ((tn = walker.nextNode())) {
            if (!tn.textContent?.trim()) continue;
            const rg = document.createRange(); rg.selectNodeContents(tn);
            for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) nextTextRel = Math.min(nextTextRel, r.top - cr.top + (pad - 20));
          }
        }
        const maxB = Math.floor(Math.min(18, nextBoxTopRel - rowBottomRel - 3, nextTextRel - rowBottomRel - 4));
        if (maxB < 5) continue;
        out.push({ k, p: pad, baseRel: rowBottomRel, lo: rowBottomRel + 5, hi: rowBottomRel + maxB });
      }
      return out;
    });
    await closeModals(stage);

    // Open logs and compute whole-row candidates
    await stage.bare();
    await stage.command("orbit:logs.open");
    await untilLong(stage, "logs rows rendered", () => stage.hand.run((sel: string) => document.querySelectorAll(sel + ' [role="row"][data-id]').length >= 10, LOGS_VIEW), 25_000);
    await stage.fit(LOGS_VIEW, 570, 560);
    await stage.still();
    const lCands = await stage.hand.run((sel: string) => {
      const view = document.querySelector<HTMLElement>(sel)!;
      const vr = view.getBoundingClientRect();
      const rowEls = [...view.querySelectorAll<HTMLElement>('[role="row"][data-id]')].filter(r => r.getClientRects().length);
      const rows = rowEls.map(r => r.getBoundingClientRect());
      const out: Array<{ n: number; baseRel: number; lo: number; hi: number }> = [];
      for (let n = 6; n < rowEls.length; n++) {
        const rowBottomRel = rows[n - 1]!.bottom - vr.top;
        let nextTextRel = Infinity;
        const walker = document.createTreeWalker(rowEls[n]!, NodeFilter.SHOW_TEXT);
        let tn: Node | null;
        while ((tn = walker.nextNode())) {
          if (!tn.textContent?.trim()) continue;
          const rg = document.createRange(); rg.selectNodeContents(tn);
          for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) { nextTextRel = Math.min(nextTextRel, r.top - vr.top); break; }
          if (Number.isFinite(nextTextRel)) break;
        }
        const maxPad = Math.min(20, nextTextRel - rowBottomRel - 1);
        if (maxPad < 6) continue;
        out.push({ n, baseRel: rowBottomRel, lo: rowBottomRel + 5, hi: rowBottomRel + maxPad });
      }
      return out;
    }, LOGS_VIEW);

    const pair = ((): { m: (typeof mCands)[number]; l: (typeof lCands)[number]; h: number } | null => {
      let best: { m: (typeof mCands)[number]; l: (typeof lCands)[number]; h: number; score: number } | null = null;
      for (const m of mCands) for (const l of lCands) {
        const lo = Math.max(Math.ceil(m.lo), Math.ceil(l.lo)), hi = Math.min(Math.floor(m.hi), Math.floor(l.hi), 640);
        if (lo > hi) continue;
        const h = Math.round(Math.min(hi, Math.max(lo, m.baseRel + 10)));
        const score = Math.abs(h - (m.baseRel + 10)) + 0.2 * Math.abs(h - l.baseRel);
        if (!best || score < best.score) best = { m, l, h, score };
      }
      return best ? { m: best.m, l: best.l, h: best.h } : null;
    })();
    if (!pair) throw new Error("no common whole-row height for maintenance and logs: m=" + JSON.stringify(mCands.map(m => [m.lo, m.hi])) + " l=" + JSON.stringify(lCands.map(l => [l.lo, l.hi])));
    const H2 = pair.h;
    console.log("VC PAIR H2 " + JSON.stringify({ H2, m: pair.m, l: pair.l }));

    // Capture maintenance at H2
    await openSettingsPage(stage, ["maintenance"]);
    await untilLong(stage, "maintenance settings ready 2", () => stage.hand.run(() => {
      const c = document.querySelector('.modal.mod-settings .vertical-tab-content');
      return !!c && c.querySelectorAll('.setting-page-content .setting-item').length >= 4;
    }), 20_000);
    const maintClip = await stage.hand.run(({ h, k, pad }: { h: number; k: number; pad: number }) => {
      const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
      const content = modal.querySelector<HTMLElement>(".vertical-tab-content")!;
      let el: HTMLElement | null = content;
      while (el && el !== document.body) { el.scrollTop = 0; el = el.parentElement; }
      const nav = modal.querySelector<HTMLElement>(".vertical-tab-header");
      const close = modal.querySelector<HTMLElement>(".modal-close-button");
      if (nav) nav.style.display = "none";
      if (close) close.style.display = "none";
      modal.style.width = "570px";
      modal.style.maxWidth = "none";
      modal.style.maxHeight = "none";
      modal.style.height = "auto";
      modal.style.padding = "0";
      modal.style.border = "0";
      modal.style.borderRadius = "0";
      modal.style.boxShadow = "none";
      content.style.width = "570px";
      content.style.maxHeight = "none";
      content.style.height = h + "px";
      content.style.overflow = "hidden";
      content.style.paddingLeft = "22px";
      content.style.paddingRight = "22px";
      content.style.paddingTop = pad + "px";
      content.style.paddingBottom = "4px";
      const body = content.querySelector<HTMLElement>(".setting-page-content")!;
      const allRows = [...body.querySelectorAll<HTMLElement>(".setting-item, .orbit-disclosure")].filter(el => el.getClientRects().length && !(el.parentElement?.closest(".setting-item")) && !(el.parentElement?.closest(".orbit-disclosure")));
      const actionRows = allRows.filter(el => el.querySelector("button"));
      const fourth = actionRows[k - 1];
      const next = fourth ? allRows[allRows.indexOf(fourth) + 1] : undefined;
      const cr2 = content.getBoundingClientRect();
      if (!fourth || fourth.getBoundingClientRect().bottom - cr2.top > h - 3) throw new Error("maintenance would cut the fourth row");
      if (next && next.getBoundingClientRect().top - cr2.top < h - 1) throw new Error("maintenance shows a sliver of the fifth row");
      const r = content.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), width: 570, height: h };
    }, { h: H2, k: pair.m.k, pad: pair.m.p });
    await stage.still();
    const maintInfo = await snapClip(stage, "vault-care-maintenance", maintClip, { rootSelector: SETTINGS_ROOT });
    console.log("VC MAINT " + JSON.stringify({ h: H2, k: pair.m.k, cutY: maintInfo.cutY, ovX: maintInfo.overflowX }));
    await closeModals(stage);
    if (maintInfo.cutY > 0) throw new Error("maintenance cuts text: " + maintInfo.cutY);

    // Capture logs at H2
    await stage.bare();
    await stage.fit(LOGS_VIEW, 570, H2);
    await stage.still();
    const logsRect = await stage.rect(LOGS_VIEW);
    const logsInfo = await snapClip(stage, "vault-care-diagnostics", { x: Math.round(logsRect.x), y: Math.round(logsRect.y), width: 570, height: H2 }, { rootSelector: LOGS_VIEW });
    console.log("VC LOGS SHOT " + JSON.stringify({ H2, cutY: logsInfo.cutY, ovX: logsInfo.overflowX }));
    if (logsInfo.cutY > 0) throw new Error("logs cut text: " + logsInfo.cutY);

  } finally {
    await writeFile(join(stage.session.vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"]));
    for (const [id] of legacy) await rm(join(pluginsDir, id), { recursive: true, force: true });
    await stage.hand.run(async () => { await (window as any).app.plugins.loadManifests(); }).catch(() => {});
    await closeModals(stage).catch(() => {});
  }
}
