import { VIEW, type Stage, openSettingsPage, cleanAt, closeModals, COACH, measureIntervals, quietNotices, shoot, stopCoach, fitRect } from "../kit.ts";
import { alone, work } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

async function waitOrbit(stage: Stage): Promise<void> {
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    try { if (await stage.hand.run(() => !!(window as any).app?.plugins?.plugins?.orbit?.running)) return; } catch {}
    await wait(200);
  }
  throw new Error("Orbit did not run after mode switch");
}

async function ensureIdentity(stage: Stage): Promise<void> {
  for (let t = 0; t < 3; t += 1) {
    await stage.hand.run(() => {
      const r = (window as any).app.plugins.plugins.orbit?.running;
      if (r?.pendingIdentity) setTimeout(() => { void r.pendingIdentity.choose("new"); }, 0);
    }).catch(() => {});
    for (let i = 0; i < 60; i += 1) {
      const ok = await stage.hand.run(() => {
        const r = (window as any).app.plugins.plugins.orbit?.running;
        return !!r && !r.pendingIdentity;
      }).catch(() => false);
      if (ok) break;
      await wait(100);
    }
  }
  await quietNotices(stage);
}

async function phoneEnter(stage: Stage, hp: number): Promise<void> {
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 390, height: hp, deviceScaleFactor: 2, mobile: true });
  await stage.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  await stage.hand.run(() => { setTimeout(() => { if (!(window as any).app.isMobile) (window as any).app.emulateMobile(true); }, 0); }).catch(() => {});
  await wait(1200);
  await stage.hand.until("mobile mode", () => !!(window as any).app?.isMobile);
  await waitOrbit(stage);
  await ensureIdentity(stage);
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 390, height: hp, deviceScaleFactor: 2, mobile: true });
  await stage.still();
}

async function phoneLeave(stage: Stage): Promise<void> {
  await stage.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await stage.hand.run(() => { setTimeout(() => { if ((window as any).app.isMobile) (window as any).app.emulateMobile(false); }, 0); }).catch(() => {});
  await wait(1000);
  await stage.hand.until("desktop mode", () => !(window as any).app?.isMobile);
  await waitOrbit(stage);
  await stage.size(1200, 800);
}

export default async function everywhere(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  await alone(stage);
  await ensureIdentity(stage);
  await work(stage);

  // 1. Whole settings dialog with its own padding and close button, height fitted to content
  await closeModals(stage);
  await stage.bare();
  await stage.size(1200, 900);
  await openSettingsPage(stage, []);
  const phrase = tell("链接卡片不出来", "Link cards don't appear");
  const findSel = ".modal.mod-settings .orbit-setting-find input";
  await stage.hand.until("orbit setting find input", (sel: string) => [...document.querySelectorAll<HTMLInputElement>(sel)].some(i => i.getClientRects().length), findSel);
  await stage.hand.run((sel: string) => {
    const input = [...document.querySelectorAll<HTMLInputElement>(sel)].find(i => i.getClientRects().length)!;
    input.focus(); input.select();
  }, findSel);
  await stage.hand.type(phrase);
  await stage.hand.until("cause found", () => {
    const cause = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .orbit-setting-cause")].filter(e => e.getClientRects().length).at(-1);
    return !!cause && (cause.innerText.includes("不联网") || cause.innerText.includes("stays offline")) && !cause.innerText.includes("正在查找") && !cause.innerText.includes("Looking for");
  });
  await stage.hand.run(() => {
    for (const bg of document.querySelectorAll<HTMLElement>(".modal-bg")) bg.style.display = "none";
    for (const sel of [".workspace", ".app-ribbon"]) document.querySelectorAll<HTMLElement>(sel).forEach(el => { el.style.visibility = "hidden"; });
    document.querySelectorAll<HTMLElement>(".modal-container").forEach(mc => { if (!mc.contains(document.querySelector(".modal.mod-settings"))) mc.style.visibility = "hidden"; });
    const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
    const cont = modal.parentElement;
    if (cont) cont.style.cssText += ";position:fixed;inset:0;padding:0;margin:0;display:flex;align-items:flex-start;justify-content:center;background:transparent;";
    modal.style.cssText += ";position:fixed;left:0;top:40px;margin:0;width:750px;min-width:0;max-width:750px;height:auto;max-height:none;transform:none;overflow:visible;background:var(--background-primary);";
    modal.querySelectorAll<HTMLElement>(".vertical-tab-header").forEach(el => { el.style.display = "none"; });
    const find = [...modal.querySelectorAll<HTMLElement>(".orbit-setting-find")].filter(e => e.getClientRects().length).at(-1)!;
    const content = find.closest<HTMLElement>(".vertical-tab-content")!;
    const contents = [...modal.querySelectorAll<HTMLElement>(".vertical-tab-content")];
    contents.forEach((c: HTMLElement) => {
      c.style.height = "auto"; c.style.maxHeight = "none"; c.style.overflow = "visible";
      if (c !== content) c.style.display = "none";
    });
    let node: HTMLElement | null = find;
    while (node && node !== content) {
      const parent: HTMLElement | null = node.parentElement;
      if (!parent) break;
      for (const sib of Array.from(parent.children)) if (sib !== node && sib instanceof HTMLElement) sib.style.display = "none";
      node.style.display = "block";
      node.style.height = "auto";
      node.style.maxHeight = "none";
      node.style.overflow = "visible";
      node = parent;
    }
    let p: HTMLElement | null = content.parentElement;
    while (p && p !== modal) {
      p.style.height = "auto"; p.style.maxHeight = "none"; p.style.overflow = "visible"; p.style.maxWidth = "none";
      p = p.parentElement;
    }
  });
  await stage.still();
  let r = await stage.rect(".modal.mod-settings");
  if (r.width !== 750) throw new Error("dialog width " + r.width);
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 750, height: Math.ceil(r.height + 120), deviceScaleFactor: 2, mobile: false });
  await stage.still();
  r = await stage.rect(".modal.mod-settings");
  const panelInk = await stage.hand.run(() => {
    const modal = document.querySelector<HTMLElement>(".modal.mod-settings")!;
    const top = modal.getBoundingClientRect().top;
    let bottom = 0;
    const walker = document.createTreeWalker(modal, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!node.textContent || !node.textContent.trim()) continue;
      const p = node.parentElement;
      if (!p || !p.getClientRects().length) continue;
      const cs = getComputedStyle(p);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const b of range.getClientRects()) if (b.width > 0 && b.height > 0) bottom = Math.max(bottom, b.bottom - top);
    }
    for (const el of modal.querySelectorAll<HTMLElement>("button, input, .orbit-setting-find")) {
      if (el.getClientRects().length) bottom = Math.max(bottom, el.getBoundingClientRect().bottom - top);
    }
    return Math.ceil(bottom);
  });
  const settingsH = Math.min(r.height, panelInk + 16);
  const settingsClip = { x: Math.round(r.x), y: Math.round(r.y), width: 750, height: settingsH };
  const sa = await shoot(stage, "everywhere-settings", settingsClip);
  console.log("settings dialog " + JSON.stringify(settingsClip) + " audit " + JSON.stringify(sa));
  await closeModals(stage);

  // 2. Measure phone at scrollTop = 0 so candidate Hp heights land on whole rows from the very first task
  await phoneEnter(stage, 900);
  await stage.call("board.open", { view: { layout: "list" } });
  await stage.bare();
  await stage.hand.until("mobile board rows", () => document.querySelectorAll(".workspace-leaf-content[data-type='orbit-board.main'] [role='row'], .workspace-leaf-content[data-type='orbit-board.main'] .orbit-list-line").length >= 3);
  await stage.hand.run(() => {
    const root = document.querySelector<HTMLElement>(".workspace-leaf-content[data-type='orbit-board.main'] .view-content");
    if (root) { root.scrollTop = 0; for (const el of root.querySelectorAll<HTMLElement>("*")) if (el.scrollTop) el.scrollTop = 0; }
  });
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 2, mobile: true });
  await stage.still();
  const phoneIvRows = await stage.hand.run(() => {
    const out: { t: number; b: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!node.textContent || !node.textContent.trim()) continue;
      const el = node.parentElement;
      if (!el || el.closest("[hidden]")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
      const range = document.createRange(); range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= 391 && r.top > 2 && r.bottom < 895) out.push({ t: r.top, b: r.bottom });
    }
    return out;
  });
  const phoneBar = await stage.hand.run(() => {
    const bars = [...document.querySelectorAll<HTMLElement>(".mobile-navbar, .mobile-toolbar")].filter(e => e.getClientRects().length > 0).map(e => e.getBoundingClientRect()).filter(r => r.height > 0);
    return bars.length ? Math.ceil(900 - Math.min(...bars.map(r => r.top))) : 0;
  });
  await phoneLeave(stage);

  // 3. Guide on desktop with coach card started by operation
  await ensureIdentity(stage);
  await stopCoach(stage);
  await stage.bare();
  await stage.call("board.open", { view: { layout: "columns", showCanceled: false } });
  await stage.call("config.update", { for: "device", set: { "system.module-guides": true } });
  await stage.call("system.reset-module-guides", {});
  await stage.still();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await stage.call("system.start-module-guide", { module: "board" }).catch(() => {});
    const shown = await stage.hand.run((sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length > 0 && e.innerText.trim().length > 0), COACH);
    if (shown) break;
    await wait(1000);
  }
  await stage.hand.until("coach card over board", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length > 0 && e.innerText.trim().length > 0), COACH);
  await ensureIdentity(stage);
  await quietNotices(stage);
  await stage.still();
  await fitRect(stage, VIEW, 750, 445, "main");
  const cardR = await stage.rect(COACH);
  const cardM = await measureIntervals(stage, COACH);
  const boardM = await measureIntervals(stage, VIEW, ".orbit-card");
  const guideIv = [...boardM.intervals, ...cardM.intervals];
  const vx = boardM.rect.x, vy = boardM.rect.y;
  const footH = await stage.hand.run(() => {
    const foot = [...document.querySelectorAll<HTMLElement>(".orbit-foot-line")].filter(e => e.getClientRects().length).at(-1);
    return foot ? Math.ceil(foot.getBoundingClientRect().height) : 0;
  });

  const phoneCleanAt = (hp: number): boolean => {
    const top = hp - phoneBar;
    for (const { t, b } of phoneIvRows) {
      if (b <= top - 1 + 0.5) continue;
      if (t >= top + 2) continue;
      return false;
    }
    return true;
  };
  const hpCandidates: number[] = [];
  for (let hp = 560; hp <= 900; hp += 1) hpCandidates.push(hp);
  hpCandidates.sort((a, b) => Math.abs(a - 700) - Math.abs(b - 700));
  let pair: { hg: number; hp: number } | null = null;
  for (const hp of hpCandidates) {
    if (!phoneCleanAt(hp)) continue;
    const hg = hp - settingsH - 20;
    if (hg - footH - 4 < 240) continue;
    if (!cleanAt(guideIv, vx, vy, 750, hg - footH - 4)) continue;
    if (!(cardR.x >= vx + 4 && cardR.x + cardR.width <= vx + 750 - 8 && cardR.y >= vy + 4 && cardR.y + cardR.height <= vy + hg - 12)) continue;
    pair = { hg, hp };
    break;
  }
  if (!pair) {
    const pc = hpCandidates.filter(phoneCleanAt).slice(0, 20);
    const gc = hpCandidates.map(hp => hp - settingsH - 20).filter(hg => cleanAt(guideIv, vx, vy, 750, hg - footH - 4)).slice(0, 20);
    throw new Error("no pair; phoneClean=" + JSON.stringify(pc) + " guideCleanHg=" + JSON.stringify(gc) + " footH=" + footH + " phoneBar=" + phoneBar + " cardR=" + JSON.stringify(cardR) + " v=" + JSON.stringify(boardM.rect));
  }
  console.log("everywhere heights " + JSON.stringify({ settingsH, footH, phoneBar, ...pair }));

  await fitRect(stage, VIEW, 750, pair.hg, "main");
  const gm2 = await measureIntervals(stage, VIEW, ".orbit-card");
  await shoot(stage, "everywhere-guide", { x: Math.round(gm2.rect.x), y: Math.round(gm2.rect.y), width: 750, height: pair.hg });
  await stopCoach(stage);

  // 4. Phone last at scrollTop = 0
  await phoneEnter(stage, pair.hp);
  await stage.call("board.open", { view: { layout: "list" } });
  await stage.bare();
  await stage.hand.until("mobile board rows again", () => document.querySelectorAll(".workspace-leaf-content[data-type='orbit-board.main'] [role='row'], .workspace-leaf-content[data-type='orbit-board.main'] .orbit-list-line").length >= 3);
  await stage.hand.run(() => {
    const root = document.querySelector<HTMLElement>(".workspace-leaf-content[data-type='orbit-board.main'] .view-content");
    if (root) { root.scrollTop = 0; for (const el of root.querySelectorAll<HTMLElement>("*")) if (el.scrollTop) el.scrollTop = 0; }
  });
  await stage.send("Emulation.setDeviceMetricsOverride", { width: 390, height: pair.hp, deviceScaleFactor: 2, mobile: true });
  await stage.still();
  const pa = await shoot(stage, "everywhere-phone", { x: 0, y: 0, width: 390, height: pair.hp });
  console.log("phone audit " + JSON.stringify(pa));
  await phoneLeave(stage);
}
