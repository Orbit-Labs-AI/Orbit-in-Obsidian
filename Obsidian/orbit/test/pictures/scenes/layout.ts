import { snapBox, closeModals, fitRect, settingsWindow, shoot, snapClip, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

const SPLIT_VIEW = ".workspace-split.mod-left-split .orbit-split";

async function setupSplit(stage: Stage, agentDir: string): Promise<void> {
  await closeModals(stage);
  await stage.bare();
  await stage.size(900, 860);
  await stage.hand.run(() => {
    const ws = (window as any).app.workspace;
    ws.leftSplit.expand();
    ws.leftSplit.setSize(360);
    ws.rightSplit.collapse();
    (window as any).app.statusBar.containerEl.style.display = "none";
  });
  await stage.hand.run(async () => {
    const ws = (window as any).app.workspace;
    for (const l of [...ws.getLeavesOfType("orbit-search.main")]) l.detach();
    let leaf = ws.getLeavesOfType("file-explorer")[0];
    if (!leaf) { leaf = ws.getLeftLeaf(true); await leaf.setViewState({ type: "file-explorer", active: true }); }
    ws.setActiveLeaf(leaf, { focus: true });
    ws.revealLeaf(leaf);
  });
  await stage.hand.until("orbit split mounted", () => !!document.querySelector('.workspace-split.mod-left-split .orbit-split'));
  const unfold = async () => {
    for (let turn = 0; turn < 4; turn += 1) {
      await stage.hand.run(() => {
        for (const t of document.querySelectorAll<HTMLElement>("[data-orbit-pane='middle'] .nav-folder.is-collapsed > .nav-folder-title, [data-orbit-pane='agent'] .nav-folder.is-collapsed > .nav-folder-title")) t.click();
      });
      await wait(150);
    }
  };
  await unfold();
  await stage.hand.until("human files listed", () => document.querySelectorAll("[data-orbit-pane='middle'] .nav-file-title").length >= 6);
  const inAgent = await stage.hand.run(() => !!document.querySelector("[data-orbit-pane='agent'] .nav-folder-title, [data-orbit-pane='agent'] .nav-file-title"));
  if (!inAgent) await stage.call("split.switch-section", { paths: [agentDir], section: "agent" });
  await stage.hand.until("agent folder listed", () => document.querySelectorAll("[data-orbit-pane='agent'] .nav-folder-title").length >= 1);
  await unfold();
  await stage.hand.until("agent files listed", () => document.querySelectorAll("[data-orbit-pane='agent'] .nav-file-title").length >= 7);
  await stage.still();
}

export default async function layoutScene(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);
  const agentDir = tell("Agent 工作区", "Agent files");
  await gatherSolo(stage, {
    [agentDir + tell("/报告核对规则.md", "/Report checklist.md")]: tell("# 报告核对规则\n\n核对三个断面的均值与样方数是否一致。\n", "# Report checklist\n\nVerify transect means and quadrat counts agree.\n"),
    [agentDir + tell("/数据清洗脚本说明.md", "/Data cleaning notes.md")]: tell("# 数据清洗说明\n\n保留原始离群值，复测结果记在旁列。\n", "# Data cleaning notes\n\nKeep original outliers and place recounts beside them.\n"),
    [agentDir + tell("/复测排班.md", "/Recount schedule.md")]: tell("# 复测排班\n\n周沐负责第二遍复测。\n", "# Recount schedule\n\nMu takes the second count.\n"),
    [agentDir + tell("/样方照片清单.md", "/Photo list.md")]: tell("# 样方照片清单\n\n大风后共拍 17 张照片。\n", "# Photo list\n\n17 photographs after the gale.\n"),
    [agentDir + tell("/盐度核对表.md", "/Salinity check.md")]: tell("# 盐度核对表\n\n盐度 28.9，与首轮一致。\n", "# Salinity check\n\nSalinity 28.9, same as round one.\n"),
    [agentDir + tell("/船期联系人.md", "/Boat contacts.md")]: tell("# 船期联系人\n\n冬季大潮用船联系人。\n", "# Boat contacts\n\nContacts for the winter boat.\n"),
    [agentDir + tell("/潮汐表存档.md", "/Tide archive.md")]: tell("# 潮汐表存档\n\n11 月潮汐观测表索引。\n", "# Tide archive\n\nIndex of November tide tables.\n"),
  });

  await closeModals(stage);
  await stage.bare();
  await stage.size(860, 640);
  await stage.hand.run(async (deviceName: string, notePaths: readonly string[], active: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const key = orbit.person + "--station-desktop";
    await orbit.store.commit({
      by: { person: orbit.person }, via: "sync", op: "layout.save-tab-handoff",
      do: [{ in: "layout.tab-handoff", id: key, made: true, seen: [], set: {
        key, person: orbit.person, device: "station-desktop", deviceName, form: "computer",
        paths: [...notePaths], active, savedAt: new Date(Date.now() - 3_600_000).toISOString(),
      } }],
    }, undefined, undefined, true);
  }, tell("站房台式机", "Station desktop"), [at.report, at.gale, at.second], at.report);
  await stage.call("layout.open-offers", {});
  await stage.hand.until("saved layout dialog", () => {
    const dlg = document.querySelector<HTMLElement>(".orbit-dialog");
    return !!dlg && /站房台式机|Station desktop/.test(dlg.innerText);
  });
  await stage.still();
  const saved = await snapBox(stage, "layout", "saved", ".orbit-dialog");
  const savedH = saved.height;
  console.log("layout saved height " + savedH);
  await closeModals(stage);

  await settingsWindow(stage, "general", "ui.look", 780);
  const content = ".modal.mod-settings .vertical-tab-content";
  const clip = await stage.hand.run((selector: string) => {
    const page = [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.getClientRects().length)!;
    const rows = [...page.querySelectorAll<HTMLElement>(".setting-item")].filter(el => el.getClientRects().length);
    const last = rows.find(row => /正文宽度|Text width|Width of the text|700 ?px/.test(row.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText ?? "") || [...row.querySelectorAll("input")].some(el => el.value === "700"));
    if (!last) throw new Error("no text width setting: " + rows.map(row => row.innerText.slice(0, 35)).join("/"));
    const rect = page.getBoundingClientRect();
    return { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.ceil(last.getBoundingClientRect().bottom - rect.top) };
  }, content);
  const looks = await snapClip(stage, "layout-looks", clip, { rootSelector: content });
  if (looks.cutY || looks.notices) throw new Error("general settings end inside a line");
  await closeModals(stage);

  await setupSplit(stage, agentDir);
  const splitRect = await fitRect(stage, SPLIT_VIEW, 360, savedH + 20 + clip.height, "left");
  const fits = await stage.hand.run((sel: string) => {
    const root = document.querySelector<HTMLElement>(sel)!;
    const panes = [...root.querySelectorAll<HTMLElement>("[data-orbit-pane]")].filter(p => p.getClientRects().length > 0 && !p.hasAttribute("data-folded") && !p.hasAttribute("hidden"));
    if (panes.length !== 2) return false;
    for (const pane of panes) {
      const pr = pane.getBoundingClientRect();
      if (pane.scrollHeight > pane.clientHeight + 1) return false;
      for (const row of pane.querySelectorAll<HTMLElement>(".nav-folder-title, .nav-file-title, .orbit-split-head")) {
        if (!row.getClientRects().length) continue;
        const r = row.getBoundingClientRect();
        if (r.top < pr.top - 0.5 || r.bottom > pr.bottom + 0.5) return false;
      }
    }
    return true;
  }, SPLIT_VIEW);
  if (!fits) throw new Error("the split file list does not fit beside the General settings");
  const splitShot = await shoot(stage, "layout-split", splitRect);
  if (splitShot.cutY) console.log("AUDIT-WARN layout-split " + JSON.stringify(splitShot));
  const internal = await stage.hand.run((clip: { x: number; y: number; width: number; height: number }) => {
    for (const { text } of window.orbitPictureLines(document.body, clip)) if (text.includes("Orbit-Ob")) return text;
    return "";
  }, splitRect);
  if (internal) throw new Error("Orbit-Ob visible in layout-split: " + internal);
}
