import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, sha256Of, type CleanupProof, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Notes/Harbour.md";
const NOTE_BODY = "# Harbour Depth\n\nSynthetic harbour note for comment delete and restore verification.\n";
const ROOT_TEXT = "First harbour note about **anchor** depth";
const REPLY_TEXT = "Soundings confirmed at *12m*";
const AGENT_TEXT = "Agent checked tide tables for 12m clearance";
const SECRET_AGENT_ID = "secret-agent-id-42";
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign in|log in|login)\b|成员|同事|登录/i;
const MOD_MASK = process.platform === "darwin" ? 4 : 2;

interface PersistedAct {
  readonly op?: string;
  readonly at?: string;
  readonly undoes?: string;
  readonly by?: { readonly person?: string; readonly agent?: { readonly id?: string } };
}

interface UiSnapshot {
  readonly open: boolean;
  readonly text: string;
  readonly entries: number;
  readonly hasComposer: boolean;
  readonly sideways: number;
  readonly overflowDetail: readonly string[];
  readonly toastText: string;
  readonly confirmText: string;
  readonly menuText: string;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function readLogActs(vaultDir: string): Promise<PersistedAct[]> {
  const root = join(vaultDir, "Orbit", "log");
  if (!existsSync(root)) return [];
  const acts: PersistedAct[] = [];
  for (const device of (await readdir(root)).sort()) {
    const dir = join(root, device);
    for (const file of (await readdir(dir)).filter(name => name.endsWith(".jsonl")).sort()) {
      const raw = await readFile(join(dir, file), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.startsWith("{")) continue;
        const parsed = JSON.parse(line) as PersistedAct;
        if (typeof parsed.op === "string") acts.push(parsed);
      }
    }
  }
  return acts.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

async function readUi(session: OrbitAppSession): Promise<UiSnapshot> {
  return await session.host.eval(() => {
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')];
    const box = dialogs[0] ?? null;
    const confirmBox = dialogs.length > 1 ? dialogs.at(-1)! : (dialogs[0]?.getAttribute("role") === "alertdialog" ? dialogs[0] : null);
    const toastCards = [...document.querySelectorAll<HTMLElement>("[data-note]")];
    const toastText = toastCards.map(el => el.innerText?.trim() ?? "").filter(Boolean).join("\n");
    const menuEl = document.querySelector<HTMLElement>('[role="menu"]');
    const menuText = menuEl?.innerText?.trim() ?? "";

    if (!box) {
      return {
        open: false,
        text: "",
        entries: 0,
        hasComposer: false,
        sideways: 0,
        overflowDetail: [],
        toastText,
        confirmText: confirmBox?.innerText ?? "",
        menuText,
      };
    }
    const rect = box.getBoundingClientRect();
    let sideways = Math.max(0, Math.round(box.scrollWidth - box.clientWidth));
    const overflowDetail: string[] = [];
    if (sideways > 0) overflowDetail.push(`dialog scrollWidth=${box.scrollWidth} clientWidth=${box.clientWidth}`);
    for (const el of box.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > rect.right + 2) {
        const over = Math.round(r.right - rect.right);
        sideways = Math.max(sideways, over);
        if (overflowDetail.length < 5) {
          overflowDetail.push(`${el.tagName}.${el.className} +${over}px`);
        }
      }
    }
    return {
      open: true,
      text: box.innerText ?? "",
      entries: box.querySelectorAll("[data-entry]").length,
      hasComposer: Boolean(box.querySelector(".orbit-composer")),
      sideways,
      overflowDetail,
      toastText,
      confirmText: confirmBox?.innerText ?? "",
      menuText,
    };
  });
}

async function waitUi(
  session: OrbitAppSession,
  label: string,
  predicate: (snap: UiSnapshot) => boolean,
  timeoutMs = 10_000,
): Promise<UiSnapshot> {
  let latest = await readUi(session);
  for (const end = Date.now() + timeoutMs; !predicate(latest) && Date.now() < end; ) {
    await sleep(60);
    latest = await readUi(session);
  }
  assert.ok(predicate(latest), label + ": " + JSON.stringify(latest));
  return latest;
}

async function sendModEnter(session: OrbitAppSession): Promise<void> {
  const cdp = session.host.cdp!;
  for (const type of ["keyDown", "keyUp"] as const) {
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      modifiers: MOD_MASK,
    });
  }
}

async function movePointer(session: OrbitAppSession, point: { readonly x: number; readonly y: number }): Promise<void> {
  await session.host.cdp!.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
}

async function clickCenter(session: OrbitAppSession, point: { readonly x: number; readonly y: number }): Promise<void> {
  const cdp = session.host.cdp!;
  await movePointer(session, point);
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
  }
}

async function hoverEntry(session: OrbitAppSession, index: number): Promise<void> {
  const point = await session.host.eval((idx: number) => {
    const entry = document.querySelectorAll<HTMLElement>("[data-entry]")[idx];
    if (!entry) return null;
    entry.scrollIntoView({ block: "nearest" });
    const r = entry.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(20, r.height / 2) };
  }, index);
  assert.ok(point, "Entry not found to hover at index " + index);
  await movePointer(session, point);
  await sleep(240);
}

async function clickMatching(
  session: OrbitAppSession,
  selector: string,
  labels: readonly string[],
  index = 0,
): Promise<void> {
  const point = await session.host.eval((sel: string, wanted: readonly string[], idx: number) => {
    const items = [...document.querySelectorAll<HTMLElement>(sel)];
    const matches = items.filter(el => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      if (getComputedStyle(el).visibility === "hidden") return false;
      const texts = [
        el.innerText?.trim(),
        el.textContent?.trim(),
        el.getAttribute("aria-label")?.trim(),
      ].filter(Boolean) as string[];
      return wanted.length === 0 || wanted.some(label => texts.some(t => t === label || t.includes(label)));
    });
    const found = matches[idx];
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const r = found.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector, labels, index);
  assert.ok(point, `Element not found: ${selector} matching [${labels.join(" / ")}] idx=${index}`);
  await clickCenter(session, point);
}

async function focusComposer(session: OrbitAppSession): Promise<void> {
  const point = await session.host.eval(() => {
    const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-composer .cm-content, [role="dialog"] .orbit-composer textarea');
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    el.focus();
    const r = el.getBoundingClientRect();
    return { x: r.left + Math.min(20, r.width / 2), y: r.top + Math.min(16, r.height / 2) };
  });
  assert.ok(point, "Composer not found");
  await clickCenter(session, point);
}

async function captureShot(session: OrbitAppSession, shotsDir: string | undefined, name: string): Promise<void> {
  if (!shotsDir) return;
  const cdp = session.host.cdp;
  if (!cdp) return;
  await mkdir(shotsDir, { recursive: true });
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, 15_000);
  if (typeof shot.data === "string") {
    await writeFile(join(shotsDir, name + ".png"), Buffer.from(shot.data, "base64"));
  }
}

async function setViewportAndTheme(
  session: OrbitAppSession,
  width: number,
  height: number,
  dark: boolean,
  lang: "en" | "zh",
): Promise<void> {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width <= 400,
  });
  await session.host.eval((night: boolean, nextLang: "en" | "zh") => {
    document.body.classList.toggle("theme-dark", night);
    document.body.classList.toggle("theme-light", !night);
    const plugin = (globalThis as any).app.plugins.plugins["orbit"];
    if (plugin?.shell?.host?.language) plugin.shell.host.language.value = nextLang;
  }, dark, lang);
  await sleep(180);
}

async function waitOrbitReady(session: OrbitAppSession): Promise<{ readonly person: string }> {
  return await session.host.eval(async () => {
    const plugin = (globalThis as any).app.plugins.plugins["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 100 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
    return { person: plugin.running.host.person.id };
  });
}

async function openNoteAndRunCommand(session: OrbitAppSession, path: string): Promise<void> {
  await session.host.eval(async (targetPath: string) => {
    const w = globalThis as any;
    await w.app.workspace.openLinkText(targetPath, "", false);
    await new Promise(r => setTimeout(r, 150));
    const ran = w.app.commands.executeCommandById("orbit:comment.open-new");
    if (!ran) throw new Error("Failed to run orbit:comment.open-new");
  }, path);
}

async function dismissToasts(session: OrbitAppSession): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    const closed = await session.host.eval(() => {
      const btn = document.querySelector<HTMLElement>('[data-note] button[aria-label="Close"], [data-note] button[aria-label="关闭"]');
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (!closed) break;
    await sleep(80);
  }
}

export async function runCommentDeleteAppCheck() {
  const shotsDir = process.env["ORBIT_DELETE_SHOTS"]?.trim() || undefined;
  const session = await openOrbitApp({
    name: "comment-delete",
    deadlineMs: 240_000,
    seedFiles: { [NOTE_PATH]: NOTE_BODY },
  });

  let cleanup: CleanupProof | null = null;
  try {
    const noteBefore = await session.readVaultFile(NOTE_PATH);
    const launch1 = await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    const hostInfo = await waitOrbitReady(session);

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await openNoteAndRunCommand(session, NOTE_PATH);
    await waitUi(session, "open-new dialog ready", snap => snap.open && snap.hasComposer);

    await focusComposer(session);
    await session.host.type(ROOT_TEXT);
    await sendModEnter(session);
    await waitUi(session, "root comment posted", snap => snap.entries === 1 && snap.text.includes("anchor"));

    await focusComposer(session);
    await session.host.type(REPLY_TEXT);
    await sendModEnter(session);
    await waitUi(session, "reply posted", snap => snap.entries === 2 && snap.text.includes("12m"));

    await session.host.eval(async (person: string, agentId: string, agentText: string) => {
      const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
      const store = orbit.store;
      const threadsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.threads");
      const commentsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.comments");
      const threadRow = [...orbit.me.all(threadsCol)][0];
      const commentId = "comment:agentreply01";
      await store.commit({
        by: { person, agent: { id: agentId } },
        via: "agent",
        op: "comment.reply",
        do: [
          {
            in: commentsCol.id,
            id: commentId,
            made: true,
            seen: [],
            set: { thread: threadRow.thread, after: null, said: { text: agentText, names: [] }, reactions: {} },
          },
          {
            in: threadsCol.id,
            id: threadRow.thread,
            seen: [threadRow.$.last.act],
            set: { last: commentId },
          },
        ],
      });
    }, hostInfo.person, SECRET_AGENT_ID, AGENT_TEXT);

    const withAgent = await waitUi(session, "agent reply appears", snap => snap.entries === 3 && snap.text.includes("clearance"));
    assert.equal(withAgent.text.includes(SECRET_AGENT_ID), false, "raw agent.id must never appear in UI: " + withAgent.text);
    assert.ok(/\bAgent\b|智能体/.test(withAgent.text), "agent fallback display name must appear");

    const visualMatrix: Array<{
      readonly state: string;
      readonly size: string;
      readonly dark: boolean;
      readonly lang: "en" | "zh";
      readonly sideways: number;
      readonly overflowDetail: readonly string[];
      readonly cleanSolo: boolean;
    }> = [];

    for (const [size, width, height] of [["1100", 1100, 800], ["360", 360, 740]] as const) {
      for (const dark of [false, true]) {
        for (const lang of ["zh", "en"] as const) {
          await setViewportAndTheme(session, width, height, dark, lang);
          const snap = await readUi(session);
          const cleanSolo = !FORBIDDEN_SOLO.test(snap.text) && !snap.text.includes(SECRET_AGENT_ID);
          visualMatrix.push({ state: "thread", size, dark, lang, sideways: snap.sideways, overflowDetail: snap.overflowDetail, cleanSolo });
          assert.equal(cleanSolo, true, `forbidden word in thread/${size}/${dark ? "dark" : "light"}/${lang}: ${snap.text}`);
          assert.equal(snap.sideways, 0, `horizontal overflow in thread/${size}/${dark ? "dark" : "light"}/${lang}: ${snap.overflowDetail.join(", ")}`);
        }
      }
    }

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await movePointer(session, { x: 4, y: 4 });
    await sleep(160);
    const lookCheck = await session.host.eval(() => {
      const dangerInHeader = document.querySelectorAll('.orbit-action-row [data-tone="danger"]').length;
      const entry = document.querySelector<HTMLElement>("[data-entry]");
      const who = entry?.querySelector<HTMLElement>(".orbit-thread-who");
      const actions = entry?.querySelector<HTMLElement>(".orbit-thread-entry-actions");
      const quiet = entry?.querySelector<HTMLElement>(".orbit-thread-entry-action[data-quiet]");
      const whoRect = who?.getBoundingClientRect();
      const actRect = actions?.getBoundingClientRect();
      const alignDiff = whoRect && actRect
        ? Math.abs((whoRect.top + whoRect.height / 2) - (actRect.top + actRect.height / 2))
        : 999;
      return {
        dangerInHeader,
        quietOpacityRest: quiet ? getComputedStyle(quiet).opacity : null,
        alignDiff,
      };
    });
    assert.equal(lookCheck.dangerInHeader, 0, "no red danger button at top of thread");
    assert.equal(lookCheck.quietOpacityRest, "0", "comment Copy and ... actions stay hidden at rest on pointer");
    assert.ok(lookCheck.alignDiff <= 2, "comment actions must align on the line of the author name, diff=" + lookCheck.alignDiff);
    await captureShot(session, shotsDir, "thread-1100-light-en");

    await setViewportAndTheme(session, 1100, 800, true, "zh");
    await captureShot(session, shotsDir, "thread-1100-dark-zh");

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await hoverEntry(session, 0);
    const hoverOpacity = await session.host.eval(() => {
      const quiet = document.querySelector<HTMLElement>("[data-entry] .orbit-thread-entry-action[data-quiet]");
      return quiet ? getComputedStyle(quiet).opacity : null;
    });
    assert.ok(Number(hoverOpacity) >= 0.95, "comment Copy and ... actions appear on hover, got " + hoverOpacity);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    const menuOpen = await waitUi(session, "comment ... menu opens with Delete comment", snap => /Delete comment|删除评论/.test(snap.menuText));
    assert.equal(FORBIDDEN_SOLO.test(menuOpen.menuText), false);
    await captureShot(session, shotsDir, "menu-1100-light-en");
    await session.host.key("Escape", "Escape", 27);
    await waitUi(session, "menu closes on Escape", snap => snap.menuText === "");

    await setViewportAndTheme(session, 360, 740, true, "zh");
    await captureShot(session, shotsDir, "thread-360-dark-zh");
    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "comment ... menu opens in zh dark 360px", snap => /删除评论/.test(snap.menuText));
    await captureShot(session, shotsDir, "menu-360-dark-zh");

    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    const deletedZh = await waitUi(
      session,
      "root comment hidden, placeholder shown above reply, toast shows log retention + Undo",
      snap => snap.text.includes("评论已删除") && snap.text.includes("12m") && snap.toastText.includes("记录文件") && snap.toastText.includes("撤销"),
    );
    assert.equal(deletedZh.text.includes("anchor"), false, "deleted comment text must be hidden");
    assert.equal(deletedZh.sideways, 0, "no overflow at 360px after delete: " + deletedZh.overflowDetail.join(", "));
    await captureShot(session, shotsDir, "deleted-toast-360-dark-zh");

    await setViewportAndTheme(session, 1100, 800, false, "en");
    const deletedEn = await waitUi(
      session,
      "deleted placeholder + toast in English light 1100px",
      snap => snap.text.includes("Comment deleted") && snap.text.includes("12m") && snap.toastText.includes("files of the log") && snap.toastText.includes("Undo"),
    );
    assert.equal(deletedEn.sideways, 0);
    await captureShot(session, shotsDir, "deleted-toast-1100-light-en");

    await clickMatching(session, '[data-note] button', ["Undo", "撤销"]);
    await waitUi(session, "toast Undo brings deleted comment back immediately", snap => snap.text.includes("anchor") && !snap.text.includes("Comment deleted"));

    const actsAfterUndo = await readLogActs(session.vault);
    const undoRecorded = actsAfterUndo.some(a => typeof a.undoes === "string" && a.op === "comment.delete");
    assert.equal(undoRecorded, true, "clicking Undo in Toast must execute ops.undo via real Gesture: " + JSON.stringify(actsAfterUndo.map(a => ({ op: a.op, undoes: a.undoes }))));

    await dismissToasts(session);
    await hoverEntry(session, 2);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 2);
    await waitUi(session, "agent comment ... menu opens", snap => /Delete comment|删除评论/.test(snap.menuText));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["Delete comment", "删除评论"]);
    await waitUi(session, "agent comment deleted with placeholder and Undo toast", snap => !snap.text.includes("clearance") && snap.text.includes("Comment deleted") && snap.toastText.includes("Undo"));
    await clickMatching(session, '[data-note] button', ["Undo", "撤销"]);
    await waitUi(session, "agent comment restored via Undo toast", snap => snap.text.includes("clearance") && !snap.text.includes("Comment deleted"));

    await dismissToasts(session);
    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "menu opens for inline restore test", snap => /Delete comment|删除评论/.test(snap.menuText));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["Delete comment", "删除评论"]);
    await waitUi(session, "placeholder appears for inline restore", snap => snap.text.includes("Comment deleted"));
    await dismissToasts(session);
    await movePointer(session, { x: 4, y: 4 });
    await sleep(120);
    const restoreVisibleAtRest = await session.host.eval(() => {
      const btn = [...document.querySelectorAll<HTMLElement>("[data-entry] button")].find(b => /Restore|恢复/.test(b.innerText + (b.getAttribute("aria-label") ?? "")));
      const wrap = btn?.closest<HTMLElement>(".orbit-thread-entry-action");
      return wrap ? getComputedStyle(wrap).opacity : null;
    });
    assert.equal(restoreVisibleAtRest, "1", "Restore on deleted placeholder stays visible without hover");
    await clickMatching(session, '[data-entry] button', ["Restore", "恢复"], 0);
    await waitUi(session, "inline Restore in thread brings comment back", snap => snap.text.includes("anchor") && !snap.text.includes("Comment deleted"));

    await dismissToasts(session);
    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "menu opens for trash restore test", snap => /Delete comment|删除评论/.test(snap.menuText));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["Delete comment", "删除评论"]);
    await waitUi(session, "comment deleted before navigating back", snap => snap.text.includes("Comment deleted"));
    await dismissToasts(session);

    await clickMatching(session, '[role="dialog"] button', ["All threads on this note", "回到这篇笔记的全部讨论"]);
    await waitUi(session, "notePage shows Deleted disclosure", snap => /Deleted|已删除/.test(snap.text));
    await clickMatching(session, '[role="dialog"] button', ["Deleted", "已删除"]);
    await waitUi(session, "Deleted disclosure expands with deleted comment and Restore", snap => snap.text.includes("anchor") && /Restore|恢复/.test(snap.text));
    await captureShot(session, shotsDir, "trash-1100-light-en");
    await setViewportAndTheme(session, 360, 740, true, "zh");
    const trashZh360 = await waitUi(session, "Deleted disclosure in zh dark 360px", snap => snap.text.includes("已删除") && snap.text.includes("恢复"));
    assert.equal(trashZh360.sideways, 0, "trash overflow at 360px: " + trashZh360.overflowDetail.join(", "));
    await captureShot(session, shotsDir, "trash-360-dark-zh");

    await clickMatching(session, '[role="dialog"] button', ["恢复", "Restore"]);
    await waitUi(session, "restoring from Deleted removes Deleted section", snap => !/已删除|Deleted/.test(snap.text));

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await dismissToasts(session);
    await clickMatching(session, '[role="dialog"] .orbit-item-link', []);
    await waitUi(session, "back inside thread with all 3 comments", snap => snap.entries === 3 && snap.text.includes("anchor"));

    await dismissToasts(session);
    await clickMatching(session, '.orbit-action-row button', ["More actions", "更多操作"]);
    await waitUi(session, "thread ... menu opens with Delete thread", snap => /Delete thread|删除整段讨论/.test(snap.menuText));
    await captureShot(session, shotsDir, "thread-menu-1100-light-en");
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["Delete thread", "删除整段讨论"]);
    const confirmEn = await waitUi(session, "Delete thread confirm dialog opens with log-retention text", snap => snap.confirmText.includes("3 comments") && snap.confirmText.includes("files of the log"));
    assert.equal(FORBIDDEN_SOLO.test(confirmEn.confirmText), false);
    const confirmDangerCount = await session.host.eval(() => document.querySelectorAll('[role="alertdialog"] [data-tone="danger"]').length);
    assert.equal(confirmDangerCount, 1, "red danger button appears only inside Confirm dialog");
    await captureShot(session, shotsDir, "confirm-1100-light-en");

    await setViewportAndTheme(session, 360, 740, true, "zh");
    await waitUi(session, "Delete thread confirm dialog in zh dark 360px", snap => snap.confirmText.includes("3 条评论") && snap.confirmText.includes("记录文件"));
    await captureShot(session, shotsDir, "confirm-360-dark-zh");

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await clickMatching(session, '[role="alertdialog"] button', ["Delete thread", "删除整段讨论"]);
    await waitUi(session, "thread deleted, confirm closed, navigated back, Undo toast visible", snap => snap.confirmText === "" && snap.text.includes("Deleted") && snap.toastText.includes("Thread deleted") && snap.toastText.includes("Undo"));
    await sleep(180);
    await clickMatching(session, '[data-note] button', ["Undo", "撤销"]);
    await waitUi(session, "Undo toast brings deleted thread back to Open threads", snap => snap.text.includes("Open threads") && !snap.text.includes("Deleted"));

    await dismissToasts(session);
    await clickMatching(session, '[role="dialog"] .orbit-item-link', []);
    await waitUi(session, "re-entered thread before restart delete test", snap => snap.entries === 3);
    await clickMatching(session, '.orbit-action-row button', ["More actions", "更多操作"]);
    await waitUi(session, "thread ... menu opens second time", snap => /Delete thread|删除整段讨论/.test(snap.menuText));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["Delete thread", "删除整段讨论"]);
    await waitUi(session, "confirm opens second time", snap => snap.confirmText.includes("3 comments"));
    await clickMatching(session, '[role="alertdialog"] button', ["Delete thread", "删除整段讨论"]);
    await waitUi(session, "thread deleted before restart", snap => snap.text.includes("Deleted"));

    const relaunch = await session.relaunch({ enableOrbit: false });
    assert.notEqual(relaunch.launch.pid, launch1.pid);
    const inspect2 = await session.inspectOrbit();
    assert.equal(inspect2.orbit.loaded, true);
    assert.deepEqual(inspect2.consoleErrors, [], "no console errors after restart");
    await waitOrbitReady(session);

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await openNoteAndRunCommand(session, NOTE_PATH);
    await waitUi(session, "after restart Deleted disclosure still lists deleted thread", snap => snap.open && snap.text.includes("Deleted") && !snap.text.includes("Open threads"));
    await clickMatching(session, '[role="dialog"] button', ["Deleted", "已删除"]);
    await waitUi(session, "after restart Deleted disclosure shows Restore", snap => snap.text.includes("anchor") && snap.text.includes("Restore"));
    await clickMatching(session, '[role="dialog"] button', ["Restore", "恢复"]);
    await waitUi(session, "thread restored from trash after restart", snap => snap.text.includes("Open threads") && !snap.text.includes("Deleted"));
    await clickMatching(session, '[role="dialog"] .orbit-item-link', []);
    await waitUi(session, "restored thread still has all 3 comments after restart", snap => snap.entries === 3 && snap.text.includes("anchor") && snap.text.includes("12m") && snap.text.includes("clearance"));

    const noteFinal = await session.readVaultFile(NOTE_PATH);
    assert.equal(noteFinal.sha256, noteBefore.sha256, "source note must remain byte-identical");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.allPortsClosed, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      undoRecorded,
      visualMatrix,
      cleanup,
    };
  } finally {
    if (!cleanup) {
      await session.close().catch(() => {});
    }
  }
}

if (import.meta.main) {
  const result = await runCommentDeleteAppCheck();
  console.log(JSON.stringify(result, null, 2));
}
