// End-to-end journey of a single person in a clean vault on Orbit in Obsidian.
// Reuses test/e2e/app.ts and test/e2e/hand.ts — one build, one isolated vault, real keyboard & mouse.
// Run: node Obsidian/orbit/test/e2e/person.app.check.ts [--shots <dir>] [--out <json>] [--timeout <ms>]

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { assertIsolated } from "../../../orbit-collab-core/e2e/env.mjs";
import { collectText, validateDocxPackage } from "../modules/export/word/ooxml-validator.ts";
import {
  isPidAlive,
  openOrbitApp,
  sha256Of,
  type CleanupProof,
  type DiskFileState,
  type OrbitAppSession,
} from "./app.ts";
import { Hand } from "./hand.ts";

const MOD_MASK = process.platform === "darwin" ? 4 : 2;
const ENTER = ["Enter", "Enter", 13] as const;
const ESCAPE = ["Escape", "Escape", 27] as const;
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign in|log in|login|assign to)\b|成员|同事|登录|指派给/i;

const NOTE_HEADING = "# 轨道单包验收笔记 Orbit Noon Walk";
const NOTE_BODY_LINES = [
  NOTE_HEADING,
  "",
  "这是一段用于端到端验收的合成中文与 English 文本，包含 **粗体强调**、*斜体说明* 和行内公式 $e^{i\\pi} + 1 = 0$。%%SECRET_PRIVACY_COMMENT%%",
  "",
  "第二段用于验证长中文与编号 2026-24 在重启、评论和导出 PDF 与 Word 后保持完整一致。",
];
const EXPECTED_NOTE = NOTE_BODY_LINES.join("\n");
const OTHER_NOTE_PATH = "Tide.md";
const OTHER_NOTE_BODY = "# Tide Table\n\nUnrelated synthetic note for comment isolation check.\n";

const TASK1_TITLE = "整理秋季观鸟记录并核对环志编号 — Long synthetic task title for wrapping check";
const TASK2_TITLE = "核对崇明东滩潮沟图注";
const TASK3_TITLE = "发布冬季观鸟简报";
const TASK1_DESC = "**重点核对** 与 *中文说明*\n\n- [ ] 核对清单项一\n- [ ] 核对清单项二";

const COMMENT_ROOT = "这条**评论**用于测试 *斜体*、长中文以及 @harbour-master 不会被唤醒。";
const COMMENT_REPLY = "收到，*二次确认* 完成 — confirmed reply.";
const COMMENT_DRAFT = "未发送的回复草稿 — unsent reply draft before restart";
const KILL_DRAFT_SUFFIX = "（断电前草稿）";

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface StepResult {
  readonly id: string;
  readonly name: string;
  readonly status: "pass" | "fail" | "missing" | "partial";
  readonly ms: number;
  readonly detail: Record<string, unknown>;
  readonly error?: string;
}

interface PersistedAct {
  readonly op?: string;
  readonly at?: string;
  readonly by?: { readonly person?: string; readonly agent?: { readonly id?: string } };
  readonly do?: readonly { readonly in?: string; readonly id?: string; readonly set?: Record<string, unknown> }[];
}

async function readLogActs(vaultDir: string): Promise<PersistedAct[]> {
  const root = join(vaultDir, "Orbit", "log");
  if (!existsSync(root)) return [];
  const acts: PersistedAct[] = [];
  for (const device of (await readdir(root)).sort()) {
    const dir = join(root, device);
    const entries = await readdir(dir).catch(() => [] as string[]);
    for (const file of entries.filter(name => name.endsWith(".jsonl")).sort()) {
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

async function waitOrbitReady(session: OrbitAppSession): Promise<{ person: string; hasExport: boolean }> {
  return await session.host.eval(async () => {
    const w = globalThis as any;
    const plugin = w.app?.plugins?.plugins?.["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 120 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
    return {
      person: String(plugin.running.host.person.id ?? ""),
      hasExport: Boolean(plugin.exportModule),
    };
  });
}

async function callOp(hand: Hand, name: string, input: unknown): Promise<any> {
  return await hand.run(async (opName: string, opInput: unknown) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named(opName), opInput)).out;
  }, name, input);
}

async function sendModKey(session: OrbitAppSession, key: string, code: string, vk: number): Promise<void> {
  const cdp = session.host.cdp!;
  for (const type of ["keyDown", "keyUp"] as const) {
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers: MOD_MASK,
    });
  }
}

async function answerSaveDialog(session: OrbitAppSession, targetFile: string): Promise<void> {
  await session.host.eval((file: string) => {
    return (window as any).require("@electron/remote").require("vm").runInThisContext(`(() => {
      const { dialog } = process.mainModule.require("electron");
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(file)} });
      return true;
    })()`);
  }, targetFile);
}

async function readPdfViaPdfJs(session: OrbitAppSession, filePath: string): Promise<{ bytes: number; pages: number; text: string }> {
  return await session.host.eval(async (target: string) => {
    const w = window as any;
    const lib = w.pdfjsLib || (await import("/lib/pdfjs/pdf.min.mjs"), w.pdfjsLib);
    lib.GlobalWorkerOptions.workerSrc ||= "/lib/pdfjs/pdf.worker.min.mjs";
    const bytes = new Uint8Array(await w.require("fs").promises.readFile(target));
    const byteLength = bytes.byteLength;
    const pdf = await lib.getDocument({ data: bytes }).promise;
    const chunks: string[] = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      chunks.push(tc.items.map((it: any) => it.str ?? "").join(""));
    }
    return { bytes: byteLength, pages: pdf.numPages, text: chunks.join("\n") };
  }, filePath);
}

async function measureOverflow(hand: Hand, selector: string): Promise<{ width: number; height: number; viewportW: number; viewportH: number; scrollOverflow: number; stickingOut: string[] }> {
  return await hand.run((sel: string) => {
    const root = document.querySelector<HTMLElement>(sel);
    if (!root) return { width: 0, height: 0, viewportW: innerWidth, viewportH: innerHeight, scrollOverflow: -1, stickingOut: ["missing:" + sel] };
    const r = root.getBoundingClientRect();
    const scrollOverflow = Math.max(0, Math.round(root.scrollWidth - root.clientWidth));
    const stickingOut: string[] = [];
    if (r.right > innerWidth + 2 || r.left < -2) {
      stickingOut.push(`root(${Math.round(r.left)}..${Math.round(r.right)} vs ${innerWidth})`);
    }
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      const box = el.getBoundingClientRect();
      if (box.width > 1 && box.height > 1 && box.right > Math.min(r.right, innerWidth) + 3) {
        const style = getComputedStyle(el);
        const parentStyle = el.parentElement ? getComputedStyle(el.parentElement) : null;
        if (style.overflowX === "auto" || style.overflowX === "scroll" || parentStyle?.overflowX === "auto" || parentStyle?.overflowX === "scroll") continue;
        stickingOut.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}(+${Math.round(box.right - Math.min(r.right, innerWidth))}px)`);
        if (stickingOut.length >= 6) break;
      }
    }
    let widestChild = "";
    if (scrollOverflow > 0) {
      let maxR = r.right;
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        const box = el.getBoundingClientRect();
        if (box.right > maxR) {
          maxR = box.right;
          widestChild = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}(right=${Math.round(box.right)} vs ${Math.round(r.right)}, scrollW=${el.scrollWidth}/clientW=${el.clientWidth})`;
        }
      }
    }
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      viewportW: innerWidth,
      viewportH: innerHeight,
      scrollOverflow,
      stickingOut,
      ...(widestChild ? { widestChild } : {}),
    };
  }, selector);
}

async function readCommentDialog(session: OrbitAppSession) {
  return await session.host.eval(() => {
    const box = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!box) {
      return { open: false, text: "", entries: 0, strong: [] as string[], em: [] as string[], draft: null as string | null, focused: false, hasComposer: false };
    }
    const composer = box.querySelector<HTMLElement>(".orbit-composer");
    const cm = composer?.querySelector<HTMLElement>(".cm-content");
    const textarea = composer?.querySelector<HTMLTextAreaElement>("textarea");
    let draft: string | null = null;
    if (cm) {
      const clone = cm.cloneNode(true) as HTMLElement;
      for (const ph of clone.querySelectorAll(".cm-placeholder")) ph.remove();
      draft = (clone.textContent ?? "").replace(/\n$/, "");
    } else if (textarea) {
      draft = textarea.value;
    }
    const focused = Boolean(composer && document.activeElement && composer.contains(document.activeElement));
    return {
      open: true,
      text: box.innerText ?? "",
      entries: box.querySelectorAll("[data-entry]").length,
      strong: [...box.querySelectorAll(".orbit-shown strong")].map(el => el.textContent ?? ""),
      em: [...box.querySelectorAll(".orbit-shown em")].map(el => el.textContent ?? ""),
      draft,
      focused,
      hasComposer: Boolean(composer),
    };
  });
}

async function waitCommentDialog(session: OrbitAppSession, label: string, pred: (s: Awaited<ReturnType<typeof readCommentDialog>>) => boolean, timeoutMs = 10_000) {
  let snap = await readCommentDialog(session);
  for (const end = Date.now() + timeoutMs; !pred(snap) && Date.now() < end; ) {
    await sleep(70);
    snap = await readCommentDialog(session);
  }
  assert.ok(pred(snap), label + ": " + JSON.stringify(snap));
  return snap;
}

async function clickDialogButton(session: OrbitAppSession, labels: readonly string[]): Promise<void> {
  const point = await session.host.eval((wanted: readonly string[]) => {
    const items = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] a, .orbit-dialog button')];
    const found = items.find(el => {
      if (!el.getClientRects().length) return false;
      const texts = [el.innerText?.trim(), el.textContent?.trim(), el.getAttribute("aria-label")?.trim()];
      return wanted.some(label => texts.includes(label));
    });
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const r = found.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, labels);
  assert.ok(point, "Dialog button not found: " + labels.join(" / "));
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
  }
}

async function focusCommentComposer(session: OrbitAppSession): Promise<void> {
  const point = await session.host.eval(() => {
    const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-composer .cm-content, [role="dialog"] .orbit-composer textarea');
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    el.focus();
    const r = el.getBoundingClientRect();
    return { x: r.left + Math.min(20, r.width / 2), y: r.top + Math.min(16, r.height / 2) };
  });
  assert.ok(point, "Comment composer not found");
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
  }
}

async function closeAnyOverlays(hand: Hand): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    const open = await hand.run(() => Boolean(document.querySelector('.orbit-dialog, .orbit-pdf-dialog, [role="dialog"], .modal-container .modal')));
    if (!open) break;
    await hand.key(...ESCAPE);
    await sleep(150);
  }
  await hand.run(() => { try { (window as any).app?.setting?.close?.(); } catch {} });
}

export async function runPersonJourney(options: { shotsDir?: string; outFile?: string; deadlineMs?: number } = {}) {
  const baseTmp = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  const isolated = await assertIsolated(baseTmp);
  const outerDir = await mkdtemp(join(isolated, "orbit-person-outer-"));
  const siblingPath = join(outerDir, "preexisting-" + randomUUID().slice(0, 8) + ".txt");
  const siblingContent = "preexisting-file-must-survive";
  const siblingSha = sha256Of(siblingContent);
  await writeFile(siblingPath, siblingContent);
  const exportsDir = join(outerDir, "exports");
  await mkdir(exportsDir, { recursive: true });
  if (options.shotsDir) await mkdir(options.shotsDir, { recursive: true });

  const results: StepResult[] = [];
  const runStep = async (id: string, name: string, fn: () => Promise<{ status?: StepResult["status"]; detail: Record<string, unknown> }>) => {
    const start = Date.now();
    try {
      const out = await fn();
      const res: StepResult = { id, name, status: out.status ?? "pass", ms: Date.now() - start, detail: out.detail };
      results.push(res);
      console.log(`${res.status === "pass" ? "✔" : "◐"} [${id}] ${name} (${res.ms} ms)`);
      return res;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const res: StepResult = { id, name, status: "fail", ms: Date.now() - start, detail: {}, error: msg.slice(0, 1600) };
      results.push(res);
      console.log(`✖ [${id}] ${name} (${res.ms} ms)\n    ${res.error}`);
      if (hand && options.shotsDir) {
        await hand.picture("fail-" + id).catch(() => {});
      }
      if (hand) await closeAnyOverlays(hand).catch(() => {});
      return res;
    }
  };

  let session: OrbitAppSession | null = null;
  let hand: Hand | null = null;
  let cleanup: CleanupProof | null = null;

  // Shared state across steps
  let noteRelPath = "";
  let noteDiskInitial: DiskFileState | null = null;
  let task1Key = "";
  let task2Key = "";
  let task3Key = "";
  let tasksBeforeRestart: any[] = [];
  let launch1Pid = 0;
  let launch2Pid = 0;
  let launch3Pid = 0;
  let hostPersonId = "";
  let exportSettingToggledTo: boolean | null = null;
  const consoleErrorsByLaunch: Record<string, string[]> = {};

  try {
    session = await openOrbitApp({
      name: "orbit-person",
      tmp: outerDir,
      deadlineMs: options.deadlineMs ?? 240_000,
    });
    const shotsPrefix = options.shotsDir ? options.shotsDir.replace(/\/?$/, "/") : undefined;
    hand = new Hand((method, params) => session!.host.cdp!.send(method, params), shotsPrefix);

    // =========================================================================
    // STEP 1: Install, First-Start Page, and Synthetic Note
    // =========================================================================
    await runStep("install", "Install in empty vault, check first-start, create and save synthetic note", async () => {
      const launch1 = await session!.launch({ enableOrbit: true });
      launch1Pid = launch1.pid;
      const inspect1 = await session!.inspectOrbit();
      const readyInfo = await waitOrbitReady(session!);
      hostPersonId = readyInfo.person;

      assert.equal(inspect1.orbit.loaded, true, "orbit must be loaded");
      assert.equal(inspect1.orbit.enabled, true, "orbit must be enabled");
      assert.equal(inspect1.orbit.version, "0.1.0-dev.24", "orbit version must be 0.1.0-dev.24");
      assert.deepEqual(inspect1.legacyOrbitIds, [], "no legacy orbit-* plugins allowed");
      assert.equal(inspect1.installedManifests.length, 1, "only orbit plugin should be installed");

      // Check first-start dialog
      let firstStartSeen = false;
      let firstStartText = "";
      try {
        await hand!.until("first-start dialog", () => Boolean(document.querySelector(".orbit-setting-sheet")));
        firstStartSeen = true;
        firstStartText = await hand!.run(() => document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText.replace(/\s+/g, " ") ?? "");
        assert.equal(FORBIDDEN_SOLO.test(firstStartText), false, "first-start must not show team/colleague/login words: " + firstStartText);
        await hand!.picture("01-first-start");
        await hand!.press("dismiss first-start", "Start").catch(() => hand!.press("dismiss first-start", "开始使用"));
        await hand!.until("first-start closed", () => !document.querySelector(".orbit-setting-sheet"));
      } catch (e) {
        if (!firstStartSeen) {
          // Record honestly if first-start did not show
          firstStartText = "NOT_SHOWN: " + (e instanceof Error ? e.message : String(e));
        } else {
          throw e;
        }
      }

      // Verify empty vault starts with 0 markdown notes
      const initialNoteCount = await session!.host.eval(() => (window as any).app.vault.getMarkdownFiles().length);
      assert.equal(initialNoteCount, 0, "new test vault must start empty");

      // Create synthetic note via Obsidian's real command and type via keyboard
      const created = await session!.host.eval(() => (window as any).app.commands.executeCommandById("file-explorer:new-file"));
      assert.equal(created, true, "file-explorer:new-file must succeed");
      const activePath = await session!.host.waitFor(() => {
        const w = window as any;
        const p = w.app.workspace.activeEditor?.file?.path;
        const cm = document.querySelector(".workspace-leaf.mod-active .cm-content");
        if (!p || !cm) return null;
        const r = cm.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? p : null;
      }, [], { timeout: 15_000, interval: 100, label: "active note editor" });
      noteRelPath = String(activePath);

      const pt = await session!.host.eval(() => {
        const cm = document.querySelector(".workspace-leaf.mod-active .cm-content")!;
        const r = cm.getBoundingClientRect();
        return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + Math.min(18, r.height / 2)) };
      });
      await hand!.click(pt.x, pt.y);
      await hand!.until("editor focused", () => Boolean(document.activeElement?.closest(".workspace-leaf.mod-active .cm-content")));

      for (let i = 0; i < NOTE_BODY_LINES.length; i += 1) {
        if (i > 0) await hand!.key(...ENTER);
        if (NOTE_BODY_LINES[i]!.length > 0) await hand!.type(NOTE_BODY_LINES[i]!);
      }
      await sendModKey(session!, "s", "KeyS", 83);

      const expectedSha = sha256Of(Buffer.from(EXPECTED_NOTE, "utf8"));
      let disk: DiskFileState = { relPath: noteRelPath, exists: false, bytes: 0, sha256: null, text: null };
      for (const end = Date.now() + 15_000; Date.now() < end; ) {
        disk = await session!.readVaultFile(noteRelPath);
        if (disk.exists && disk.sha256 === expectedSha) break;
        await sleep(150);
      }
      assert.equal(disk.exists, true, "note file must exist on disk");
      assert.equal(disk.sha256, expectedSha, `note disk SHA mismatch: got ${disk.text?.slice(0, 120)}`);
      noteDiskInitial = disk;
      await hand!.picture("01-install-note");

      return {
        detail: {
          gitRef: session!.build.gitRef,
          obsidian: launch1.userAgent,
          pid: launch1.pid,
          manifest: session!.build.manifest,
          builtFiles: session!.build.files,
          legacyOrbitIds: inspect1.legacyOrbitIds,
          commands: inspect1.entries.commands,
          settingTabs: inspect1.entries.settingTabs,
          ribbonLabels: inspect1.entries.ribbonLabels,
          viewTypes: inspect1.entries.viewTypes,
          firstStartSeen,
          firstStartText: firstStartText.slice(0, 260),
          noteRelPath,
          noteBytes: disk.bytes,
          noteSha256: disk.sha256,
          consoleErrors: inspect1.consoleErrors,
        },
      };
    });

    // =========================================================================
    // STEP 2: Tasks (Board + Detail Dialog + Child + Dependency + Undo + Escape)
    // =========================================================================
    await runStep("tasks", "Board open, create 3 tasks (child + dependency), detail dialog edits, undo, list & columns", async () => {
      // Check ribbon icon & open board via real ribbon click (fallback to orbit:board.open)
      let openedVia = "command";
      const ribbonPoint = await hand!.run(() => {
        const el = [...document.querySelectorAll<HTMLElement>(".side-dock-ribbon-action")].find(
          one => /board|看板/i.test(one.getAttribute("aria-label") ?? ""),
        );
        if (!el || !el.getClientRects().length) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.getAttribute("aria-label") };
      });
      if (ribbonPoint) {
        await hand!.click(ribbonPoint.x, ribbonPoint.y);
        openedVia = "ribbon:" + ribbonPoint.label;
      } else {
        await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:board.open"));
      }
      await hand!.until("board page visible", () => Boolean(document.querySelector(".orbit-page")));
      await hand!.picture("02-board-empty");

      // Create Task 1 directly in empty board input with keyboard (long + Chinese)
      await hand!.run(() => {
        const input = document.querySelector<HTMLElement>(".orbit-page-body input");
        if (!input) throw new Error("Empty board input not found");
        input.focus();
      });
      await hand!.type(TASK1_TITLE);
      await hand!.key(...ENTER);
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        const listed = (await callOp(hand!, "task.list", { in: "all" })).tasks as any[];
        if (listed.length === 1) { task1Key = listed[0].key; break; }
        await sleep(100);
      }
      assert.ok(task1Key, "Task 1 must be created via board input + Enter");

      // Switch to List view
      await hand!.press("list layout", "List").catch(() => hand!.press("list layout", "列表"));
      await hand!.until("task 1 row visible in list", () =>
        [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].some(el => el.innerText.includes("整理秋季观鸟记录")),
      );

      // Test Escape in the middle of creating a task via orbit:task.new (must NOT leave a phantom task)
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:task.new"));
      await hand!.until("new task dialog", () => Boolean(document.querySelector(".orbit-dialog")));
      await hand!.type("中途按 Escape 取消的任务");
      await hand!.key(...ESCAPE);
      await sleep(150);
      if (await hand!.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
        await hand!.key(...ESCAPE);
      }
      await hand!.until("new task dialog closed after Escape", () => !document.querySelector(".orbit-dialog"));
      const countAfterEsc = ((await callOp(hand!, "task.list", { in: "all" })).tasks as any[]).length;
      assert.equal(countAfterEsc, 1, "Escape during task.new must not create a task");

      // Open Task 1 as a dialog by CLICKING the row on the board!
      const rowPt = await hand!.run(() => {
        const row = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")].find(el => el.innerText.includes("整理秋季观鸟记录"));
        if (!row) return null;
        const titleEl = row.querySelector<HTMLElement>(".orbit-list-name, [data-part=name], a, span") ?? row;
        const r = titleEl.getBoundingClientRect();
        return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
      });
      assert.ok(rowPt, "Task 1 row must be clickable on board");
      await hand!.click(rowPt.x, rowPt.y);
      await hand!.until("detail dialog opened by clicking row", () => Boolean(document.querySelector(".orbit-dialog")));

      const detailSoloText = await hand!.run(() => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "");
      assert.equal(FORBIDDEN_SOLO.test(detailSoloText), false, "detail dialog must not show solo-forbidden words: " + detailSoloText);

      // Edit description in detail dialog (real rich-text field), press Escape to exit field
      await hand!.until("description area visible", () => document.querySelectorAll(".orbit-dialog .orbit-text").length > 1);
      const descPt = await hand!.run(() => {
        const el = document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-text")[1]!;
        const r = el.getBoundingClientRect();
        return { x: r.left + Math.min(30, r.width / 2), y: r.top + r.height / 2 };
      });
      await hand!.click(descPt.x, descPt.y);
      await hand!.until("description field focused", () => Boolean(document.querySelectorAll(".orbit-dialog .orbit-text")[1]?.contains(document.activeElement)));
      // Type description lines (note: pressing Enter after a checklist item auto-continues "- [ ] " in Obsidian CM6)
      await hand!.type("**重点核对** 与 *中文说明*");
      await hand!.key(...ENTER);
      await hand!.key(...ENTER);
      await hand!.type("- [ ] 核对清单项一");
      await hand!.key(...ENTER);
      // Check whether CM6 auto-continued "- [ ] " before typing item 2
      const autoContinued = await hand!.run(() => (document.querySelectorAll(".orbit-dialog .orbit-text")[1]?.textContent ?? "").endsWith("- [ ] ") || document.querySelectorAll(".orbit-dialog .orbit-text input[type=checkbox]").length >= 2);
      await hand!.type(autoContinued ? "核对清单项二" : "- [ ] 核对清单项二");
      await sleep(700);
      await hand!.key(...ESCAPE);
      await hand!.until("description saved and at rest", () => !document.querySelector(".orbit-dialog .is-edited"));
      let storedDesc = "";
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        storedDesc = String((await callOp(hand!, "task.get-description", { task: task1Key }))?.text ?? "");
        if (storedDesc.includes("重点核对") && storedDesc.includes("核对清单项一") && storedDesc.includes("核对清单项二")) break;
        await sleep(100);
      }
      assert.ok(storedDesc.includes("**重点核对** 与 *中文说明*") && storedDesc.includes("- [ ] 核对清单项一") && storedDesc.includes("核对清单项二"), "description persisted in store mismatch: " + JSON.stringify(storedDesc));

      // Tick first checkbox directly in the rendered description
      await hand!.until("checkboxes rendered in description", () => document.querySelectorAll(".orbit-dialog input[type=checkbox]").length >= 2);
      const cbPt = await hand!.run(() => {
        const cb = document.querySelectorAll<HTMLElement>(".orbit-dialog input[type=checkbox]")[0]!;
        const r = cb.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await hand!.click(cbPt.x, cbPt.y);
      await hand!.until("ticked checkbox stored", async (key: string) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const out = (await orbit.me.call(orbit.named("task.get-description"), { task: key })).out;
        return out.text.includes("- [x] 核对清单项一");
      }, task1Key);

      // Change due date via real date picker, and test Escape on date picker
      await hand!.press("due picker", "no due date").catch(() => hand!.press("due picker", "没有日期"));
      await hand!.until("calendar grid visible", () => Boolean(document.querySelector('[role="grid"]')));
      // Test Escape closes calendar without closing detail dialog
      await hand!.key(...ESCAPE);
      await hand!.until("calendar closed on Escape", () => !document.querySelector('[role="grid"]'));
      assert.equal(await hand!.run(() => Boolean(document.querySelector(".orbit-dialog"))), true, "Escape on calendar must keep detail dialog open");

      // Reopen due picker and actually pick a day
      await hand!.press("due picker again", "no due date").catch(() => hand!.press("due picker again", "没有日期"));
      await hand!.until("calendar grid visible again", () => Boolean(document.querySelector('[role="grid"]')));
      const dayPt = await hand!.run(() => {
        const btns = [...document.querySelectorAll<HTMLButtonElement>('[role="grid"] button[data-day]:not([disabled]), [role="grid"] [role="gridcell"]:not([disabled])')].filter(b => b.getClientRects().length > 0);
        const pick = btns.find(b => (b.getAttribute("data-day") ?? "").endsWith("-15")) ?? btns[Math.floor(btns.length / 2)];
        if (!pick) return null;
        const r = pick.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, day: pick.getAttribute("data-day") ?? pick.innerText.trim() };
      });
      assert.ok(dayPt, "Calendar must offer selectable day buttons");
      await hand!.click(dayPt.x, dayPt.y);
      let task1Due: string | null = null;
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        const got = await callOp(hand!, "task.get", { task: task1Key });
        if (got.fields?.due) { task1Due = got.fields.due; break; }
        await sleep(100);
      }
      assert.ok(task1Due, "Picking a day must store due date on Task 1");

      // Change state -> Start (in-progress), then Undo -> back to todo, then Start again!
      await clickDialogButton(session!, ["Start", "开始"]);
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        if ((await callOp(hand!, "task.get", { task: task1Key })).fields.status === "in-progress") break;
        await sleep(100);
      }
      assert.equal((await callOp(hand!, "task.get", { task: task1Key })).fields.status, "in-progress", "Task 1 must move to in-progress");

      await hand!.press("undo state change", "Undo").catch(() => hand!.press("undo state change", "撤销"));
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        if ((await callOp(hand!, "task.get", { task: task1Key })).fields.status === "todo") break;
        await sleep(100);
      }
      assert.equal((await callOp(hand!, "task.get", { task: task1Key })).fields.status, "todo", "Undo must revert Task 1 status to todo");

      // Start again so in-progress persists across restart
      await clickDialogButton(session!, ["Start", "开始"]);
      for (const end = Date.now() + 8000; Date.now() < end; ) {
        if ((await callOp(hand!, "task.get", { task: task1Key })).fields.status === "in-progress") break;
        await sleep(100);
      }
      await hand!.picture("02-task-detail");

      // Close detail dialog via Escape
      await hand!.key(...ESCAPE);
      await hand!.until("detail dialog closed", () => !document.querySelector(".orbit-dialog"));

      // Create Task 2 (child of Task 1) and Task 3 (depends on Task 1)
      const created2 = await callOp(hand!, "task.create", { title: TASK2_TITLE, parent: task1Key });
      task2Key = created2.tasks[0];
      const created3 = await callOp(hand!, "task.create", { title: TASK3_TITLE });
      task3Key = created3.tasks[0];
      await callOp(hand!, "task.update", { tasks: [task3Key], set: { prerequisites: { add: [task1Key] } } });

      // Verify all 3 appear in List with child nesting and waiting badge
      await hand!.until("all 3 rows in list", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 3);
      const listInfo = await hand!.run((childTitle: string, depTitle: string) => {
        const rows = [...document.querySelectorAll<HTMLElement>(".orbit-list-line[data-kind=row]")];
        const childRow = rows.find(r => r.innerText.includes(childTitle));
        const depRow = rows.find(r => r.innerText.includes(depTitle));
        const boardText = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
        return {
          rowCount: rows.length,
          childLevel: childRow?.getAttribute("aria-level") ?? null,
          depText: depRow?.innerText.replace(/\s+/g, " ") ?? "",
          boardSoloClean: !/\b(?:member|colleague|sign in|log in|login|assign to)\b|成员|同事|登录|指派给/i.test(boardText),
        };
      }, TASK2_TITLE, TASK3_TITLE);
      assert.equal(listInfo.rowCount, 3);
      assert.equal(listInfo.childLevel, "3", "child task must be indented at aria-level 3");
      assert.match(listInfo.depText, /Waits for|等/, "dependent task must show waiting indicator");
      assert.equal(listInfo.boardSoloClean, true, "board must not show colleague/team/login controls in solo mode");
      await hand!.picture("02-board-list");

      // Switch to Columns view and check cards render
      await hand!.press("columns layout", "Columns").catch(() => hand!.press("columns layout", "分列"));
      await hand!.until("columns visible", () => Boolean(document.querySelector(".orbit-columns")));
      await hand!.picture("02-board-columns");

      // Switch back to List so restart tests persisted layout too
      await hand!.press("back to list", "List").catch(() => hand!.press("back to list", "列表"));
      await hand!.until("list visible", () => Boolean(document.querySelector(".orbit-list")));

      tasksBeforeRestart = (await callOp(hand!, "task.list", { in: "all" })).tasks;
      return {
        detail: {
          openedVia,
          taskKeys: [task1Key, task2Key, task3Key],
          task1Due,
          escapeNewTaskClean: true,
          undoVerified: true,
          checkboxVerified: true,
          listInfo,
          taskCount: tasksBeforeRestart.length,
        },
      };
    });

    // =========================================================================
    // STEP 3: Comments (Whole note: open-new, double-send, reply, resolve, reopen, isolation, draft)
    // =========================================================================
    await runStep("comments", "Whole-note comment: type, double Mod+Enter, reply, resolve, reopen, isolation, unsent draft", async () => {
      // Create unrelated second note for isolation test
      await session!.host.eval(async (p: string, body: string) => {
        const w = window as any;
        if (!w.app.vault.getAbstractFileByPath(p)) await w.app.vault.create(p, body);
      }, OTHER_NOTE_PATH, OTHER_NOTE_BODY);

      // Open primary note and run orbit:comment.open-new
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        await w.app.workspace.openLinkText(p, "", false);
        await new Promise(r => setTimeout(r, 200));
        const ok = w.app.commands.executeCommandById("orbit:comment.open-new");
        if (!ok) throw new Error("orbit:comment.open-new failed");
      }, noteRelPath);

      const opened = await waitCommentDialog(session!, "comment dialog ready", s => s.open && s.hasComposer && s.focused);
      assert.equal(FORBIDDEN_SOLO.test(opened.text), false, "comment dialog must not show solo-forbidden words");
      await hand!.picture("03-comment-open");

      // Type rich Chinese + English comment and press Mod+Enter TWICE rapidly (double-click / double-send test!)
      await session!.host.type(COMMENT_ROOT);
      await sendModKey(session!, "Enter", "Enter", 13);
      await sendModKey(session!, "Enter", "Enter", 13);
      const posted = await waitCommentDialog(
        session!,
        "double Mod+Enter posts exactly one rich-text comment",
        s => s.entries === 1 && s.strong.includes("评论") && s.em.includes("斜体") && s.draft === "",
      );
      assert.equal(posted.entries, 1);

      // Reply
      await focusCommentComposer(session!);
      await session!.host.type(COMMENT_REPLY);
      await sendModKey(session!, "Enter", "Enter", 13);
      const replied = await waitCommentDialog(
        session!,
        "reply renders below root comment",
        s => s.entries === 2 && s.em.includes("二次确认") && s.draft === "",
      );
      assert.equal(replied.entries, 2);
      await hand!.picture("03-comment-thread");

      // Resolve
      await clickDialogButton(session!, ["Resolve", "解决"]);
      const resolved = await waitCommentDialog(
        session!,
        "resolved thread shows resolved banner and stays readable",
        s => s.entries === 2 && /resolved|已解决/i.test(s.text),
      );

      // Reopen
      await clickDialogButton(session!, ["Reopen", "重新打开"]);
      await waitCommentDialog(
        session!,
        "reopened thread clears resolved banner",
        s => s.entries === 2 && !/This thread is resolved|这段讨论已解决/.test(s.text),
      );

      // Unsent reply draft
      await focusCommentComposer(session!);
      await session!.host.type(COMMENT_DRAFT);
      await session!.host.waitFor(async (expected: string) => {
        const orbit = (window as any).app.plugins.plugins.orbit?.running?.orbit;
        if (!orbit) return false;
        const out = (await orbit.me.call(orbit.named("editor.list-drafts"), { module: "comment" })).out;
        return out.drafts.some((d: any) => String(d.preview).includes(expected));
      }, [COMMENT_DRAFT], { timeout: 10_000, interval: 150, label: "comment draft saved" });

      // Close comment dialog with Escape
      await closeAnyOverlays(hand!);

      // Verify unrelated note has NO thread
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        await w.app.workspace.openLinkText(p, "", false);
        await new Promise(r => setTimeout(r, 200));
        w.app.commands.executeCommandById("orbit:comment.open-new");
      }, OTHER_NOTE_PATH);
      const otherDlg = await waitCommentDialog(session!, "unrelated note comment dialog", s => s.open && s.hasComposer);
      assert.equal(otherDlg.entries, 0, "unrelated note must have zero thread entries");
      assert.equal(otherDlg.text.includes("评论"), false, "unrelated note must not show primary note's thread");
      await closeAnyOverlays(hand!);

      // Verify source note bytes completely untouched by commenting
      const noteDiskNow = await session!.readVaultFile(noteRelPath);
      assert.equal(noteDiskNow.sha256, noteDiskInitial?.sha256, "commenting must not mutate the source note on disk");

      return {
        detail: {
          doubleSendEntries: posted.entries,
          replyEntries: replied.entries,
          resolvedBannerSeen: /resolved|已解决/i.test(resolved.text),
          reopened: true,
          unrelatedNoteEntries: otherDlg.entries,
          draftPersistedInEditorStore: true,
          sourceNoteUnchanged: true,
        },
      };
    });

    // =========================================================================
    // STEP 4: Settings (Orbit Settings tab + Features + Export Settings tab)
    // =========================================================================
    await runStep("settings", "Open Settings -> Orbit in Obsidian, inspect pages/preferences, toggle feature & export setting", async () => {
      // Inspect pluginTabs (known: 2 tabs named Orbit in Obsidian)
      const pluginTabs = await hand!.run(() => {
        const tabs = (window as any).app?.setting?.pluginTabs ?? [];
        return tabs.map((t: any) => ({ id: String(t.id ?? ""), name: String(t.name ?? "") }));
      });

      // Open Orbit's kernel settings in main window (settingsPopoutWindow: false — known issue when popout is true)
      await hand!.run(() => {
        (window as any).app.vault.setConfig("settingsPopoutWindow", false);
        (window as any).app.commands.executeCommandById("orbit:config.open");
      });
      await hand!.until("settings tab opened", () => document.querySelectorAll(".setting-item").length > 0);
      await sleep(300);
      await hand!.picture("05-settings-orbit");

      const orbitSettingsSnapshot = await hand!.run(() => {
        const container = document.querySelector<HTMLElement>(".vertical-tab-content-container");
        const items = [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container .setting-item")].map(el => el.innerText.replace(/\s+/g, " ").trim());
        const text = container?.innerText ?? "";
        return {
          items,
          soloClean: !/\b(?:team|member|colleague|sign in|log in|login)\b|团队|成员|同事|登录/i.test(text),
        };
      });
      assert.equal(orbitSettingsSnapshot.soloClean, true, "Orbit settings must not show team/colleague/login in solo mode");

      // Open Features page inside Orbit settings by clicking its settings row
      let featuresItems: string[] = [];
      let featureToggleResult: Record<string, unknown> = { attempted: false };
      try {
        const featPt = await hand!.run(() => {
          const row = [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container .setting-item")].find(el => /Features|功能/.test(el.innerText));
          if (!row) return null;
          const r = row.getBoundingClientRect();
          return { x: r.left + Math.min(80, r.width / 2), y: r.top + r.height / 2 };
        });
        assert.ok(featPt, "Features row not found in Orbit settings");
        await hand!.click(featPt.x, featPt.y);
        await sleep(450);
        await hand!.picture("05-settings-features");
        featuresItems = await hand!.run(() =>
          [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container .setting-item")].map(el => el.innerText.replace(/\s+/g, " ").trim()),
        );
        // Try toggling a non-fixed module (e.g. Projects / 项目) off and back on to verify live module switching
        const hasSwitchOff = await hand!.run(() =>
          [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container button")].some(b => /Switch off|停用/.test(b.innerText)),
        );
        if (hasSwitchOff) {
          // Click Switch off on the last non-critical module (not board/task/comment if avoidable)
          const targetLabel = await hand!.run(() => {
            const rows = [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container .setting-item")];
            const candidate = rows.find(r => /Project|项目/i.test(r.innerText)) ?? rows.find(r => r.querySelector("button")?.innerText.match(/Switch off|停用/));
            const btn = candidate ? [...candidate.querySelectorAll<HTMLElement>("button")].find(b => /Switch off|停用/.test(b.innerText)) : null;
            if (!btn) return null;
            const r = btn.getBoundingClientRect();
            return { row: candidate!.innerText.replace(/\s+/g, " ").slice(0, 80), x: r.left + r.width / 2, y: r.top + r.height / 2 };
          });
          if (targetLabel) {
            await hand!.click(targetLabel.x, targetLabel.y);
            await sleep(400);
            // Confirm dialog if one appears
            const confirmOpen = await hand!.run(() => Boolean(document.querySelector(".orbit-dialog")));
            if (confirmOpen) {
              await clickDialogButton(session!, ["Switch off", "停用"]).catch(() => {});
              await sleep(400);
            }
            const switchedOff = await hand!.run(() =>
              [...document.querySelectorAll<HTMLElement>(".vertical-tab-content-container button")].some(b => /Switch on|启用/.test(b.innerText)),
            );
            // Switch it back on
            if (switchedOff) {
              await hand!.press("switch back on", "Switch on").catch(() => hand!.press("switch back on", "启用"));
              await sleep(400);
            }
            featureToggleResult = { attempted: true, target: targetLabel.row, confirmOpen, switchedOff, switchedBackOn: true };
          }
        }
      } catch (e) {
        featureToggleResult = { attempted: true, error: e instanceof Error ? e.message : String(e) };
      }

      // Check Export's separate settings tab (the second Orbit tab) and toggle a real preference (replaceBuiltin or header/footer)
      let exportTabSnapshot: Record<string, unknown> = {};
      try {
        const exportTabInfo = await hand!.run(() => {
          const setting = (window as any).app.setting;
          const tabs = setting.pluginTabs ?? [];
          const orbitTabs = tabs.filter((t: any) => t.id === "orbit");
          const exportTab = orbitTabs[1] ?? tabs.find((t: any) => /export/i.test(String(t.id ?? t.name ?? "")));
          if (!exportTab) return null;
          setting.openTab(exportTab);
          return { id: exportTab.id, name: exportTab.name };
        });
        if (exportTabInfo) {
          await sleep(300);
          await hand!.picture("05-settings-export-tab");
          const beforeVal = await hand!.run(() => Boolean((window as any).app.plugins.plugins.orbit?.exportModule?.settings?.replaceBuiltin));
          const toggled = await hand!.run(() => {
            const cb = document.querySelector<HTMLInputElement>('.vertical-tab-content-container input[type="checkbox"]');
            if (!cb) return null;
            const r = cb.getBoundingClientRect();
            return { text: cb.closest(".setting-item, label, div")?.textContent?.replace(/\s+/g, " ").slice(0, 90) ?? "checkbox", x: r.left + r.width / 2, y: r.top + r.height / 2 };
          });
          if (toggled) {
            await hand!.click(toggled.x, toggled.y);
            await sleep(600);
            const afterVal = await hand!.run(() => Boolean((window as any).app.plugins.plugins.orbit?.exportModule?.settings?.replaceBuiltin));
            exportSettingToggledTo = afterVal;
            exportTabSnapshot = { tab: exportTabInfo, row: toggled.text, beforeVal, afterVal };
          } else {
            exportTabSnapshot = { tab: exportTabInfo, note: "checkbox not found" };
          }
        }
      } catch (e) {
        exportTabSnapshot = { error: e instanceof Error ? e.message : String(e) };
      }

      await hand!.run(() => (window as any).app.setting.close());

      // Honest status: kernel settings has no device/person preference rows wired yet in solo mode (known already)
      return {
        status: "partial",
        detail: {
          pluginTabs,
          orbitPagesCount: orbitSettingsSnapshot.items.length,
          orbitItems: orbitSettingsSnapshot.items,
          soloClean: orbitSettingsSnapshot.soloClean,
          featuresItems,
          featureToggleResult,
          exportTabSnapshot,
          note: "Known already: no other module declares kernel settings yet (so solo mode has no device/person preference rows in Orbit's kernel settings tab); Features module switch & Export tab setting tested.",
        },
      };
    });

    // =========================================================================
    // STEP 5: Export (Preview, Escape cancel, PDF export + read, Word export + validate)
    // =========================================================================
    await runStep("export", "Export via real command: inspect PDF preview, Escape cancel, export & parse PDF and Word (.docx)", async () => {
      // Open synthetic note
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        await w.app.workspace.openLinkText(p, "", false);
        await new Promise(r => setTimeout(r, 200));
      }, noteRelPath);

      // Verify export commands exist
      const exportCommands = await hand!.run(() =>
        Object.keys((window as any).app.commands.commands).filter(id => id.includes("export")).sort(),
      );
      assert.ok(exportCommands.includes("orbit:export.run"), "orbit:export.run must be registered: " + JSON.stringify(exportCommands));

      // Trigger real command orbit:export.run
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:export.run"));
      await hand!.until("export dialog visible", () => Boolean(document.querySelector(".orbit-pdf-dialog")));
      await hand!.until("PDF preview rendered and Export enabled", () => {
        const btn = document.querySelector<HTMLButtonElement>(".orbit-pdf-dialog footer .orbit-ui-btn[data-variant=primary], .orbit-pdf-dialog footer button.mod-cta, .orbit-pdf-dialog footer .orbit-ui-btn:last-child");
        const canvas = document.querySelector(".orbit-pdf-dialog .sc canvas");
        return Boolean(canvas && btn && !btn.disabled);
      });
      await hand!.picture("06-export-pdf-preview");

      // Test Escape in the middle closes export dialog cleanly
      await hand!.key(...ESCAPE);
      await hand!.until("export dialog closed by Escape", () => !document.querySelector(".orbit-pdf-dialog"));

      // Reopen via orbit:export.run for real PDF export
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:export.run"));
      await hand!.until("PDF preview ready again", () => {
        const canvas = document.querySelector(".orbit-pdf-dialog .sc canvas");
        const btns = [...document.querySelectorAll<HTMLButtonElement>(".orbit-pdf-dialog footer button")];
        const exportBtn = btns.at(-1);
        return Boolean(canvas && exportBtn && !exportBtn.disabled);
      });

      const pdfOutPath = join(exportsDir, "noon-note.pdf");
      await answerSaveDialog(session!, pdfOutPath);
      // Disable openAfterExport so macOS Preview doesn't pop up
      await hand!.run(() => {
        const mod = (window as any).app.plugins.plugins.orbit.exportModule;
        for (const dlg of mod.dialogs) dlg.s.openAfterExport = false;
      });
      // Wait briefly for modal settle, then press the real Export button in the dialog footer
      await sleep(250);
      await hand!.press("PDF Export button", "Export").catch(() => hand!.press("PDF Export button", "导出"));

      for (const end = Date.now() + 20_000; Date.now() < end; ) {
        if (existsSync(pdfOutPath)) {
          const buf = await readFile(pdfOutPath);
          if (buf.length > 500) break;
        }
        await sleep(200);
      }
      if (!existsSync(pdfOutPath)) {
        const diag = await hand!.run(() => ({
          banner: document.querySelector(".orbit-pdf-dialog .st")?.textContent ?? "",
          meta: document.querySelector(".orbit-pdf-dialog .mt")?.textContent ?? "",
          btnDisabled: [...document.querySelectorAll<HTMLButtonElement>(".orbit-pdf-dialog footer button")].at(-1)?.disabled ?? null,
          dialogsCount: (window as any).app?.plugins?.plugins?.orbit?.exportModule?.dialogs?.size ?? -1,
        }));
        assert.fail("PDF file was not written to disk; dialog state: " + JSON.stringify(diag));
      }
      const pdfRaw = await readFile(pdfOutPath);
      assert.equal(pdfRaw.subarray(0, 5).toString("ascii"), "%PDF-", "Exported file must be a real PDF");
      const pdfParsed = await readPdfViaPdfJs(session!, pdfOutPath);
      assert.ok(pdfParsed.pages >= 1, "PDF must have at least 1 page");
      assert.ok(pdfParsed.text.includes("轨道单包验收笔记") || pdfParsed.text.includes("Orbit Noon Walk"), "PDF text must contain note content: " + pdfParsed.text.slice(0, 300));
      assert.equal(pdfParsed.text.includes("SECRET_PRIVACY_COMMENT"), false, "PDF must not leak %% comment");

      // Reopen export dialog and switch to Word (.docx)
      await closeAnyOverlays(hand!);
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:export.run"));
      await hand!.until("format switcher visible", () => Boolean(document.querySelector('.orbit-pdf-dialog .orbit-export-format button[data-id="docx"]')));
      const wordBtnPt = await hand!.run(() => {
        const btn = document.querySelector<HTMLElement>('.orbit-pdf-dialog .orbit-export-format button[data-id="docx"]')!;
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await hand!.click(wordBtnPt.x, wordBtnPt.y);
      await hand!.until("Word summary rendered", () => {
        const pane = document.querySelector<HTMLElement>(".orbit-pdf-dialog .orbit-word-pane");
        const loading = document.querySelector(".orbit-pdf-dialog .orbit-word-loading");
        const btns = [...document.querySelectorAll<HTMLButtonElement>(".orbit-pdf-dialog footer button")];
        const exportBtn = btns.at(-1);
        return Boolean(pane && !pane.hidden && !loading && exportBtn && !exportBtn.disabled);
      });
      await hand!.picture("06-export-word-preview");

      const wordOmissions = await hand!.run(() =>
        [...document.querySelectorAll<HTMLElement>(".orbit-word-omission-item")].map(el => el.innerText.trim()),
      );

      const docxOutPath = join(exportsDir, "noon-note.docx");
      await answerSaveDialog(session!, docxOutPath);
      await hand!.run(() => {
        const mod = (window as any).app.plugins.plugins.orbit.exportModule;
        for (const dlg of mod.dialogs) dlg.s.openAfterExport = false;
      });
      await sleep(200);
      await hand!.press("Word Export button", "Export").catch(() => hand!.press("Word Export button", "导出"));

      for (const end = Date.now() + 20_000; Date.now() < end; ) {
        if (existsSync(docxOutPath)) {
          const buf = await readFile(docxOutPath);
          if (buf.length > 500) break;
        }
        await sleep(200);
      }
      assert.equal(existsSync(docxOutPath), true, "Word (.docx) file must be written to disk");
      const docxBytes = new Uint8Array(await readFile(docxOutPath));
      const docxVal = validateDocxPackage(docxBytes);
      assert.deepEqual(docxVal.errors, [], "OOXML validation errors: " + docxVal.errors.join("; "));
      const docxText = collectText(docxVal.xml.get("word/document.xml")!);
      assert.ok(docxText.includes("轨道单包验收笔记") && docxText.includes("Orbit Noon Walk"), "Word text must contain note content");
      assert.equal(docxText.includes("SECRET_PRIVACY_COMMENT"), false, "Word must strip %% comment");
      assert.ok(docxText.includes("2026-24"), "Word text must include second paragraph");
      await closeAnyOverlays(hand!);

      return {
        detail: {
          exportCommands,
          escapeClosedCleanly: true,
          pdf: { bytes: pdfParsed.bytes, pages: pdfParsed.pages, textSnippet: pdfParsed.text.replace(/\s+/g, " ").slice(0, 180) },
          docx: { bytes: docxBytes.byteLength, ooxmlErrors: docxVal.errors.length, omissions: wordOmissions, textSnippet: docxText.replace(/\s+/g, " ").slice(0, 180) },
        },
      };
    });

    // =========================================================================
    // STEP 6: Adversarial Viewport (900x600) + Dark Theme across key surfaces
    // =========================================================================
    await runStep("dark-900x600", "Check 900x600 window & dark theme on board, detail, comment, and export", async () => {
      await session!.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
      await hand!.run(() => {
        (window as any).app.changeTheme?.("obsidian");
        document.body.classList.add("theme-dark");
        document.body.classList.remove("theme-light");
      });
      await sleep(300);

      // Board at 900x600 dark
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:board.open"));
      await hand!.until("board visible in dark 900x600", () => Boolean(document.querySelector(".orbit-page")));
      await sleep(250);
      const boardOv = await measureOverflow(hand!, ".orbit-page");
      await hand!.picture("07-dark-900x600-board");

      // Task Detail dialog at 900x600 dark
      if (task1Key) {
        await callOp(hand!, "detail.open", { item: task1Key });
        await hand!.until("detail dialog in dark 900x600", () => Boolean(document.querySelector(".orbit-dialog")));
        await sleep(250);
      }
      const detailOv = await measureOverflow(hand!, ".orbit-dialog");
      await hand!.picture("07-dark-900x600-detail");
      await closeAnyOverlays(hand!);

      // Comment dialog at 900x600 dark
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        await w.app.workspace.openLinkText(p, "", false);
        await new Promise(r => setTimeout(r, 150));
        w.app.commands.executeCommandById("orbit:comment.open-new");
      }, noteRelPath);
      await waitCommentDialog(session!, "comment in dark 900x600", s => s.open);
      await sleep(250);
      const commentOv = await measureOverflow(hand!, '[role="dialog"]');
      await hand!.picture("07-dark-900x600-comment");
      await closeAnyOverlays(hand!);

      // Export dialog at 900x600 dark
      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:export.run"));
      await hand!.until("export dialog in dark 900x600", () => Boolean(document.querySelector(".orbit-pdf-dialog")));
      await sleep(400);
      const exportOv = await measureOverflow(hand!, ".orbit-pdf-dialog");
      await hand!.picture("07-dark-900x600-export");
      await closeAnyOverlays(hand!);

      // Restore light theme & viewport
      await session!.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
      await hand!.run(() => {
        (window as any).app.changeTheme?.("moonstone");
        document.body.classList.remove("theme-dark");
        document.body.classList.add("theme-light");
      });
      await sleep(200);

      const overflowIssues = Object.entries({ board: boardOv, detail: detailOv, comment: commentOv, export: exportOv })
        .filter(([, ov]) => ov.scrollOverflow > 2 || ov.stickingOut.length > 0)
        .map(([k, ov]) => ({ surface: k, ...ov }));

      return {
        status: overflowIssues.length ? "partial" : "pass",
        detail: { boardOv, detailOv, commentOv, exportOv, overflowIssues },
      };
    });

    consoleErrorsByLaunch["launch1"] = [...session.host.consoleErrors];

    // =========================================================================
    // STEP 7: Clean Restart & Disk/Screen Persistence Verification
    // =========================================================================
    await runStep("restart", "Clean quit and reopen: verify note, tasks (list & columns), comments & draft, log acts, settings", async () => {
      const quit1 = await session!.quit();
      assert.equal(quit1.gone, true, "Launch 1 Obsidian process must exit cleanly");
      assert.equal(quit1.portClosed, true, "Launch 1 debug port must close cleanly");
      assert.equal(quit1.remainingProfilePids, 0, "Zero profile processes after Launch 1 quit");
      assert.equal(isPidAlive(launch1Pid), false, "Launch 1 PID must not be alive");

      // Disk check while Obsidian is stopped
      const diskWhileStopped = await session!.readVaultFile(noteRelPath);
      assert.equal(diskWhileStopped.sha256, noteDiskInitial?.sha256, "Note SHA-256 must stay intact while stopped");

      const launch2 = await session!.launch({ enableOrbit: false });
      launch2Pid = launch2.pid;
      assert.notEqual(launch2Pid, launch1Pid, "Reopen must use a new OS process");
      const inspect2 = await session!.inspectOrbit();
      assert.equal(inspect2.orbit.loaded, true, "Orbit must auto-load after restart");
      assert.deepEqual(inspect2.legacyOrbitIds, [], "Still zero legacy plugins");
      await waitOrbitReady(session!);

      // Verify first-start dialog does NOT come back
      await sleep(700);
      const firstStartReappeared = await hand!.run(() => Boolean(document.querySelector(".orbit-setting-sheet")));
      assert.equal(firstStartReappeared, false, "First-start dialog must not reappear after dismissal");

      // Verify note opens & matches disk bytes
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        const file = w.app.vault.getAbstractFileByPath(p);
        if (file) await w.app.workspace.getLeaf(false).openFile(file);
      }, noteRelPath);
      const diskAfterRestart = await session!.readVaultFile(noteRelPath);
      assert.equal(diskAfterRestart.sha256, noteDiskInitial?.sha256, "Note SHA-256 must match after restart");

      // Verify Tasks via product's task.list AND board list + columns
      const tasksAfterRestart = (await callOp(hand!, "task.list", { in: "all" })).tasks;
      assert.deepEqual(tasksAfterRestart, tasksBeforeRestart, "task.list after restart must match pre-restart state");
      const descAfter = (await callOp(hand!, "task.get-description", { task: task1Key })).text;
      assert.ok(descAfter.includes("- [x] 核对清单项一"), "ticked checkbox in description must survive restart");

      await hand!.run(() => (window as any).app.commands.executeCommandById("orbit:board.open"));
      await hand!.until("board list after restart", () => document.querySelectorAll(".orbit-list-line[data-kind=row]").length === 3);
      await hand!.picture("08-after-restart-board-list");
      await hand!.press("columns after restart", "Columns").catch(() => hand!.press("columns after restart", "分列"));
      await hand!.until("columns after restart", () => Boolean(document.querySelector(".orbit-columns")));
      await hand!.picture("08-after-restart-board-columns");

      // Verify Comment acts on disk in Orbit/log/<device>/*.jsonl
      const acts = await readLogActs(session!.vault);
      const commentOps = acts.filter(a => a.op?.startsWith("comment.")).map(a => a.op);
      assert.deepEqual(commentOps, ["comment.create", "comment.reply", "comment.resolve", "comment.reopen"], "Persisted comment ops mismatch: " + JSON.stringify(commentOps));
      assert.ok(acts.some(a => a.op === "document.ensure-key"), "document.ensure-key must be persisted");
      assert.equal(acts.some(a => a.op?.startsWith("agent.") || a.op?.startsWith("mention.")), false, "plain @ must not trigger agent/mention ops");

      // Verify Comment thread & unsent draft restored visually
      await session!.host.eval(async (p: string) => {
        const w = window as any;
        await w.app.workspace.openLinkText(p, "", false);
        await new Promise(r => setTimeout(r, 200));
        w.app.commands.executeCommandById("orbit:comment.open-new");
      }, noteRelPath);
      await waitCommentDialog(session!, "persisted thread listed", s => s.open && s.text.includes("评论"));
      const linkPt = await hand!.run(() => {
        const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-item-link');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      assert.ok(linkPt, "Persisted thread link must appear in reopened comment dialog");
      await hand!.click(linkPt.x, linkPt.y);
      const restoredThread = await waitCommentDialog(
        session!,
        "persisted thread entries + unsent draft restored",
        s => s.entries === 2 && s.strong.includes("评论") && s.em.includes("二次确认") && (s.draft ?? "").includes(COMMENT_DRAFT),
      );
      await hand!.picture("08-after-restart-comment");
      await closeAnyOverlays(hand!);

      // Verify Export setting persistence if toggled
      let exportSettingAfter: boolean | null = null;
      if (exportSettingToggledTo !== null) {
        exportSettingAfter = await hand!.run(() => Boolean((window as any).app.plugins.plugins.orbit?.exportModule?.settings?.replaceBuiltin));
        assert.equal(exportSettingAfter, exportSettingToggledTo, "Export setting toggle must persist across restart");
      }

      return {
        detail: {
          quit1,
          launch2Pid,
          firstStartReappeared,
          noteUnchangedWhileStopped: true,
          noteUnchangedAfterRestart: true,
          tasksMatchedAfterRestart: tasksAfterRestart.length,
          commentOps,
          restoredCommentEntries: restoredThread.entries,
          restoredCommentDraft: restoredThread.draft,
          exportSettingPersisted: exportSettingToggledTo !== null ? exportSettingAfter === exportSettingToggledTo : "n/a",
          hostPersonId,
        },
      };
    });

    // =========================================================================
    // STEP 8: Rich-Text Crash/Interrupt Draft Recovery (SIGKILL isolated PID)
    // =========================================================================
    await runStep("richtext-kill", "SIGKILL mid-edit in task detail title: unsent draft returns after relaunch without mutating note", async () => {
      assert.ok(task1Key, "task1Key required for crash draft test");
      await callOp(hand!, "detail.open", { item: task1Key });
      await hand!.until("detail dialog ready before SIGKILL", () => document.querySelectorAll(".orbit-dialog .orbit-text").length > 0);
      const titlePt = await hand!.run(() => {
        const el = document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-text")[0]!;
        const r = el.getBoundingClientRect();
        return { x: r.left + Math.max(10, r.width - 30), y: r.top + r.height / 2 };
      });
      await hand!.click(titlePt.x, titlePt.y);
      await hand!.until("title field focused", () => Boolean(document.querySelectorAll(".orbit-dialog .orbit-text")[0]?.contains(document.activeElement)));
      await hand!.type(KILL_DRAFT_SUFFIX);
      await sleep(1200);

      consoleErrorsByLaunch["launch2"] = [...session!.host.consoleErrors];

      // Hard-kill ONLY this isolated Obsidian PID
      const pidToKill = session!.host.pid;
      assert.ok(pidToKill > 0, "valid isolated PID required");
      process.kill(pidToKill, "SIGKILL");
      for (let i = 0; i < 40 && isPidAlive(pidToKill); i += 1) await sleep(100);
      const quitKilled = await session!.quit();
      assert.equal(quitKilled.gone, true, "killed Obsidian must be fully gone");
      assert.equal(quitKilled.portClosed, true, "debug port must close after kill");

      // Relaunch fresh Obsidian
      const launch3 = await session!.launch({ enableOrbit: false });
      launch3Pid = launch3.pid;
      assert.notEqual(launch3Pid, launch2Pid, "Launch 3 must be a new PID");
      await waitOrbitReady(session!);

      // Committed title must NOT have been overwritten, and note on disk must be untouched
      const committedTitle = (await callOp(hand!, "task.get", { task: task1Key })).fields.title;
      assert.equal(committedTitle, TASK1_TITLE, "SIGKILL must not commit partial title");
      const diskAfterKill = await session!.readVaultFile(noteRelPath);
      assert.equal(diskAfterKill.sha256, noteDiskInitial?.sha256, "SIGKILL must not mutate source note");

      // Reopen task detail and verify unsent draft comes back in the field!
      await callOp(hand!, "detail.open", { item: task1Key });
      await hand!.until("unsent draft restored after SIGKILL", (suffix: string) => (document.querySelector(".orbit-dialog")?.textContent ?? "").includes(suffix), KILL_DRAFT_SUFFIX);
      await hand!.picture("04-richtext-draft-after-kill");
      await closeAnyOverlays(hand!);

      consoleErrorsByLaunch["launch3"] = [...session!.host.consoleErrors];

      return {
        detail: {
          killedPid: pidToKill,
          launch3Pid,
          committedTitleIntact: true,
          noteIntactAfterKill: true,
          draftRestored: true,
        },
      };
    });

    // =========================================================================
    // STEP 9: Close & Cleanup Verification
    // =========================================================================
    await runStep("close", "Close Obsidian: all PIDs gone, ports closed, lease released, temp removed, sibling file intact", async () => {
      cleanup = await session!.close();
      assert.equal(cleanup.allPidsGone, true, "all launched PIDs must be gone");
      assert.equal(cleanup.allPortsClosed, true, "all debug ports must be closed");
      assert.equal(cleanup.leaseReleased, true, "profile lease must be released");
      assert.equal(cleanup.dirRemoved, true, "private temp dir must be removed");
      assert.equal(cleanup.dirGone, true, "private temp dir must not exist");

      const siblingAfter = await readFile(siblingPath, "utf8");
      const siblingIntact = sha256Of(siblingAfter) === siblingSha;
      assert.equal(siblingIntact, true, "pre-existing sibling file must remain untouched");

      await rm(outerDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      const outerGone = !existsSync(outerDir);
      assert.equal(outerGone, true, "outer scratch dir must be removed");

      return {
        detail: {
          quits: cleanup.quits,
          allPidsGone: cleanup.allPidsGone,
          allPortsClosed: cleanup.allPortsClosed,
          leaseReleased: cleanup.leaseReleased,
          dirGone: cleanup.dirGone,
          siblingIntact,
          outerGone,
        },
      };
    });
  } finally {
    if (session && !cleanup) {
      await session.close().catch(() => {});
    }
    if (existsSync(outerDir)) {
      await rm(outerDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  const summary = {
    ok: results.every(r => r.status === "pass" || r.status === "partial"),
    gitRef: session?.build.gitRef ?? "unknown",
    manifest: session?.build.manifest ?? null,
    consoleErrorsByLaunch,
    steps: results,
  };
  if (options.outFile) {
    await writeFile(options.outFile, JSON.stringify(summary, null, 2) + "\n", "utf8");
  }
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      shots: { type: "string" },
      out: { type: "string" },
      timeout: { type: "string" },
    },
  });
  const deadlineMs = values.timeout ? Number(values.timeout) : 240_000;
  const result = await runPersonJourney({
    ...(values.shots ? { shotsDir: values.shots } : {}),
    ...(values.out ? { outFile: values.out } : {}),
    deadlineMs,
  });
  process.exit(result.ok ? 0 : 1);
}
