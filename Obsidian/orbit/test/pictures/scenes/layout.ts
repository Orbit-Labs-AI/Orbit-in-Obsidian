import { snapBox, boxesCut, cleanAt, closeModals, fitClean, fitRect, measureIntervals, openSettingsAt, shoot, type Stage } from "../kit.ts";
import { paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

const SETTINGS_PAGE_JS = "function __outerRows(content){ const sel=\".setting-item, .orbit-setting-item, .orbit-setting-row\"; const all=[...content.querySelectorAll(sel)].filter(el => el.getClientRects().length && !el.classList.contains(\"setting-item-heading\") && el.offsetHeight > 16); return all.filter(el => !(el.parentElement && el.parentElement.closest(sel))); }\nfunction __modalIntervals(modal){ const out=[]; const walker=document.createTreeWalker(modal, NodeFilter.SHOW_TEXT); let node; while((node=walker.nextNode())){ if(!node.textContent || !node.textContent.trim()) continue; const p=node.parentElement; if(!p || /^(?:SCRIPT|STYLE)$/.test(p.tagName) || p.closest(\"[hidden]\")) continue; const cs=getComputedStyle(p); if(cs.display===\"none\" || cs.visibility===\"hidden\" || cs.opacity===\"0\") continue; const range=document.createRange(); range.selectNodeContents(node); for(const r of range.getClientRects()) if(r.width>0 && r.height>0) out.push({t:r.top, b:r.bottom}); } return out; }\nfunction __bounds(kind, w){\n  const content=[...document.querySelectorAll(\".modal.mod-settings .vertical-tab-content\")].filter(e=>e.getClientRects().length).at(-1);\n  const rows=__outerRows(content);\n  const slices=(list, idxs)=>{ const out=[]; const seen=new Set(); for(const [s0,e0] of idxs){ const key=s0+\":\"+e0; if(s0>=0 && e0<list.length && e0>s0 && !seen.has(key)){ seen.add(key); out.push({firstTop:list[s0].getBoundingClientRect().top, lastBottom:list[e0].getBoundingClientRect().bottom}); } } return out; };\n  if(kind===\"accounts\"){\n    let idx=rows.findIndex(r=>[...r.querySelectorAll(\"input\")].some(i=>i.value===\"25\"));\n    if(idx<0) idx=rows.findIndex(r=>/费用限额|cost limit/i.test(r.innerText));\n    if(idx<0) throw new Error(\"month limit row not found in \"+rows.length+\" rows\");\n    const pairs=[];\n    for(let span=1; span<=6; span++) for(let st=Math.max(0,idx-span+1); st<=Math.min(idx, rows.length-2); st++){ const en=Math.min(rows.length-1, Math.max(idx, st+span-1)); if(en>st) pairs.push([st,en]); }\n    return slices(rows, pairs);\n  }\n  if(kind===\"looks\"){\n    let idx=rows.findIndex(r=>/窗口的外观|Look of the window/.test((r.querySelector(\".setting-item-name\")?.textContent || r.innerText)));\n    if(idx<0) idx=rows.findIndex(r=>r.innerText.includes(\"窗口的外观\") || r.innerText.includes(\"Look of the window\"));\n    if(idx<0) throw new Error(\"look row not found in \"+rows.length+\" rows\");\n    const pairs=[]; for(let e=idx+1; e<=Math.min(rows.length-1, idx+5); e++) pairs.push([idx,e]);\n    if(!pairs.length) pairs.push([Math.max(0,idx-1), Math.min(rows.length-1, idx+1)]);\n    return slices(rows, pairs);\n  }\n  throw new Error(\"unknown kind \"+kind);\n}\n";

async function prepSettings(stage: Stage, innerW: number): Promise<void> {
  await stage.hand.run((w: number) => {
    const modal = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(e => e.getClientRects().length).at(-1);
    if (!modal) throw new Error("settings modal not open");
    for (const bg of document.querySelectorAll<HTMLElement>(".modal-bg")) bg.style.display = "none";
    for (const sel of [".workspace", ".app-ribbon"]) document.querySelectorAll<HTMLElement>(sel).forEach(el => { el.style.visibility = "hidden"; });
    document.querySelectorAll<HTMLElement>(".modal-container").forEach(mc => { if (!mc.contains(modal)) mc.style.visibility = "hidden"; });
    const cont = modal.parentElement;
    if (cont) {
      cont.style.cssText += ";padding:0;margin:0;display:block;position:fixed;inset:0;width:auto;height:auto;background:transparent;transform:none;";
    }
    modal.querySelectorAll<HTMLElement>(".vertical-tab-header, .modal-close-button").forEach(el => { el.style.display = "none"; });
    modal.querySelectorAll<HTMLElement>(".setting-item, .orbit-setting-item, .orbit-settings-row").forEach(el => { el.style.boxShadow = "none"; el.style.outline = "none"; });
    modal.style.cssText += ";position:fixed;left:0;top:0;margin:0;transform:none;width:" + w + "px;min-width:0;max-width:none;height:auto;max-height:none;padding:0;border:0;box-shadow:none;border-radius:0;background:var(--background-primary);overflow:visible;z-index:9999;display:block;";
    const contents = modal.querySelectorAll<HTMLElement>(".vertical-tab-content");
    contents.forEach((content, idx) => {
      const shown = idx === contents.length - 1;
      content.style.cssText += ";width:" + w + "px;max-width:none;min-width:0;height:auto;max-height:none;padding:40px 0 0 0;margin:0;overflow:visible;transform:none;position:static;display:" + (shown ? "block" : "none") + ";";
      let p: HTMLElement | null = content.parentElement;
      while (p && p !== modal) {
        p.style.cssText += ";width:" + w + "px;max-width:none;min-width:0;height:auto;max-height:none;overflow:visible;padding:0;margin:0;transform:none;flex:none;position:static;";
        p = p.parentElement;
      }
      if (shown) {
        const pages = [...content.querySelectorAll<HTMLElement>(".setting-page")].filter(el => !el.parentElement?.closest(".setting-page"));
        const wasShown = new Set(pages.filter(p => p.getClientRects().length > 0));
        for (const page of pages) {
          const keep = wasShown.has(page);
          page.style.cssText += ";height:auto;max-height:none;min-height:0;overflow:visible;transform:none;margin:0;padding:0;width:100%;display:" + (keep ? "block" : "none") + ";";
          if (getComputedStyle(page).position === "absolute") page.style.position = "static";
        }
      }
    });
  }, innerW);
  await stage.still();
}

const SPLIT_VIEW = ".workspace-split.mod-left-split .orbit-split";

interface Pair { firstTop: number; lastBottom: number }
interface SliceOption { H: number; firstTop: number; topEdge: number }

function looksOptions(pairs: readonly Pair[], iv: readonly { t: number; b: number }[]): SliceOption[] {
  const out: SliceOption[] = [];
  for (const { firstTop, lastBottom } of pairs) {
    for (let pe = -24; pe <= -8; pe += 2) {
      const topEdge = Math.round(firstTop + pe), padTop = firstTop - topEdge;
      for (let pb = 8; pb <= 24; pb += 2) {
        const bottomEdge = Math.round(lastBottom + pb), H = bottomEdge - topEdge;
        if (H < 150 || H > 380) continue;
        let ok = true;
        for (const { t, b } of iv) {
          if (b <= topEdge + 0.5 || t >= topEdge + H - 0.5) continue;
          if (t < topEdge - 1 || b > topEdge + H + 1) { ok = false; break; }
        }
        if (ok) out.push({ H, firstTop, topEdge });
      }
    }
  }
  const byH = new Map<number, SliceOption>();
  for (const o of out) byH.set(o.H, o);
  return [...byH.values()].sort((a, b) => Math.abs(a.H - 230) - Math.abs(b.H - 230));
}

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

  await openSettingsAt(stage, "general", "ui.look");
  await prepSettings(stage, 780);
  const measured = await stage.hand.run(({ js }: { js: string }) => {
    const run = (expr: string) => new Function("document", "window", js + "; return " + expr + ";")(document, window);
    const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
    return { pairs: run("__bounds")("looks", 780), iv: run("__modalIntervals")(modal) };
  }, { js: SETTINGS_PAGE_JS });
  const opts = looksOptions(measured.pairs, measured.iv);
  await closeModals(stage);

  await setupSplit(stage, agentDir);
  let chosen: { Hlooks: number; Hsplit: number; opt: SliceOption } | null = null;
  for (const opt of opts) {
    const Hsplit = savedH + 20 + opt.H;
    if (Hsplit < 545 || Hsplit > 880) continue;
    await fitRect(stage, SPLIT_VIEW, 360, Hsplit, "left");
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
    if (fits) { chosen = { Hlooks: opt.H, Hsplit, opt }; break; }
  }
  if (!chosen) throw new Error("no matching clean heights for looks and split; opts=" + JSON.stringify(opts.map(o => o.H)) + " savedH=" + savedH);
  console.log("layout chosen " + JSON.stringify({ savedH, looksH: chosen.Hlooks, splitH: chosen.Hsplit, total: chosen.Hsplit + 40 }));

  await openSettingsAt(stage, "general", "ui.look");
  await prepSettings(stage, 780);
  const delta = await stage.hand.run(({ js, target }: { js: string; target: number }) => {
    const f = new Function("document", "window", js + "; return __bounds;");
    const pairs: Pair[] = f(document, window)("looks", 780);
    const match = pairs.find(p => Math.abs(p.firstTop - target) < 2) ?? pairs[0]!;
    return match.firstTop - target;
  }, { js: SETTINGS_PAGE_JS, target: chosen.opt.firstTop });
  const topEdge = Math.round(chosen.opt.topEdge + delta);
  await stage.hand.run((mh: number) => { document.querySelector<HTMLElement>(".modal.mod-settings")!.style.height = mh + "px"; }, topEdge + chosen.Hlooks);
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 780, height: topEdge + chosen.Hlooks + 60, deviceScaleFactor: 2, mobile: false });
  await stage.still();
  const la = await shoot(stage, "layout-looks", { x: 0, y: topEdge, width: 780, height: chosen.Hlooks });
  if (la.cutY || la.notices) console.log("AUDIT-WARN layout-looks " + JSON.stringify(la));
  await closeModals(stage);

  await setupSplit(stage, agentDir);
  const splitRect = await fitRect(stage, SPLIT_VIEW, 360, chosen.Hsplit, "left");
  const splitShot = await shoot(stage, "layout-split", splitRect);
  if (splitShot.cutY) console.log("AUDIT-WARN layout-split " + JSON.stringify(splitShot));
  const sc = { clip: splitRect };
  const internal = await stage.hand.run((clip: { x: number; y: number; width: number; height: number }) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null, found = "";
    while ((node = walker.nextNode())) {
      const t = node.textContent ?? "";
      if (!t.includes("Orbit-Ob")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width > 0 && r.height > 0 && r.right > clip.x && r.left < clip.x + clip.width && r.bottom > clip.y && r.top < clip.y + clip.height) found += t.trim();
      }
    }
    return found;
  }, sc.clip);
  if (internal) throw new Error("Orbit-Ob visible in layout-split: " + internal);
}
