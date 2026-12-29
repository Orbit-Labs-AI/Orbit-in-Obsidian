import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, type CleanupProof, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Notes/Harbour.md";
const MOVED_NOTE_PATH = "Notes/Harbour-Moved.md";
const NOTE_BODY = "# Harbour Depth\n\nSynthetic harbour note for comment delete and restore verification.\n";
const ROOT_TEXT = "First harbour note about **anchor** depth";
const REPLY_TEXT = "Soundings confirmed at *12m*";
const AGENT_TEXT = "Agent checked tide tables for 12m clearance";
const LATER_REPLY_TEXT = "Late reply arriving from another device after delete";
const SECRET_AGENT_ID = "secret-agent-id-42";
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign in|log in|login)\b|成员|同事|登录/i;
const FORBIDDEN_GIT = /\bgit\b/i;
const FORBIDDEN_CONFLICT_BTNS = /Delete anyway|仍然删除|Keep it|保留这段讨论/;
const DELETE_SAYS_ZH = "所有设备上都会隐藏，文字仍保留在记录中。";
const DELETE_SAYS_EN = "Hidden on all devices. The words stay in the log.";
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
  readonly threads: number;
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
        threads: 0,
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
      threads: box.querySelectorAll('.orbit-list-line[data-kind="row"]').length,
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
  const point = await session.host.eval(async (sel: string, wanted: readonly string[], idx: number) => {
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
    let last = found.getBoundingClientRect();
    for (let frame = 0; frame < 60; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const r = found.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (last.x === r.x && last.y === r.y && found.contains(document.elementFromPoint(x, y))) return { x, y };
      last = r;
    }
    return null;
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

async function waitOrbitReady(session: OrbitAppSession): Promise<{ readonly person: string; readonly personName: string; readonly lang: string }> {
  return await session.host.eval(async () => {
    const plugin = (globalThis as any).app.plugins.plugins["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 100 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
    return {
      person: plugin.running.host.person.id,
      personName: plugin.running.host.person.name,
      lang: plugin.shell.host.language.value,
    };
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
      const btn = [...document.querySelectorAll<HTMLButtonElement>("[data-note] button")].find(button =>
        [button.textContent?.trim(), button.getAttribute("aria-label")].some(text => text === "Close" || text === "关闭")
      );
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
    await waitOrbitReady(session);

    await session.host.eval(() => localStorage.setItem("language", "zh"));
    await session.keepStored("language");
    const zhBoot = await session.relaunch({ enableOrbit: false });
    assert.notEqual(zhBoot.launch.pid, launch1.pid);
    const hostInfo = await waitOrbitReady(session);
    assert.equal(hostInfo.lang, "zh", "real Chinese restart must boot Orbit in zh");
    assert.equal(hostInfo.personName, "我", "real Chinese restart must set person name to 我");

    await setViewportAndTheme(session, 360, 740, false, "zh");
    await openNoteAndRunCommand(session, NOTE_PATH);
    await waitUi(session, "open-new dialog ready in zh 360px", snap => snap.open && snap.hasComposer);

    await focusComposer(session);
    await session.host.type(ROOT_TEXT);
    await sendModEnter(session);
    const afterRoot = await waitUi(session, "root comment posted in zh", snap => snap.entries === 1 && snap.text.includes("anchor"));
    assert.ok(afterRoot.text.includes("我"), "Chinese byline must show 我 after real Chinese restart: " + afterRoot.text);

    await focusComposer(session);
    await session.host.type(REPLY_TEXT);
    await sendModEnter(session);
    await waitUi(session, "reply posted", snap => snap.entries === 2 && snap.text.includes("12m"));

    const ids = await session.host.eval(async (person: string, agentId: string, agentText: string) => {
      const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
      const store = orbit.store;
      const threadsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.threads");
      const commentsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.comments");
      const threadRow = [...orbit.me.all(threadsCol)][0];
      const allComments = [...orbit.me.all(commentsCol)];
      const rootRow = allComments.find((c: any) => c.after === null) ?? allComments[0];
      const commentId = "comment:agentreply01";
      await store.commit({
        by: { person, agent: { id: agentId, model: "google/gemini-4-neon" } },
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
      return { threadId: threadRow.thread as string, rootId: rootRow.comment as string, rootAct: rootRow.$.made.act as string };
    }, hostInfo.person, SECRET_AGENT_ID, AGENT_TEXT);

    const withAgent = await waitUi(session, "agent reply appears", snap => snap.entries === 3 && snap.text.includes("clearance"));
    assert.match(withAgent.text, /Gemini 4 Neon/);
    assert.doesNotMatch(withAgent.text, /google\//);
    assert.equal(withAgent.text.includes(SECRET_AGENT_ID), false, "raw agent.id must never appear in UI: " + withAgent.text);
    assert.ok(/\bAgent\b|智能体/.test(withAgent.text), "agent fallback display name must appear");

    const changeElsewhere = (operation: string) => session.host.eval(async (op: string, thread: string) => {
      const { orbit } = (globalThis as any).app.plugins.plugins.orbit.running;
      const rows = orbit.part("comment").of.collections.find((one: any) => one.id === "comment.threads");
      await orbit.me.call(orbit.named(op), { thread }, { expect: orbit.me.get(rows, thread).$.revision });
    }, operation, ids.threadId);
    await changeElsewhere("comment.delete-thread");
    await waitUi(session, "a deletion outside the window removes the open thread's words", snap =>
      snap.entries === 0 && snap.text.includes("这段讨论已删除") && !snap.text.includes("anchor") && !snap.text.includes("clearance"));
    await changeElsewhere("comment.restore-thread");
    await waitUi(session, "restoring elsewhere returns all entries without reopening", snap =>
      snap.entries === 3 && snap.text.includes("anchor") && snap.text.includes("clearance"));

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
          const cleanSolo = !FORBIDDEN_SOLO.test(snap.text) && !snap.text.includes(SECRET_AGENT_ID) && !FORBIDDEN_GIT.test(snap.text);
          visualMatrix.push({ state: "thread", size, dark, lang, sideways: snap.sideways, overflowDetail: snap.overflowDetail, cleanSolo });
          assert.equal(cleanSolo, true, `forbidden word in thread/${size}/${dark ? "dark" : "light"}/${lang}: ${snap.text}`);
          assert.equal(snap.sideways, 0, `horizontal overflow in thread/${size}/${dark ? "dark" : "light"}/${lang}: ${snap.overflowDetail.join(", ")}`);
        }
      }
    }

    const dangerInHeader = await session.host.eval(() => document.querySelectorAll('.orbit-action-row [data-tone="danger"]').length);
    assert.equal(dangerInHeader, 0, "no red danger button at top of thread");

    await setViewportAndTheme(session, 1100, 800, false, "en");
    await captureShot(session, shotsDir, "thread-1100-light-en");
    await setViewportAndTheme(session, 1100, 800, true, "zh");
    await captureShot(session, shotsDir, "thread-1100-dark-zh");
    await setViewportAndTheme(session, 360, 740, false, "zh");
    await captureShot(session, shotsDir, "thread-360-light-zh");
    await setViewportAndTheme(session, 360, 740, true, "zh");
    await captureShot(session, shotsDir, "thread-360-dark-zh");

    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    const menuZh = await waitUi(session, "comment ... menu opens in zh dark 360px", snap => snap.menuText.includes("删除评论"));
    assert.equal(FORBIDDEN_SOLO.test(menuZh.menuText), false);
    await captureShot(session, shotsDir, "menu-360-dark-zh");

    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    const deletedZh = await waitUi(
      session,
      "root comment hidden, placeholder shown above reply, toast shows single log sentence + Undo",
      snap => snap.text.includes("评论已删除") && snap.text.includes("12m") && snap.toastText.includes(DELETE_SAYS_ZH) && snap.toastText.includes("撤销"),
    );
    assert.equal(deletedZh.text.includes("anchor"), false, "deleted comment text must be hidden");
    assert.equal(FORBIDDEN_GIT.test(deletedZh.toastText), false, "no Git word in delete toast: " + deletedZh.toastText);
    assert.equal(deletedZh.sideways, 0, "no overflow at 360px after delete: " + deletedZh.overflowDetail.join(", "));
    await captureShot(session, shotsDir, "deleted-toast-360-dark-zh");

    await setViewportAndTheme(session, 1100, 800, false, "en");
    const deletedEn = await waitUi(
      session,
      "deleted placeholder + toast in English light 1100px",
      snap => snap.text.includes("Comment deleted") && snap.text.includes("12m") && snap.toastText.includes(DELETE_SAYS_EN) && snap.toastText.includes("Undo"),
    );
    assert.equal(FORBIDDEN_GIT.test(deletedEn.toastText), false, "no Git word in English delete toast: " + deletedEn.toastText);
    assert.equal(deletedEn.sideways, 0);
    await captureShot(session, shotsDir, "deleted-toast-1100-light-en");

    await setViewportAndTheme(session, 360, 740, false, "zh");
    await clickMatching(session, '[data-note] button', ["撤销", "Undo"]);
    await waitUi(session, "toast Undo brings deleted comment back immediately", snap => snap.text.includes("anchor") && !snap.text.includes("评论已删除"));

    const actsAfterUndo = await readLogActs(session.vault);
    const undoRecorded = actsAfterUndo.some(a => typeof a.undoes === "string" && a.op === "comment.delete");
    assert.equal(undoRecorded, true, "clicking Undo in Toast must execute ops.undo via real Gesture");

    await dismissToasts(session);
    await hoverEntry(session, 2);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 2);
    await waitUi(session, "agent comment ... menu opens", snap => snap.menuText.includes("删除评论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    await waitUi(session, "agent comment deleted with placeholder and Undo toast", snap => !snap.text.includes("clearance") && snap.text.includes("评论已删除") && snap.toastText.includes("撤销"));
    await clickMatching(session, '[data-note] button', ["撤销", "Undo"]);
    await waitUi(session, "agent comment restored via Undo toast", snap => snap.text.includes("clearance") && !snap.text.includes("评论已删除"));

    await dismissToasts(session);
    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "menu opens for deleted-list restore walk", snap => snap.menuText.includes("删除评论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    await waitUi(session, "root deleted before opening Deleted list", snap => snap.text.includes("评论已删除"));
    await dismissToasts(session);

    await clickMatching(session, '[role="dialog"] button', ["全部讨论", "All threads"]);
    await waitUi(session, "notePage shows 已删除 disclosure", snap => snap.text.includes("已删除"));
    await clickMatching(session, '[role="dialog"] button', ["已删除", "Deleted"]);
    const trashZh360 = await waitUi(session, "已删除 expands with deleted comment and 恢复 at 360px", snap => snap.text.includes("anchor") && snap.text.includes("恢复"));
    assert.equal(trashZh360.sideways, 0, "trash overflow at 360px: " + trashZh360.overflowDetail.join(", "));
    await captureShot(session, shotsDir, "trash-360-light-zh");
    await setViewportAndTheme(session, 360, 740, true, "zh");
    await captureShot(session, shotsDir, "trash-360-dark-zh");
    await setViewportAndTheme(session, 1100, 800, false, "en");
    await waitUi(session, "Deleted disclosure in English 1100px", snap => snap.text.includes("Deleted") && snap.text.includes("Restore"));
    await captureShot(session, shotsDir, "trash-1100-light-en");

    await setViewportAndTheme(session, 360, 740, false, "zh");
    await clickMatching(session, '[role="dialog"] button', ["恢复", "Restore"]);
    await waitUi(session, "restoring from 已删除 removes Deleted section", snap => !snap.text.includes("已删除"));
    await dismissToasts(session);

    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    await waitUi(session, "back inside thread with all 3 comments", snap => snap.entries === 3 && snap.text.includes("anchor"));

    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "menu opens before concurrent reply arrival", snap => snap.menuText.includes("删除评论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    await waitUi(session, "root comment deleted before concurrent reply arrives", snap => snap.text.includes("评论已删除") && !snap.text.includes("anchor"));
    await dismissToasts(session);

    const arrive = (id: string) => session.host.eval(async (person: string, threadId: string, rootId: string, rootAct: string, replyText: string, commentId: string) => {
      const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
      const store = orbit.store;
      const threadsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.threads");
      const commentsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.comments");
      await store.commit({
        by: { person },
        via: "window",
        op: "comment.reply",
        do: [
          {
            in: commentsCol.id,
            id: commentId,
            made: true,
            seen: [],
            set: { thread: threadId, after: rootId, said: { text: replyText, names: [] }, reactions: {} },
          },
          {
            in: threadsCol.id,
            id: threadId,
            seen: [rootAct],
            set: { last: commentId },
          },
        ],
      });
    }, hostInfo.person, ids.threadId, ids.rootId, ids.rootAct, LATER_REPLY_TEXT, id);

    await arrive("comment:laterreply01");
    const late = await waitUi(session, "only the answer appears under Comment deleted",
      snap => snap.text.includes("评论已删除") && !snap.text.includes("anchor") && snap.text.includes(LATER_REPLY_TEXT));
    assert.equal(late.text.includes("曾删除这个讨论"), false);
    assert.equal(late.sideways, 0);
    await captureShot(session, shotsDir, "answer-under-deleted-360-light-zh");
    await clickMatching(session, '[data-entry] button', ["恢复", "Restore"], 0);
    await waitUi(session, "inline Restore brings comment back", snap => snap.text.includes("anchor") && !snap.text.includes("评论已删除"));
    await dismissToasts(session);

    await hoverEntry(session, 0);
    await clickMatching(session, '[data-entry] button', ["More actions", "更多操作"], 0);
    await waitUi(session, "menu opens for moved-note undo guard test", snap => snap.menuText.includes("删除评论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除评论", "Delete comment"]);
    await waitUi(session, "toast with Undo appears before moving note", snap => snap.text.includes("评论已删除") && snap.toastText.includes("撤销"));

    await session.host.eval(async (fromPath: string, toPath: string) => {
      const w = globalThis as any;
      const file = w.app.vault.getAbstractFileByPath(fromPath);
      if (!file) throw new Error("note missing before move: " + fromPath);
      await w.app.fileManager.renameFile(file, toPath);
    }, NOTE_PATH, MOVED_NOTE_PATH);
    await sleep(300);

    const actsBeforeMovedUndo = await readLogActs(session.vault);
    await clickMatching(session, '[data-note] button', ["撤销", "Undo"]);
    await waitUi(session, "Undo restores the same comment after a rename", snap => snap.text.includes("anchor") && !snap.text.includes("评论已删除"));
    const actsAfterMovedUndo = await readLogActs(session.vault);
    const movedUndo = actsAfterMovedUndo.slice(actsBeforeMovedUndo.length).some(act => act.op === "comment.delete" && typeof act.undoes === "string");
    assert.ok(movedUndo, "renaming the same shared note permits one undo");
    await captureShot(session, shotsDir, "undo-moved-360-light-zh");
    await dismissToasts(session);

    await clickMatching(session, '.orbit-action-row button', ["更多操作", "More actions"]);
    await waitUi(session, "thread ... menu opens with Delete thread", snap => snap.menuText.includes("删除整段讨论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除整段讨论", "Delete thread"]);
    await waitUi(
      session,
      "thread deleted immediately without confirm, navigated back, Undo toast visible",
      snap => snap.confirmText === "" && snap.text.includes("已删除") && snap.toastText.includes(DELETE_SAYS_ZH) && snap.toastText.includes("撤销"),
    );
    await sleep(180);
    await clickMatching(session, '[data-note] button', ["撤销", "Undo"]);
    await waitUi(session, "Undo toast brings deleted thread back to 未解决的讨论", snap => snap.threads > 0 && !snap.text.includes("已删除"));

    await dismissToasts(session);
    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    await waitUi(session, "re-entered thread before restart delete test", snap => snap.entries === 4);
    await clickMatching(session, '.orbit-action-row button', ["更多操作", "More actions"]);
    await waitUi(session, "thread ... menu opens second time", snap => snap.menuText.includes("删除整段讨论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除整段讨论", "Delete thread"]);
    await waitUi(session, "thread deleted before restart without confirm", snap => snap.confirmText === "" && snap.text.includes("已删除"));

    const relaunch = await session.relaunch({ enableOrbit: false });
    assert.notEqual(relaunch.launch.pid, zhBoot.launch.pid);
    const inspect2 = await session.inspectOrbit();
    assert.equal(inspect2.orbit.loaded, true);
    assert.deepEqual(inspect2.consoleErrors, [], "no console errors after restart");
    await waitOrbitReady(session);

    await setViewportAndTheme(session, 360, 740, false, "zh");
    await openNoteAndRunCommand(session, MOVED_NOTE_PATH);
    await waitUi(session, "after restart 已删除 still lists deleted thread", snap => snap.open && snap.text.includes("已删除") && snap.threads === 0);
    await waitUi(session, "Deleted stays open as left before restarting", snap => snap.text.includes("anchor") && snap.text.includes("恢复"));
    await clickMatching(session, '[role="dialog"] button', ["恢复", "Restore"]);
    await waitUi(session, "thread restored from trash after restart", snap => snap.threads > 0 && !snap.text.includes("已删除"));
    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    await waitUi(session, "restored thread still has all 4 comments after restart", snap => snap.entries === 4 && snap.text.includes("anchor") && snap.text.includes("12m") && snap.text.includes("clearance"));

    await clickMatching(session, '.orbit-action-row button', ["更多操作", "More actions"]);
    await waitUi(session, "thread menu", snap => snap.menuText.includes("删除整段讨论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除整段讨论", "Delete thread"]);
    await waitUi(session, "thread hidden before offline answer", snap => snap.text.includes("已删除") && snap.threads === 0);
    await arrive("comment:laterreply02");
    await waitUi(session, "new comment brings the thread back", snap => snap.threads > 0 && !snap.text.includes("已删除"));
    const beforeUndo = await readLogActs(session.vault);
    await clickMatching(session, '[data-note] button', ["撤销", "Undo"]);
    await dismissToasts(session);
    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    await waitUi(session, "the returned reply stays without a deletion notice", snap => snap.entries === 5 && !snap.text.includes("因之后的修改而保留"));
    const undone = (await readLogActs(session.vault)).slice(beforeUndo.length);
    assert.ok(undone.some(act => act.op === "comment.delete-thread" && typeof act.undoes === "string"), JSON.stringify(undone.map(({ op, undoes }) => ({ op, undoes }))));
    await clickMatching(session, '.orbit-action-row button', ["更多操作", "More actions"]);
    await waitUi(session, "thread menu after undo", snap => snap.menuText.includes("删除整段讨论"));
    await clickMatching(session, '[role="menu"] [role="menuitem"]', ["删除整段讨论", "Delete thread"]);
    await waitUi(session, "hidden again before another reply", snap => snap.text.includes("已删除") && snap.threads === 0);
    await arrive("comment:laterreply03");
    await waitUi(session, "another reply returns the thread", snap => snap.threads > 0 && !snap.text.includes("已删除"));
    await dismissToasts(session);
    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    const shown = await waitUi(session, "exactly one KeptAfterDelete line above the whole thread", snap =>
      snap.entries === 6 && snap.text.includes("anchor") && snap.text.includes("因之后的修改而保留"));
    assert.equal(shown.text.split("因之后的修改而保留").length, 2);
    assert.equal(FORBIDDEN_CONFLICT_BTNS.test(shown.text), false);
    assert.equal(shown.sideways, 0, shown.overflowDetail.join(", "));
    await captureShot(session, shotsDir, "reopened-360-light-zh");
    await setViewportAndTheme(session, 360, 740, true, "zh");
    await captureShot(session, shotsDir, "reopened-360-dark-zh");
    await setViewportAndTheme(session, 1100, 800, false, "en");
    await waitUi(session, "explanation in English", snap => snap.text.includes("kept because of a later change"));
    await captureShot(session, shotsDir, "reopened-1100-light-en");

    await dismissToasts(session);
    await waitUi(session, "no stale Undo from the previous deletion", snap => !snap.toastText.includes("Undo"));
    await clickMatching(session, ".orbit-kept-after-delete button", ["Delete"]);
    await waitUi(session, "one press hides the returned thread and offers Undo", snap => snap.confirmText === "" && snap.entries === 0 && snap.toastText.includes("Undo") && snap.text.includes("Deleted 1"));
    await clickMatching(session, '[data-note] button', ["Undo"]);
    await waitUi(session, "Undo restores returned thread from notice", snap => snap.threads > 0);
    await clickMatching(session, '[role="dialog"] .orbit-list-line[data-kind="row"]', []);
    await waitUi(session, "Undo preserves every reply and the earlier deletion", snap => snap.entries === 6 && snap.text.includes("kept because of a later change"));
    const noteFinal = await session.readVaultFile(MOVED_NOTE_PATH);
    assert.equal(noteFinal.sha256, noteBefore.sha256, "source note must remain byte-identical");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.allPortsClosed, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      zhBootLang: hostInfo.lang,
      zhPersonName: hostInfo.personName,
      undoRecorded,
      movedUndo,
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
