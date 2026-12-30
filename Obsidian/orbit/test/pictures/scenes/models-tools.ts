import { closeModals, snapClip, untilLong, openSettingsAt, type Rect, type Stage } from "../kit.ts";
import { gatherSolo } from "../story.ts";

const LOGS_VIEW = ".workspace-leaf-content[data-type='orbit-logs.page'] .view-content";
const LOGS_MARK = '[data-pic="mt-logs"]';
const MODAL_MARK = ".modal.mod-settings[data-pic-modal='mt']";
type Kind = "accounts" | "programs";

async function prep(stage: Stage, setting: string, width: number): Promise<void> {
  await openSettingsAt(stage, "agents", setting);
  await stage.size(Math.max(900, width + 260), 1600);
  await stage.hand.run(() => { const m = document.querySelector<HTMLElement>(".modal.mod-settings[data-pic-modal='mt']"); if (m) m.style.top = "0px"; });
  await stage.hand.run(({ width }: { width: number }) => {
    for (const m of document.querySelectorAll<HTMLElement>(".modal.mod-settings")) m.removeAttribute("data-pic-modal");
    const modal = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(e => e.getClientRects().length).at(-1)!;
    modal.dataset["picModal"] = "mt";
    const content = [...modal.querySelectorAll<HTMLElement>(".vertical-tab-content")].filter(e => e.getClientRects().length).at(-1)!;
    let el: HTMLElement | null = content;
    while (el && el !== document.body) { el.scrollTop = 0; el = el.parentElement; }
    const nav = modal.querySelector<HTMLElement>(".vertical-tab-header");
    if (nav) nav.style.display = "none";
    const close = modal.querySelector<HTMLElement>(".modal-close-button");
    if (close) close.style.display = "none";
    modal.style.position = "fixed";
    modal.style.left = "0px";
    modal.style.top = "0px";
    modal.style.margin = "0px";
    modal.style.transform = "none";
    modal.style.width = width + "px";
    modal.style.minWidth = width + "px";
    modal.style.maxWidth = width + "px";
    modal.style.height = "auto";
    modal.style.maxHeight = "none";
    modal.style.padding = "0px";
    modal.style.border = "0px";
    modal.style.boxShadow = "none";
    modal.style.borderRadius = "0px";
    const body = modal.querySelector<HTMLElement>(".modal-content") ?? modal;
    if (body !== modal) { body.style.height = "auto"; body.style.maxHeight = "none"; body.style.overflow = "visible"; }
    content.style.width = width + "px";
    content.style.maxWidth = width + "px";
    content.style.height = "auto";
    content.style.maxHeight = "none";
    content.style.paddingTop = "20px";
    content.style.paddingBottom = "0px";
    content.style.overflow = "hidden";
    content.style.position = "static";
  }, { width });
  await stage.still();
}

function settingsSlices(kind: Kind, minH: number, maxH: number): Array<{ h: number; topRel: number }> {
  const modal = document.querySelector<HTMLElement>(".modal.mod-settings[data-pic-modal='mt']")!;
  const content = [...modal.querySelectorAll<HTMLElement>(".vertical-tab-content")].filter(e => e.getClientRects().length).at(-1)!;
  const crRaw = content.getBoundingClientRect();
  const cy = Math.round(crRaw.top);
  const cx = Math.round(crRaw.left);
  const cr = { top: cy, left: cx, width: crRaw.width };
  const w = Math.round(crRaw.width);
  let anchorTopRel = 0, targetT = 0, targetB = 0, targetL = 0, targetR = 0;
  if (kind === "accounts") {
    const limitRow = content.querySelector<HTMLElement>('[data-id="model.month-limit"]')!;
    const rows = [...content.querySelectorAll<HTMLElement>(".setting-item")].filter(r => r.getClientRects().length);
    const limitAny = limitRow ?? rows.find(r => [...r.querySelectorAll<HTMLInputElement>("input")].some(i => i.value === "25"))!;
    const lr = limitRow ?? limitAny;
    const heads = [...content.querySelectorAll<HTMLElement>("h3.orbit-setting-part-title, .orbit-setting-part-title")].filter(h => h.getClientRects().length && h.getBoundingClientRect().bottom <= lr.getBoundingClientRect().top);
    const head = heads.at(-1) ?? lr;
    anchorTopRel = Math.round(head.getBoundingClientRect().top) - cy;
    targetT = lr.getBoundingClientRect().top - cy;
    targetB = lr.getBoundingClientRect().bottom - cy;
    targetL = 0; targetR = w;
  } else {
    const allRows = [...content.querySelectorAll<HTMLElement>(".orbit-setting-item, .setting-item")].filter(e => e.getClientRects().length);
    let accessEls = allRows.filter(e => {
      const txt = (e.innerText || "").trim();
      if (!txt.startsWith("Claude Code") && !txt.startsWith("Codex")) return false;
      if (txt.length > 220) return false;
      return true;
    });
    const tight = accessEls.filter(e => !accessEls.some(o => o !== e && e.contains(o)));
    if (tight.length) accessEls = tight;
    if (!accessEls.length) throw new Error("no Claude Code/Codex rows found");
    const rects = accessEls.map(e => e.getBoundingClientRect());
    const firstTop = Math.min(...rects.map(r => r.top));
    const heads = [...content.querySelectorAll<HTMLElement>("h3, .orbit-setting-part-title")]
      .filter(h => h.getClientRects().length && h.getBoundingClientRect().height >= 18 && (h.innerText || "").trim().length > 0 && h.getBoundingClientRect().bottom <= firstTop - 2 && h.getBoundingClientRect().bottom >= firstTop - 380);
    const head = heads.at(-1) ?? accessEls[0]!;
    const hWalker = document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
    let hn: Node | null, hTextTop = Infinity;
    while ((hn = hWalker.nextNode())) {
      if (!hn.textContent || !hn.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(hn);
      for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) hTextTop = Math.min(hTextTop, r.top);
    }
    const aTop = Number.isFinite(hTextTop) ? hTextTop : head.getBoundingClientRect().top;
    anchorTopRel = Math.round(aTop) - cy;
    targetT = Math.min(anchorTopRel, Math.min(...rects.map(r => r.top)) - cy);
    targetB = Math.max(...rects.map(r => r.bottom)) - cy;
    targetL = 0; targetR = w;
  }
  const walker = document.createTreeWalker(modal, NodeFilter.SHOW_TEXT);
  const ts: Array<{ t: number; b: number; l: number; r: number }> = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const p = n.parentElement;
    if (!p || !p.getClientRects().length) continue;
    const cs = getComputedStyle(p);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) ts.push({ t: r.top - cy, b: r.bottom - cy, l: r.left - cx, r: r.right - cx });
  }
  const cut = (topRel: number, h: number) => {
    const e0 = topRel, e1 = topRel + h;
    for (const iv of ts) {
      if (iv.b <= e0 + 0.5 || iv.t >= e1 - 0.5 || iv.r <= 0 || iv.l >= w) continue;
      if (iv.t < e0 - 1 || iv.b > e1 + 1) return true;
    }
    return false;
  };
  const out: Array<{ h: number; topRel: number }> = [];
  const tops = Array.from({ length: 44 }, (_, i) => Math.round(anchorTopRel) - 10 - i);
  for (const topRel of tops) {
    if (topRel < 0) continue;
    const maxRelBottom = Math.round(content.getBoundingClientRect().bottom) - cy;
  for (let h = minH; h <= maxH; h++) {
      const e0 = topRel, e1 = topRel + h;
      if (e1 > maxRelBottom - 2) continue;
      if (targetT < e0 + 2 || targetB > e1 - 2) continue;
      if (anchorTopRel < e0 + 1) continue;
      if (!cut(topRel, h)) out.push({ h, topRel });
    }
  }
  return out;
}

function logSlices(minH: number, maxH: number): number[] {
  const view = document.querySelector<HTMLElement>('[data-pic="mt-logs"]')!;
  const vrRaw = view.getBoundingClientRect();
  const vy = Math.round(vrRaw.top);
  const vr = { top: vy };
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
  const ts: Array<{ t: number; b: number }> = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const p = n.parentElement;
    if (!p || !p.getClientRects().length) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) ts.push({ t: r.top - vy, b: r.bottom - vy });
  }
  const out: number[] = [];
  for (let h = minH; h <= maxH; h++) {
    const cut = ts.some(iv => { if (iv.b <= 0.5 || iv.t >= h - 0.5) return false; return iv.t < -1 || iv.b > h + 1; });
    if (!cut) out.push(h);
  }
  return out;
}

async function markVisibleLogs(stage: Stage): Promise<void> {
  await stage.hand.run((sel: string) => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-pic='mt-logs']")) el.removeAttribute("data-pic");
    const vis = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length);
    if (vis.length) vis.at(-1)!.dataset["pic"] = "mt-logs";
  }, LOGS_VIEW);
}

async function openFreshLogs(stage: Stage): Promise<void> {
  await closeModals(stage);
  await stage.bare();
  await stage.command("orbit:logs.open");
  await untilLong(stage, "logs rows visible mt", () => stage.hand.run((sel: string) => {
    const els = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
    return els.some(e => e.querySelectorAll("[role='row'][data-id]").length >= 8);
  }, LOGS_VIEW), 20_000);
  await markVisibleLogs(stage);
  await resetLogsScroll(stage);
  await stage.fit(LOGS_MARK, 570, 640);
  await resetLogsScroll(stage);
  await stage.still();
  await markVisibleLogs(stage);
}

async function resetLogsScroll(stage: Stage): Promise<void> {
  await stage.hand.run((sel: string) => {
    const view = document.querySelector<HTMLElement>(sel);
    if (!view) return;
    for (const el of [view, ...view.querySelectorAll<HTMLElement>("*")]) {
      if (el === view || el.scrollHeight > el.clientHeight) el.scrollTop = 0;
    }
  }, LOGS_VIEW);
}

async function shootSettings(stage: Stage, name: string, setting: string, kind: Kind, slice: { h: number; topRel: number }, allList: Array<{ h: number; topRel: number }>): Promise<void> {
  await prep(stage, setting, 570);
  const cands = [...new Set(allList.filter(c => c.h === slice.h).map(c => c.topRel))].sort((a, b) => Math.abs(a - slice.topRel) - Math.abs(b - slice.topRel));
  for (const topRel of cands) {
    const clip: Rect = await stage.hand.run(({ topRel, h }: { topRel: number; h: number }) => {
      const m = document.querySelector<HTMLElement>(".modal.mod-settings[data-pic-modal='mt']")!;
      m.style.top = (-topRel + 40) + "px";
      const c = [...m.querySelectorAll<HTMLElement>(".vertical-tab-content")].filter(e => e.getClientRects().length).at(-1)!;
      const r = c.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top) + topRel, width: 570, height: h };
    }, { topRel, h: slice.h });
    if (clip.y < 0) continue;
    const info = await snapClip(stage, name, clip, { rootSelector: MODAL_MARK });
    if (info.cutY === 0 && info.chars >= 40) {
      console.log("MT S OK " + name + " " + clip.height + " | " + info.sample.slice(0, 100));
      await closeModals(stage);
      return;
    }
  }
  await closeModals(stage);
  throw new Error(name + " no clean non-negative clip");
}

export default async function modelsTools(stage: Stage): Promise<void> {
  await gatherSolo(stage);
  await stage.at("2026-11-17T19:10:00");
  await stage.model();
  await stage.call("config.update", { for: "device", set: { "model.month-limit": 25 } });
  await stage.call("tool.create-access", { agent: "claude-code", name: "Claude Code" });
  await stage.call("tool.create-access", { agent: "codex", name: "Codex" });

  const person = await stage.hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me as string);
  const startMin = 8 * 60 + 6;
  for (let i = 0; i < 18; i++) {
    const mins = startMin + i * 8;
    const hm = String(Math.floor(mins / 60)).padStart(2, "0") + ":" + String(mins % 60).padStart(2, "0");
    const startedMs = Date.parse("2026-11-18T" + hm + ":00");
    await stage.at("2026-11-18T" + hm + ":00");
    const outcome = i % 4 === 2 ? "stopped" : "answered";
    const base = { run: "run:mt" + String(i + 1).padStart(6, "0"), agent: "alphaino", person,
      started: new Date(startedMs).toISOString(), ended: new Date(startedMs + 24_000).toISOString(),
      outcome, question: stage.say("汇总 B2 样方密度和每月费用", "Summarise B2 quadrat density and monthly cost"), read: [], changed: [], steps: 3, private: false };
    try { await stage.call("logs.record-run", { ...base, request: "request:mt" + String(i + 1).padStart(6, "0") }); }
    catch { await stage.call("logs.record-run", { ...base, request: "req:mt" + String(i + 1).padStart(6, "0") }); }
  }
  await stage.at("2026-11-18T10:24:00");
  await closeModals(stage);

  await openFreshLogs(stage);
  const lHs = new Set(await stage.hand.run(logSlices, 200, 1000));

  await prep(stage, "model.month-limit", 570);
  const accList = await stage.hand.run(settingsSlices, "accounts", 300, 1200);
  await closeModals(stage);
  await prep(stage, "tool.programs.connect", 570).catch(() => prep(stage, "agent.program-paths", 570));
  const progList = await stage.hand.run(settingsSlices, "programs", 200, 1000);
  await closeModals(stage);

  const aMap = new Map<number, { h: number; topRel: number }>();
  for (const s of accList) if (!aMap.has(s.h)) aMap.set(s.h, s);
  const pMap = new Map<number, { h: number; topRel: number }>();
  for (const s of progList) if (!pMap.has(s.h)) pMap.set(s.h, s);

  const pairs: Array<{ a: { h: number; topRel: number }; p: { h: number; topRel: number }; lH: number }> = [];
  for (const a of [...aMap.values()].filter(x => x.h <= 1240).sort((x, y) => x.h - y.h)) {
    for (const p of [...pMap.values()].sort((x, y) => x.h - y.h)) {
      const lH = a.h - p.h - 20;
      if (lH < 260 || lH > 900 || !lHs.has(lH)) continue;
      pairs.push({ a, p, lH });
    }
  }
  pairs.sort((x, y) => (Math.abs(x.lH - 380) + Math.abs(x.a.h - 800)) - (Math.abs(y.lH - 380) + Math.abs(y.a.h - 800)));

  const checkCache = new Map<number, boolean>();
  const checkLogs = async (h: number): Promise<boolean> => {
    const cached = checkCache.get(h);
    if (cached !== undefined) return cached;
    const hasLogs = await stage.hand.run((sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length), LOGS_MARK);
    if (!hasLogs) await openFreshLogs(stage);
    else await resetLogsScroll(stage);
    const lr = await stage.fit(LOGS_MARK, 570, h);
    await resetLogsScroll(stage);
    await stage.still();
    await markVisibleLogs(stage);
    const lr2 = await stage.rect(LOGS_MARK);
    const clean = await stage.hand.run(({ sel, clip }: { sel: string; clip: { x: number; y: number; width: number; height: number } }) => {
      const scope = document.querySelector<HTMLElement>(sel)!;
      let cutY = 0;
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (!node.textContent || !node.textContent.trim()) continue;
        const parent = node.parentElement;
        if (!parent || !parent.getClientRects().length || /^(?:SCRIPT|STYLE)$/.test(parent.tagName)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.right <= clip.x || r.left >= clip.x + clip.width || r.bottom <= clip.y || r.top >= clip.y + clip.height) continue;
          if (r.top < clip.y - 1 || r.bottom > clip.y + clip.height + 1) cutY++;
        }
      }
      return cutY === 0 && scope.innerText.trim().length >= 80;
    }, { sel: LOGS_MARK, clip: { x: Math.round(lr2.x), y: Math.round(lr2.y), width: 570, height: h } });
    const ok = clean && Math.round(lr.height) === h && Math.round(lr2.height) === h;
    checkCache.set(h, ok);
    return ok;
  };

  let doneAll = false, retries = 0;
  for (const cand of pairs) {
    try {
      if (!await checkLogs(cand.lH)) continue;
      await resetLogsScroll(stage);
      await stage.fit(LOGS_MARK, 570, cand.lH);
      await resetLogsScroll(stage);
      await stage.still();
      await markVisibleLogs(stage);
      const lr2 = await stage.rect(LOGS_MARK);
      const lInfo = await snapClip(stage, "models-tools-logs", { x: Math.round(lr2.x), y: Math.round(lr2.y), width: 570, height: cand.lH }, { rootSelector: LOGS_MARK });
      if (lInfo.cutY !== 0 || lInfo.chars < 80 || Math.round(lr2.height) !== cand.lH) continue;
      await shootSettings(stage, "models-tools-accounts", "model.month-limit", "accounts", cand.a, accList);
      await shootSettings(stage, "models-tools-programs", "agent.program-paths", "programs", cand.p, progList);
      console.log("MT TRIPLE OK a=" + cand.a.h + " p=" + cand.p.h + " l=" + cand.lH);
      doneAll = true;
      break;
    } catch (e) {
      retries += 1;
      if (retries <= 5 || retries % 10 === 0) console.log("MT TRIPLE RETRY " + String(e).slice(0, 100));
    }
  }
  if (!doneAll) throw new Error("all triple shots failed");
}
