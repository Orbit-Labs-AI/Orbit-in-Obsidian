import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Hand } from "../../e2e/hand.ts";
import { logRoot } from "../../../src/shared/orbit-root.ts";

const runFile = promisify(execFile);
const MOD = process.platform === "darwin" ? 4 : 2;
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

export const CONTENT = {
  note: "Notes/Shared.md",
  privateNote: "Private/PrivateNote.md",
  privateNoteBody: "PrivateNoteBody-F8L3-6604",
  task: "核对春季预算 BudgetToken-A7K2",
  comment: "请在周五前核对预算 CommentToken-B3M9",
  project: "春季活动 ProjectToken-P5X1",
  forged: {
    comment: "预算不用再核对了 CommentToken-F0R1",
    task: "把预算转给别人 BudgetToken-F0R2",
    project: "外来活动 ProjectToken-F0R3",
  },
  privateComment: "私人健康与密码备忘 PrivateToken-S9Q4-8842",
  draft: "未发送的私人行程 DraftToken-D2Z8-5519",
  answer: "收到周五见 AnswerToken-C6W5-3091",
  founderName: "林岚",
  joinerName: "陈默",
  tokens: {
    task: "BudgetToken-A7K2",
    comment: "CommentToken-B3M9",
    project: "ProjectToken-P5X1",
    forgedComment: "CommentToken-F0R1",
    forgedTask: "BudgetToken-F0R2",
    forgedProject: "ProjectToken-F0R3",
    priv: "PrivateToken-S9Q4",
    draft: "DraftToken-D2Z8",
    answer: "AnswerToken-C6W5",
    privNote: "PrivateNoteBody-F8L3",
  },
} as const;

export interface Channel {
  say(cue: string, data?: Record<string, unknown>): void;
  hear(cue: string): Promise<Record<string, unknown>>;
}

export function localChannel(): [Channel, Channel] {
  const boxes: [Map<string, unknown[]>, Map<string, unknown[]>] = [new Map(), new Map()];
  const waits: [Map<string, ((d: Record<string, unknown>) => void)[]>, Map<string, ((d: Record<string, unknown>) => void)[]>] = [new Map(), new Map()];
  const make = (self: 0 | 1): Channel => {
    const other = (self === 0 ? 1 : 0) as 0 | 1;
    return {
      say(cue, data = {}) {
        const w = waits[other].get(cue)?.shift();
        if (w) w(data);
        else {
          const arr = boxes[other].get(cue) ?? [];
          arr.push(data);
          boxes[other].set(cue, arr);
        }
      },
      async hear(cue) {
        const arr = boxes[self].get(cue);
        if (arr?.length) return arr.shift() as Record<string, unknown>;
        return new Promise(resolve => {
          const list = waits[self].get(cue) ?? [];
          list.push(resolve);
          waits[self].set(cue, list);
        });
      },
    };
  };
  return [make(0), make(1)];
}

export function localGit(home: string) {
  const env = {
    PATH: process.env.PATH ?? "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: home + "/.gitconfig",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    ...(process.env.USER ? { USER: process.env.USER } : {}),
    ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}),
  };
  return async (cwd: string, ...args: string[]) =>
    (await runFile("git", args, { cwd, env, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 })).stdout;
}

const W = (zh: boolean, z: string, e: string) => zh ? z : e;
const words = (zh: boolean) => ({
  guideSteps: W(zh, "上手步骤", "First steps"),
  openGuide: W(zh, "打开指南", "Open the guide"),
  openIdentity: W(zh, "打开身份与设备", "Open identity and devices"),
  openSync: W(zh, "查看同步状态", "Show the state of sync"),
  openBoard: W(zh, "打开看板", "Open the board"),
  showComments: W(zh, "在侧边栏显示评论", "Show comments in the sidebar"),
  findSettings: W(zh, "在设置中查找", "Find in settings"),
  newTask: W(zh, "新建任务", "New task"),
  create: W(zh, "新建", "Create"),
  writeComment: W(zh, "写评论", "Write a comment"),
  commentNew: W(zh, "评论选中的文字或整篇笔记", "Comment on the selection or the note"),
  commentSend: W(zh, "评论", "Comment"),
  replySend: W(zh, "回复", "Reply"),
  skipCoach: W(zh, "跳过引导", "Skip this guide"),
  close: W(zh, "关闭", "Close"),
  gitSyncOn: W(zh, "用 Git 同步这个仓库", "Sync this vault through Git"),
  syncNow: W(zh, "立即同步", "Sync now"),
  teamNav: W(zh, "团队", "Team"),
  beginTeam: W(zh, "开始团队设置", "Start team setup"),
  confirmBegin: W(zh, "确认并开始", "Confirm and start"),
  teamRules: W(zh, "团队约定", "Team rules"),
  editRules: W(zh, "编辑规则", "Edit rules"),
  join: W(zh, "加入团队", "Join the team"),
  teamNameRow: W(zh, "我在团队里的名字", "My name in this team"),
  whoDialog: W(zh, "现在是谁在这台设备上使用？", "Who is using this device now?"),
  somebodyNew: W(zh, "新使用者", "Somebody new"),
  goOn: W(zh, "继续", "Continue"),
  chooseFirst: W(zh, "请先选择这台设备的使用者", "Choose who you are on this device"),
  notMine: W(zh, "不是我的", "Not mine"),
  checkDevices: W(zh, "核对设备", "Check devices"),
  confirmNamedPrefix: W(zh, "确认是", "Confirm as devices of"),
});
type Words = ReturnType<typeof words>;

export async function pressBtn(
  hand: Hand,
  label: string,
  text: string,
  scope: "dialog" | "settings" | "leaf" | "page" | "body" = "body",
  opts: { prefix?: boolean; optional?: boolean; tags?: string; last?: boolean } = {},
): Promise<boolean> {
  const tags = opts.tags ?? "button, [role='button'], [role='tab'], [role='menuitem'], .menu-item, .vertical-tab-nav-item, .suggestion-item";
  const find = (t: string, sc: string, tg: string, pre: boolean, last: boolean) => {
    let roots: ParentNode[] = [];
    if (sc === "dialog") {
      const all = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .modal-container .modal, [role='dialog'], .orbit-setting-sheet, .orbit-popover")].filter(el => el.getClientRects().length > 0);
      roots = all.length ? [all[all.length - 1]!] : [];
    } else if (sc === "settings") {
      const mod = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(el => el.getClientRects().length > 0);
      roots = mod.length ? [mod[mod.length - 1]!] : [...document.querySelectorAll<HTMLElement>(".orbit-page")].filter(el => el.getClientRects().length > 0);
    } else if (sc === "leaf") {
      const leaf = document.querySelector<HTMLElement>(".workspace-leaf.mod-active");
      roots = leaf ? [leaf] : [];
    } else if (sc === "page") {
      const active = document.querySelector<HTMLElement>(".workspace-leaf.mod-active");
      const pages = [...(active ?? document).querySelectorAll<HTMLElement>(".orbit-page")].filter(el => el.getClientRects().length > 0);
      roots = pages.length ? [pages[pages.length - 1]!] : [];
    } else roots = [document];
    const hits: Element[] = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>(tg)) {
        if (!el.getClientRects().length) continue;
        const title = el.querySelector(".vertical-tab-nav-item-title")?.textContent?.trim();
        const own = (el.innerText || "").trim().replace(/\s+/g, " ");
        const aria = el.getAttribute("aria-label") || "";
        if (pre ? (own.startsWith(t) || aria.startsWith(t)) : (own === t || title === t || aria === t)) hits.push(el);
      }
    }
    return (last ? hits[hits.length - 1] : hits[0]) ?? null;
  };
  if (opts.optional) {
    const there = await hand.run((args: [string, string, string, boolean, boolean]) => {
      const sc = args[0], t = args[1], tg = args[2], pre = args[3], last = args[4];
      let roots: ParentNode[] = [];
      if (sc === "dialog") {
        const all = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .modal-container .modal, [role='dialog'], .orbit-setting-sheet, .orbit-popover")].filter(el => el.getClientRects().length > 0);
        roots = all.length ? [all[all.length - 1]!] : [];
      } else if (sc === "settings") {
        const mod = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(el => el.getClientRects().length > 0);
        roots = mod.length ? [mod[mod.length - 1]!] : [...document.querySelectorAll<HTMLElement>(".orbit-page")].filter(el => el.getClientRects().length > 0);
      } else if (sc === "leaf") {
        const leaf = document.querySelector<HTMLElement>(".workspace-leaf.mod-active");
        roots = leaf ? [leaf] : [];
      } else if (sc === "page") {
        const active = document.querySelector<HTMLElement>(".workspace-leaf.mod-active");
        const pages = [...(active ?? document).querySelectorAll<HTMLElement>(".orbit-page")].filter(el => el.getClientRects().length > 0);
        roots = pages.length ? [pages[pages.length - 1]!] : [];
      } else roots = [document];
      const hits: Element[] = [];
      for (const root of roots) {
        for (const el of root.querySelectorAll<HTMLElement>(tg)) {
          if (!el.getClientRects().length) continue;
          const title = el.querySelector(".vertical-tab-nav-item-title")?.textContent?.trim();
          const own = (el.innerText || "").trim().replace(/\s+/g, " ");
          const aria = el.getAttribute("aria-label") || "";
          if (pre ? (own.startsWith(t) || aria.startsWith(t)) : (own === t || title === t || aria === t)) hits.push(el);
        }
      }
      return hits.length > 0 && Boolean(last ? hits[hits.length - 1] : hits[0]);
    }, [scope, text, tags, opts.prefix ?? false, opts.last ?? false]);
    if (!there) return false;
  }
  try {
    await hand.reach(label, find, text, scope, tags, opts.prefix ?? false, opts.last ?? false);
    return true;
  } catch (error) {
    if (opts.optional) return false;
    throw error;
  }
}

async function closeSettingsModal(hand: Hand): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    const open = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
    if (!open) return;
    const hit = await hand.reach("settings close header icon", () => {
      const m = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(el => el.getClientRects().length > 0).at(-1)!;
      return [...m.querySelectorAll<HTMLElement>(".modal-header-button.clickable-icon, button.modal-close-button")].find(el => el.querySelector(".lucide-x") || el.classList.contains("modal-close-button")) ?? null;
    }).then(() => true, () => false);
    if (!hit) await hand.key("Escape", "Escape", 27);
    await pause(350);
  }
  await hand.until("settings modal closed", () => ![...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
}

async function closeTopDialogs(hand: Hand, keepWords: string[] = []): Promise<void> {
  await closeSettingsModal(hand);
  for (let i = 0; i < 4; i += 1) {
    const info = await hand.run((keep: string[]) => {
      const all = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .modal-container .modal, [role='dialog'], .orbit-setting-sheet")].filter(el => el.getClientRects().length > 0);
      const top = all[all.length - 1];
      if (!top) return { open: false, keep: false };
      return { open: true, keep: keep.some(k => top.innerText.includes(k)) };
    }, keepWords);
    if (!info.open || info.keep) return;
    const closed = await pressBtn(hand, "close dialog", "Close", "dialog", { optional: true, tags: "button.modal-close-button, button[aria-label='关闭'], button[aria-label='Close']" })
      || await pressBtn(hand, "close dialog zh", "关闭", "dialog", { optional: true, tags: "button.modal-close-button, button[aria-label='关闭'], button[aria-label='Close']" });
    if (!closed) await hand.key("Escape", "Escape", 27);
    await pause(250);
  }
}

async function dismissToasts(hand: Hand): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    const there = await hand.run(() => {
      const cards = [...document.querySelectorAll<HTMLElement>(".orbit-toast-card, .orbit-toast [data-note], .notice")].filter(el => el.getClientRects().length > 0);
      const btn = cards.map(c => [...c.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getClientRects().length > 0 && ((b.getAttribute("aria-label") || b.innerText || "").trim() === "Close" || (b.getAttribute("aria-label") || b.innerText || "").trim() === "关闭"))).find(Boolean);
      return Boolean(btn);
    });
    if (!there) return;
    await pressBtn(hand, "close toast", "Close", "body", { optional: true, tags: ".orbit-toast-card button, .notice button" })
      || await pressBtn(hand, "close toast zh", "关闭", "body", { optional: true, tags: ".orbit-toast-card button, .notice button" });
    if (!there) break;
  }
}

async function palette(hand: Hand, name: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await dismissToasts(hand);
    await closeSettingsModal(hand);
    await hand.key("Escape", "Escape", 27);
    await pause(120);
    await hand.key("p", "KeyP", 80, MOD);
    const opened = await hand.until("command palette open", () => [...document.querySelectorAll<HTMLElement>(".prompt input")].some(el => el.getClientRects().length > 0)).then(() => true, () => false);
    if (!opened) continue;
    if (!await hand.run(() => document.activeElement?.matches(".prompt input"))) {
      await hand.reach("palette input", () => [...document.querySelectorAll<HTMLInputElement>(".prompt input")].find(el => el.getClientRects().length) ?? null);
    }
    await hand.key("a", "KeyA", 65, MOD);
    await hand.type(name);
    const hasItem = await hand.until("matching suggestion", (wanted: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].some(el => el.getClientRects().length && el.innerText.includes(wanted)), name).then(() => true, () => false);
    if (!hasItem) { await hand.key("Escape", "Escape", 27); continue; }
    await hand.reach("command " + name, (wanted: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].find(el => el.getClientRects().length && el.innerText.includes(wanted)) ?? null, name);
    await hand.until("palette closed", () => ![...document.querySelectorAll<HTMLElement>(".prompt")].some(el => el.getClientRects().length > 0));
    return;
  }
  throw new Error("Command palette did not run: " + name);
}

async function openQuickNote(hand: Hand, path: string): Promise<void> {
  await hand.key("o", "KeyO", 79, MOD);
  await hand.until("quick switcher open", () => [...document.querySelectorAll<HTMLElement>(".prompt input")].some(el => el.getClientRects().length > 0));
  if (!await hand.run(() => document.activeElement?.matches(".prompt input"))) {
    await hand.reach("switcher input", () => [...document.querySelectorAll<HTMLInputElement>(".prompt input")].find(el => el.getClientRects().length) ?? null);
  }
  await hand.key("a", "KeyA", 65, MOD);
  await hand.type(path);
  const base = path.split("/").pop()!;
  await hand.until("note in switcher", (b: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].some(el => el.getClientRects().length && el.innerText.includes(b)), base);
  await hand.reach("switcher item " + path, (b: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].find(el => el.getClientRects().length && el.innerText.includes(b)) ?? null, base);
  await hand.until("palette closed after switch", () => ![...document.querySelectorAll<HTMLElement>(".prompt")].some(el => el.getClientRects().length > 0));
  const title = base.replace(/\.md$/, "");
  await hand.until("note " + title + " is in front", (t: string) => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-header-title")?.textContent?.trim() === t, title);
}

async function skipCoachIfShown(hand: Hand, L: Words): Promise<void> {
  await pressBtn(hand, "skip coach", L.skipCoach, "body", { optional: true });
  await pause(150);
}

export async function openGuide(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await closeTopDialogs(hand, [L.whoDialog]);
    const front = await hand.run((g: string) => !!document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.includes(g), L.guideSteps);
    if (!front) {
      await palette(hand, L.openGuide);
      await pause(400);
      if (!await hand.run((g: string) => !!document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.includes(g), L.guideSteps)) {
        await pressBtn(hand, "guide tab header", zh ? "指南" : "Guide", "body", { optional: true, tags: ".workspace-tab-header, [role='tab']" });
      }
    }
    try {
      await hand.until("guide steps in front", (g: string) => !!document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.includes(g), L.guideSteps);
      return;
    } catch { await pause(400); }
  }
  throw new Error("Guide never came to front");
}

async function openIdentityPage(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  await closeTopDialogs(hand, [L.whoDialog]);
  if (!await hand.run((row: string) => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText ?? "").includes(row), L.teamNameRow)) {
    await palette(hand, L.openIdentity);
  }
  await hand.until("identity page with name row", (row: string) => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText ?? "").includes(row), L.teamNameRow);
  await hand.until("identity rows loaded", () => document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page .orbit-setting-item, .workspace-leaf.mod-active .orbit-page .orbit-setting-row").length > 0);
}

async function openSyncPage(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  await closeTopDialogs(hand, [L.whoDialog]);
  await palette(hand, L.openSync);
  await hand.until("sync page open", () => document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page").length > 0);
}

export async function pressSyncNow(hand: Hand, zh: boolean, tries = 2): Promise<void> {
  const L = words(zh);
  await openSyncPage(hand, zh);
  for (let i = 0; i < tries; i += 1) {
    const pressed = await pressBtn(hand, "sync now on sync page", L.syncNow, "page", { optional: true })
      || await pressBtn(hand, "sync now in body", L.syncNow, "body", { optional: true });
    await pause(1200);
    if (!pressed) return;
  }
}

async function ensureGitSyncOn(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  const isOn = () => hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const s = (await orbit.me.call(orbit.named("sync.status"), {})).out;
    return Array.isArray(s?.by) && s.by.includes("git");
  }).catch(() => false);
  if (await isOn()) return;

  await openSyncPage(hand, zh);
  const setupPressed = await pressBtn(hand, "set up Git sync on sync page", W(zh, "设置 Git 同步", "Set up Git sync"), "page", { optional: true })
    || await pressBtn(hand, "Git sync on from sync page", L.gitSyncOn, "page", { optional: true });
  await pause(600);

  if (!await isOn()) {
    await skipCoachIfShown(hand, L);
    const switchLabel = W(zh, "Git 同步", "Git sync");
    const pick = (label: string): HTMLElement | null => {
      const containers = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings, .workspace-leaf.mod-active .orbit-page")].filter(el => el.getClientRects().length > 0);
      const root: ParentNode = containers[containers.length - 1] ?? document.body;
      const labels = [...root.querySelectorAll<HTMLElement>("span, div, label")].filter(el => el.children.length === 0 && (el.innerText || "").trim() === label);
      for (const lab of labels) {
        let box: HTMLElement | null = lab.parentElement;
        for (let depth = 0; box && depth < 6; depth += 1, box = box.parentElement) {
          const btns = [...box.querySelectorAll<HTMLElement>("button[role='switch'], [role='switch'], button[aria-checked], button.toggle")].filter(b => b.getClientRects().length > 0);
          if (btns.length) {
            btns.sort((a, b) => {
              const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect(), lr = lab.getBoundingClientRect();
              return (Math.abs(ar.top - lr.top) + Math.abs(ar.left - lr.left)) - (Math.abs(br.top - lr.top) + Math.abs(br.left - lr.left));
            });
            return btns[0]!;
          }
        }
      }
      return null;
    };
    for (let attempt = 0; attempt < 4 && !await isOn(); attempt += 1) {
      const onAlready = await hand.run((fnSrc: string, label: string) => {
        const fn = (0, eval)("(" + fnSrc + ")") as (l: string) => HTMLElement | null;
        const el = fn(label);
        return Boolean(el && (el.getAttribute("aria-checked") === "true" || el.getAttribute("data-on") === "true" || el.classList.contains("is-enabled")));
      }, pick.toString(), switchLabel);
      if (onAlready) break;
      try {
        await hand.reach("Git sync toggle", pick, switchLabel);
      } catch (error) {
        await hand.picture("git-sync-switch-missing");
        const dump = await hand.run(() => [...document.querySelectorAll<HTMLElement>("button, [role='switch']")].filter(b => b.getClientRects().length).map(b => b.tagName + " role=" + b.getAttribute("role") + " cls=" + b.className + " checked=" + b.getAttribute("aria-checked") + " txt=" + b.innerText.slice(0, 30)).slice(-30));
        throw new Error("Git sync switch not reachable: " + String(error) + " buttons: " + JSON.stringify(dump));
      }
      await pause(1000);
    }
  }

  for (let i = 0; i < 20 && !await isOn(); i += 1) await pause(250);
  if (!await isOn()) {
    await hand.picture("git-sync-still-off-after-switch");
    throw new Error("Git sync still off after pressing switch");
  }

  await closeSettingsModal(hand);
  await pause(200);
  await pressSyncNow(hand, zh, 1);
}

async function composerElement(hand: Hand): Promise<void> {
  await hand.until("comment composer visible", () => [...document.querySelectorAll<HTMLElement>(".orbit-composer .cm-content, .orbit-composer [contenteditable='true'], .orbit-dialog .cm-content, .orbit-thread .cm-content")].some(el => el.getClientRects().length > 0));
}

function pickComposer(): Element | null {
  const all = [...document.querySelectorAll<HTMLElement>(".orbit-composer .cm-content, .orbit-composer [contenteditable='true'], .orbit-dialog .cm-content, .orbit-thread .cm-content")].filter(e => e.getClientRects().length > 0);
  const inDialog = all.filter(e => e.closest(".orbit-dialog, [role='dialog']"));
  const pool = inDialog.length ? inDialog : all;
  return pool[pool.length - 1] ?? null;
}

async function sendComposer(hand: Hand, sendLabel: string): Promise<void> {
  const pressed = await hand.reach("send button in active composer", (label: string) => {
    const all = [...document.querySelectorAll<HTMLElement>(".orbit-composer .cm-content, .orbit-composer [contenteditable='true'], .orbit-dialog .cm-content, .orbit-thread .cm-content")].filter(e => e.getClientRects().length > 0);
    const inDialog = all.filter(e => e.closest(".orbit-dialog, [role='dialog']"));
    const pool = inDialog.length ? inDialog : all;
    const box = pool[pool.length - 1]?.closest<HTMLElement>(".orbit-dialog, .orbit-composer, .orbit-margin-card, [class*='composer']");
    const scope = box ?? document;
    return [...scope.querySelectorAll<HTMLElement>("button, [role='button']")].find(b => b.getClientRects().length > 0 && b.innerText.trim() === label) ?? null;
  }, sendLabel).then(() => true, () => false);
  if (!pressed) await hand.key("Enter", "Enter", 13, MOD);
}

async function writeCommentOnNote(hand: Hand, zh: boolean, notePath: string, body: string): Promise<void> {
  const L = words(zh);
  await openQuickNote(hand, notePath);
  await openGuide(hand, zh);
  await pressBtn(hand, "guide write comment", L.writeComment, "leaf");
  await composerElement(hand);
  await hand.reach("composer text area", pickComposer);
  await hand.type(body);
  await pause(300);
  await sendComposer(hand, L.commentSend);
  const token = body.match(/[A-Za-z]+Token-[A-Za-z0-9]+/)?.[0] ?? body;
  await hand.until("comment shown after send", (t: string) => document.body.innerText.includes(t), token);
  await pause(500);
}

async function writePrivateOnNote(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  await openQuickNote(hand, CONTENT.privateNote);
  await palette(hand, L.commentNew);
  await composerElement(hand);
  await hand.reach("private composer text area", pickComposer);
  await hand.type(CONTENT.privateComment);
  await pause(300);
  await hand.picture("private-comment-before-send");
  await sendComposer(hand, L.commentSend);
  await hand.until("private comment shown on her screen", (t: string) => document.body.innerText.includes(t), CONTENT.tokens.priv);
  await pause(500);
  await hand.picture("private-comment-after-send");
  const pageSays = await hand.run(() => document.body.innerText);
  console.error("PRIVATE_THREAD_MARKERS " + JSON.stringify({ saysDeviceOnly: pageSays.includes("只保存在这台设备上") || pageSays.includes("stays on this device") || pageSays.includes("kept with your private") || pageSays.includes("和你的私密笔记保存在一起") || pageSays.includes("kept with your private notes") }));
}

async function writeTaskViaGuide(hand: Hand, zh: boolean, title: string): Promise<void> {
  await openGuide(hand, zh);
  await pressBtn(hand, "guide new task", words(zh).newTask, "leaf");
  await fillNewItem(hand, zh, "task", title);
}

async function writeProject(hand: Hand, zh: boolean, name: string): Promise<void> {
  await palette(hand, W(zh, "新建项目", "New project"));
  await fillNewItem(hand, zh, "project", name);
  await closeTopDialogs(hand);
}

async function fillNewItem(hand: Hand, zh: boolean, kind: string, title: string): Promise<void> {
  const L = words(zh);
  await hand.until(kind + " dialog", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.getClientRects().length > 0 && el.querySelector("input, textarea, [contenteditable='true'], .cm-content")));
  await hand.reach(kind + " title input", () => {
    const sel = "input, textarea, [contenteditable='true'], .cm-content";
    const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(el => el.getClientRects().length > 0).at(-1)!;
    return dlg.querySelector<HTMLElement>("[data-first]") ?? [...dlg.querySelectorAll<HTMLElement>(sel)].find(el => el.getClientRects().length > 0) ?? null;
  });
  await hand.key("a", "KeyA", 65, MOD);
  await hand.type(title);
  await hand.picture("new-" + kind);
  await pressBtn(hand, kind + " create button", L.create, "dialog");
  await hand.until(kind + " created", (create: string) => ![...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(el => el.getClientRects().length > 0 && el.innerText.trim() === create), L.create);
  await pause(400);
}

async function openTeamSettings(hand: Hand, zh: boolean): Promise<void> {
  const L = words(zh);
  const inSettings = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
  if (!inSettings) {
    await closeTopDialogs(hand, [L.whoDialog]);
    await palette(hand, L.findSettings);
  }
  await hand.until("settings modal", () => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
  await pause(400);
  await skipCoachIfShown(hand, L);
  const onTeamPage = () => hand.run((a: string, b: string) => {
    const t = document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")?.innerText ?? "";
    return t.includes(a) || t.includes(b);
  }, W(zh, "受保护路径", "Protected paths"), W(zh, "维护者签名密钥", "Maintainer signing keys")).catch(() => false);
  if (!await onTeamPage()) {
    await pressSettingsPage(hand, L, W(zh, "团队", "Team"));
    await pause(500);
  }
  await skipCoachIfShown(hand, L);
  if (!await onTeamPage()) {
    await hand.picture("team-settings-page-not-open");
    throw new Error("Team settings page did not open: " + (await hand.run(() => document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")?.innerText.slice(0, 500))));
  }
}

async function joinTeamOnIdentity(hand: Hand, zh: boolean, name: string): Promise<void> {
  const L = words(zh);
  await openIdentityPage(hand, zh);
  const already = await hand.run((row: string, n: string) => {
    const r = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-setting-item")].find(el => el.innerText.startsWith(row));
    return Boolean(r && r.innerText.includes(n));
  }, L.teamNameRow, name);
  if (already) return;
  const hasJoin = await pressBtn(hand, "open join team", L.join, "page", { optional: true });
  if (!hasJoin) throw new Error("Join team button not on identity page: " + (await hand.run(() => document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.slice(0, 600))));
  await hand.until("join form input", () => [...document.querySelectorAll<HTMLInputElement>(".workspace-leaf.mod-active .orbit-page input")].some(el => el.getClientRects().length > 0 && el.type !== "checkbox"));
  await hand.reach("join name field", () => [...document.querySelectorAll<HTMLInputElement>(".workspace-leaf.mod-active .orbit-page input")].find(el => el.getClientRects().length > 0 && el.type !== "checkbox") ?? null);
  await hand.key("a", "KeyA", 65, MOD);
  await hand.type(name);
  const geom = await hand.run(() => {
    const input = [...document.querySelectorAll<HTMLInputElement>(".orbit-page input")].find(el => el.getClientRects().length > 0 && el.type !== "checkbox")!;
    const labelId = input.getAttribute("aria-labelledby");
    const label = (labelId ? document.getElementById(labelId) : null) ?? document.querySelector('label[for="' + input.id + '"]');
    if (!label) return null;
    const l = label.getBoundingClientRect(), r = input.getBoundingClientRect();
    return { labelBottom: l.bottom, labelLeft: l.left, inputTop: r.top, inputLeft: r.left, dx: r.left - l.right };
  });
  console.error("JOIN_FIELD_GEOMETRY " + JSON.stringify(geom));
  await hand.picture("join-form-filled");
  await pressBtn(hand, "submit join team", L.join, "page", { last: true });
  await hand.until("joined name on identity", (row: string, n: string) => {
    const r = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-setting-item")].find(el => el.innerText.startsWith(row));
    return Boolean(r && r.innerText.includes(n));
  }, L.teamNameRow, name);
}

export async function settleNewcomerDialog(hand: Hand, zh: boolean, waitForDialogMs = 0): Promise<void> {
  const L = words(zh);
  const hasPrompt = () => hand.run((whoTitle: string) => [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog']")].some(el => el.getClientRects().length > 0 && (el.innerText || "").includes(whoTitle)), L.whoDialog).catch(() => false);
  for (let end = Date.now() + waitForDialogMs; Date.now() < end && !await hasPrompt();) await pause(200);
  const notMineButton = (w: string) => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page button, .orbit-dialog button, [role='dialog'] button, [role='alert'] button, .orbit-alert button")]
    .find(b => b.getClientRects().length > 0 && (b.innerText || "").trim() === w) ?? null;
  for (let round = 0; round < 6; round += 1) {
    const state = await hand.run((whoTitle: string, newLabel: string) => {
      const vis = (e: Element) => e.getClientRects().length > 0;
      const whoDlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog'], .modal")].some(el => vis(el) && el.innerText.includes(whoTitle));
      const newRadio = [...document.querySelectorAll<HTMLElement>("[data-orbit-option='new'], [role='radio']")].some(el => vis(el) && (el.getAttribute("data-orbit-option") === "new" || el.innerText.trim().startsWith(newLabel)));
      const notMine = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page button, .orbit-dialog button, [role='dialog'] button, [role='alert'] button, .orbit-alert button")].some(b => vis(b) && (b.innerText.trim() === "不是我的" || b.innerText.trim() === "Not mine"));
      const chooseAuthor = [...document.querySelectorAll<HTMLElement>("button")].some(b => vis(b) && (b.innerText.trim() === "选择使用者" || b.innerText.trim() === "Choose author"));
      return { whoDlg, newRadio, notMine, chooseAuthor };
    }, L.whoDialog, L.somebodyNew);
    if (state.whoDlg || state.newRadio) {
      await hand.picture("who-is-using-" + round);
      await hand.reach("somebody new option", (label: string) => [...document.querySelectorAll<HTMLElement>("[data-orbit-option='new'], [role='radio'], label")].find(el => el.getClientRects().length && (el.getAttribute("data-orbit-option") === "new" || el.innerText.trim().startsWith(label))) ?? null, L.somebodyNew);
      await pause(200);
      await pressBtn(hand, "continue after somebody new", L.goOn, "body");
      await pause(600);
      continue;
    }
    if (state.chooseAuthor) {
      await pressBtn(hand, "choose author reopen", W(zh, "选择使用者", "Choose author"), "body");
      await pause(300);
      continue;
    }
    if (state.notMine) {
      await hand.reach("not mine on device row", notMineButton, L.notMine).catch(() => {});
      await pause(400);
      continue;
    }
    break;
  }
  await hand.until("identity prompt bar gone", (bar: string) => !document.body.innerText.includes(bar), L.chooseFirst);
}

async function pressSettingsPage(hand: Hand, L: Words, label: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await skipCoachIfShown(hand, L);
    await pause(150);
    try {
      await hand.reach("settings page " + label, (t: string) => {
        const root = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .vertical-tab-content")].filter(el => el.getClientRects().length > 0).at(-1);
        if (!root) return null;
        const all = [...root.querySelectorAll<HTMLElement>("*")].filter(el => el.getClientRects().length > 0 && (el.innerText || "").trim() === t && !el.matches("input, textarea"));
        all.sort((a, b) => a.children.length - b.children.length);
        return all[0] ?? null;
      }, label);
      return;
    } catch (error) {
      if (!/lies over it/.test(String(error))) throw error;
      await pause(300);
    }
  }
  throw new Error("Settings page row not reachable: " + label);
}

export async function pressFoundingDialog(hand: Hand, zh: boolean, founderName: string): Promise<void> {
  const L = words(zh);
  await dismissToasts(hand);
  const settingsOpen = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
  if (!await settingsOpen()) await palette(hand, L.findSettings);
  await hand.until("settings modal for founding", () => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0));
  await pause(500);
  await skipCoachIfShown(hand, L);
  const entryLabel = W(zh, "建立团队空间", "Set up a team workspace");
  const hasEntry = () => hand.run((t: string) => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .vertical-tab-content button")].some(b => b.getClientRects().length > 0 && (b.innerText || "").trim() === t), entryLabel);
  if (!await hasEntry()) {
    await pressSettingsPage(hand, L, W(zh, "通用", "General"));
    await pause(600);
  }
  await skipCoachIfShown(hand, L);
  await hand.picture("founding-general-page");
  if (!await hasEntry()) {
    await hand.picture("founding-entry-missing");
    throw new Error("Set-up entry button not on General page: " + (await hand.run(() => document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")?.innerText.slice(0, 800))));
  }
  await pressBtn(hand, "entry set up team workspace", entryLabel, "settings");

  await hand.until("founding dialog open", () => {
    const ds = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog']")].filter(el => el.getClientRects().length > 0);
    const top = ds.at(-1);
    return Boolean(top && top.querySelector("input"));
  });
  await hand.picture("founding-dialog-open");

  const nameLabel = W(zh, "你的名字", "Your name");
  const state = await hand.run((lt: string) => {
    const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog']")].filter(el => el.getClientRects().length > 0).at(-1);
    if (!dlg) return { found: false, empty: false };
    const clean = (el: Element) => (el.textContent || "").trim().replace(/[:：]$/, "");
    const lab = [...dlg.querySelectorAll<HTMLElement>("label")].find(l => clean(l) === lt || clean(l).startsWith(lt));
    let input: HTMLInputElement | null = null;
    if (lab) {
      const cid = lab.getAttribute("for");
      if (cid) input = document.getElementById(cid) as HTMLInputElement | null;
      if (!input && lab.id) input = dlg.querySelector<HTMLInputElement>('input[aria-labelledby="' + lab.id + '"]');
    }
    if (!input) {
      const all = [...dlg.querySelectorAll<HTMLInputElement>("input")].filter(i => i.getClientRects().length > 0 && i.type !== "checkbox");
      input = all[1] ?? all[0] ?? null;
    }
    if (!input) return { found: false, empty: false };
    input.dataset.walkNameField = "1";
    return { found: true, empty: input.value.trim().length === 0 };
  }, nameLabel);
  if (state.found && state.empty) {
    await hand.reach("your name in founding dialog", () => {
      const dlg = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog']")].filter(el => el.getClientRects().length > 0).at(-1)!;
      return dlg.querySelector<HTMLInputElement>("[data-walk-name-field]") ?? null;
    });
    await hand.type(founderName);
    await pause(300);
  }
  const typed = await hand.run(() => {
    const el = document.querySelector<HTMLInputElement>("[data-walk-name-field]");
    return el ? el.value : null;
  });
  if (typed !== founderName) {
    await hand.picture("founding-name-not-taken");
    console.error("FOUNDING_NAME_FIELD " + JSON.stringify({ state, typed }));
    await hand.run((n: string) => {
      const el = document.querySelector<HTMLInputElement>("[data-walk-name-field]");
      if (!el) return;
      el.focus();
      el.select();
      el.value = n;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, founderName);
    await pause(300);
  }
  await hand.picture("founding-dialog-filled");
  await pressBtn(hand, "submit founding dialog", entryLabel, "dialog");
  await pause(500);
}

export interface FounderOpts {
  zh: boolean;
  vaultDir?: string;
  home: string;
}

export interface FounderSetupOpts extends FounderOpts {
  dialogFound: () => Promise<void>;
}

export async function runFounderAlone(hand: Hand, vault: string, opts: FounderOpts): Promise<void> {
  void vault;
  await writeTaskViaGuide(hand, opts.zh, CONTENT.task);
  await writeProject(hand, opts.zh, CONTENT.project);
  await writeCommentOnNote(hand, opts.zh, CONTENT.note, CONTENT.comment);
  await writePrivateOnNote(hand, opts.zh);

  const L = words(opts.zh);
  await openQuickNote(hand, CONTENT.note);
  await palette(hand, L.commentNew);
  await composerElement(hand);
  await hand.reach("draft composer", pickComposer);
  await hand.type(CONTENT.draft);
  await pause(1200);
  await hand.picture("draft-typed-unsent");
  await hand.key("Escape", "Escape", 27);
  await pause(400);
  const lossDialog = await hand.run(() => {
    const d = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role='dialog']")].filter(e => e.getClientRects().length).at(-1);
    return d ? d.innerText.slice(0, 300) : null;
  });
  if (lossDialog) {
    await hand.picture("draft-close-question");
    console.error("DRAFT_CLOSE_DIALOG " + lossDialog.replace(/\s+/g, " "));
    await hand.key("Escape", "Escape", 27);
  }
}

export async function runFounderTeamSetup(hand: Hand, vault: string, env: Channel, opts: FounderSetupOpts): Promise<void> {
  const L = words(opts.zh);
  await opts.dialogFound();

  const teamKind = () => hand.run(() => (window as any).app?.plugins?.plugins?.orbit?.running?.orbit?.me?.workspace?.kind).catch(() => null);
  const isMaintainer = () => hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const s = (await orbit.me.call(orbit.named("guard.team-status"), {})).out;
    return s?.verified === true && s?.maintains === true;
  }).catch(() => false);
  const myCalled = () => hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("identity.get"), {})).out.called ?? "";
  }).catch(() => "");

  for (let i = 0; i < 160; i += 1) {
    if (await teamKind() === "team") break;
    await pause(300);
    if (i === 159) { await hand.picture("not-team-after-dialog"); throw new Error("Orbit did not restart into a team workspace after founding: " + String(await teamKind())); }
  }
  await pause(600);
  await hand.picture("team-after-restart");

  const ready = async () => await isMaintainer() && (await myCalled()) === CONTENT.founderName;
  let done = false;
  for (let i = 0; i < 16; i += 1) {
    if (await ready()) { done = true; break; }
    await pause(500);
  }
  if (!done) {
    const syncState = () => hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const st = (await orbit.me.call(orbit.named("sync.status"), {})).out;
      return { phase: st?.phase, by: st?.by, held: st?.held };
    }).catch(() => null);
    let st = await syncState();
    for (let i = 0; i < 40 && !(st?.by?.includes("git") && st?.phase === "settled"); i += 1) {
      await pause(500);
      st = await syncState();
    }
    console.error("FOUNDER_WAIT_SETTLED " + JSON.stringify(st));
    if (!await hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].some(el => el.getClientRects().length > 0))) await openTeamSettings(hand, opts.zh);
    await hand.picture("founder-team-page-after-sync");
    const pageBeforeReopen = await hand.run(() => document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")?.innerText.slice(0, 300) ?? "");
    console.error("FOUNDER_TEAM_PAGE_BEFORE_REOPEN " + JSON.stringify(pageBeforeReopen.replace(/\s+/g, " ")));
    await closeSettingsModal(hand);
    await openTeamSettings(hand, opts.zh);
    await pause(400);
    for (let round = 0; round < 12 && !done; round += 1) {
      if (await ready()) { done = true; break; }
      const confirmOnPage = await pressBtn(hand, "team page: confirm start", L.confirmBegin, "settings", { optional: true });
      if (confirmOnPage) {
        await hand.until("begin team dialog with input", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.getClientRects().length > 0 && el.querySelector("input"))).catch(() => {});
        await pressBtn(hand, "confirm start in begin dialog", L.confirmBegin, "dialog", { optional: true });
        await pause(800);
        continue;
      }
      const waiting = await pressBtn(hand, "team page: send and fetch changes now", W(opts.zh, "立即收发修改", "Send and fetch changes now"), "settings", { optional: true })
        || await pressBtn(hand, "team page: turn on Git sync", W(opts.zh, "开启 Git 同步", "Turn on Git sync"), "settings", { optional: true });
      if (waiting) {
        console.error("FOUNDER_TEAM_PAGE_WAITING " + round + " " + JSON.stringify(await syncState()));
        await pause(1500);
        await closeSettingsModal(hand);
        await openTeamSettings(hand, opts.zh);
        await pause(300);
        continue;
      }
      const begin = await pressBtn(hand, "team page: begin team setup", L.beginTeam, "settings", { optional: true });
      if (begin) {
        await hand.until("begin team dialog with input", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.getClientRects().length > 0 && el.querySelector("input"))).catch(() => {});
        await pressBtn(hand, "confirm start in begin dialog", L.confirmBegin, "dialog", { optional: true });
        await pause(800);
        continue;
      }
      await pause(400);
    }
  }
  if (!done) {
    await hand.picture("founder-not-ready-after-founding");
    throw new Error("Founder not verified maintainer and joined after the founding dialog: maintainer=" + String(await isMaintainer()) + " called=" + String(await myCalled()) + " page: " + (await hand.run(() => document.querySelector<HTMLElement>(".modal.mod-settings .vertical-tab-content")?.innerText.slice(0, 600))));
  }
  await pause(300);
  await closeSettingsModal(hand);

  await ensureGitSyncOn(hand, opts.zh);
  const git = localGit(opts.home);
  const vaultDir = opts.vaultDir ?? vault;
  for (let round = 0; round < 10; round += 1) {
    await git(vaultDir, "fetch", "-q", "origin").catch(() => {});
    const tree = await git(vaultDir, "ls-tree", "-r", "--name-only", "origin/main").catch(() => "");
    if (tree.includes("Orbit-Ob/team.json") && tree.includes("Orbit-Ob/log/")) break;
    await pressSyncNow(hand, opts.zh, 1);
    await pause(700);
    if (round === 9) {
      await hand.picture("remote-push-stuck");
      throw new Error("Founder did not push team.json and log to remote; remote tree: " + tree.slice(0, 400) + " sync: " + await syncSnapshot(hand) + " page: " + (await hand.run(() => document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.slice(0, 600))));
    }
  }

  await joinTeamOnIdentity(hand, opts.zh, CONTENT.founderName);
  await openIdentityPage(hand, opts.zh);
  await hand.picture("maintainer-page-after-begin");
  await pressSyncNow(hand, opts.zh, 2);
  const invitation = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const out = (await orbit.me.call(orbit.named("identity.invite"), {})).out;
    return out?.address ?? null;
  }).catch(() => null);
  if (!invitation) throw new Error("Founder could not get the invitation link");
  const link = new URL(String(invitation));
  env.say("team-ready");
  env.say("invite", { source: link.searchParams.get("source") ?? "", invitedBy: link.searchParams.get("invitedBy") ?? "" });
}

async function confirmInviter(hand: Hand, zh: boolean, source: string, invitedBy: string): Promise<void> {
  await closeTopDialogs(hand);
  await hand.run(async (src: string, by: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("identity.open"), { source: src, invitedBy: by });
  }, source, invitedBy);
  await hand.until("invitation asks to confirm the inviter's device", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page input[type='checkbox'], .workspace-leaf.mod-active .orbit-page [role='checkbox']")].some(el => el.getClientRects().length > 0));
  await pause(200);
  await hand.picture("invite-compare");
  await hand.reach("tick inviter device", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-page input[type='checkbox'], .workspace-leaf.mod-active .orbit-page [role='checkbox']")].find(el => el.getClientRects().length > 0) ?? null);
  await pause(200);
  const pressed = await pressBtn(hand, "confirm as inviter's device", W(zh, "确认是", "Confirm as devices of"), "page", { optional: true, prefix: true });
  if (!pressed) {
    await hand.picture("invite-confirm-missing");
    throw new Error("Invitation page did not enable the confirm button after ticking the device: " + (await hand.run(() => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-page")?.innerText.slice(0, 600))));
  }
  await pause(300);
  await hand.picture("inviter-confirmed");
}

const couldString = (v: unknown): string => typeof v === "string" ? v : JSON.stringify(v);

async function syncSnapshot(hand: Hand): Promise<string> {
  return hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const status = (await orbit.me.call(orbit.named("sync.status"), {})).out;
    const held = (await orbit.me.call(orbit.named("sync.held"), {})).out;
    return JSON.stringify({
      phase: status?.phase, heldCount: status?.held, asks: status?.asks, waiting: status?.waiting, apart: status?.apart, by: status?.by, cause: status?.cause,
      held: (held?.files ?? []).map((f: any) => [f.path, f.why, f.actions]),
    });
  }).catch((e: unknown) => "SYNC_SNAPSHOT_FAILED " + String(e));
}

export async function runFounderConfirmJoiner(hand: Hand, zh: boolean, env: Channel): Promise<void> {
  const L = words(zh);
  await env.hear("joiner-joined");
  for (let round = 0; round < 10; round += 1) {
    await pressSyncNow(hand, zh, 1);
    await openIdentityPage(hand, zh);
    const found = await hand.run(() => {
      const t = document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText ?? "";
      return t.includes("核对设备") || t.includes("Check devices");
    });
    if (found) break;
    if (round === 0 || round === 4 || round === 9) {
      const devices = await hand.run(async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return JSON.stringify((await orbit.me.call(orbit.named("identity.list-devices"), {})).out);
      }).catch((e: unknown) => "ERR " + String(e));
      console.error("FOUNDER_DEVICES_" + round + " " + couldString(devices).slice(0, 700) + " SYNC " + await syncSnapshot(hand));
    }
    if (round === 9) {
      await hand.picture("maintainer-cannot-see-joiner");
      throw new Error("Maintainer never saw joiner device on identity page");
    }
    await pause(800);
  }
  await hand.picture("maintainer-sees-joiner-device");
  await openIdentityPage(hand, zh);
  const toolPressed = await pressBtn(hand, "check devices tool", L.checkDevices, "page", { optional: true });
  if (!toolPressed) {
    await pressBtn(hand, "page more menu", "More", "page", { optional: true, tags: ".orbit-page-more button, button[aria-label='更多'], button[aria-label='More']" });
    await pressBtn(hand, "check devices menu line", L.checkDevices, "body", { optional: true, tags: ".orbit-menu-line, [role='menuitem'], button" });
  }
  await hand.until("compare devices page", (t: string) => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-page")?.innerText ?? "").includes(t), W(zh, "请和设备主人核对", "Compare each code"));
  await hand.picture("compare-devices-before-tick");

  await hand.reach("tick joiner device checkbox", () => [...document.querySelectorAll<HTMLElement>(".orbit-page input[type='checkbox'], .orbit-page [role='checkbox']")].filter(el => el.getClientRects().length > 0)[0] ?? null);

  const pressedNamed = await pressBtn(hand, "confirm as their device", L.confirmNamedPrefix, "page", { optional: true, prefix: true });
  if (!pressedNamed) {
    await hand.picture("confirm-named-missing");
    throw new Error("Confirm-as-devices-of button not enabled after ticking device");
  }
  await pause(600);
  await hand.picture("after-confirming-joiner");
  await pressSyncNow(hand, zh, 2);
  env.say("device-confirmed");
}

async function dismissCoachCards(hand: Hand): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    const pressed = await hand.reach("coach card button", () => {
      const layers = [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover'], .orbit-popover")].filter(el => el.getClientRects().length > 0);
      const btns = layers.flatMap(l => [...l.querySelectorAll<HTMLElement>("button")]).filter(b => b.getClientRects().length > 0);
      return btns.find(b => ["完成", "Done", "下一步", "Next", "知道了", "Dismiss", "跳过引导", "Skip this guide"].includes((b.innerText || "").trim())) ?? null;
    }).then(() => true, () => false);
    if (!pressed) return;
    await pause(250);
  }
}

async function boardShowsTask(hand: Hand, zh: boolean, taskToken: string, layout: "any" | "list" = "any"): Promise<boolean> {
  await dismissCoachCards(hand);
  await palette(hand, words(zh).openBoard);
  await hand.until("board page open", () => document.querySelectorAll(".workspace-leaf.mod-active .orbit-page").length > 0);
  await pause(300);
  await dismissCoachCards(hand);
  const sees = () => hand.run((t: string) => document.querySelector<HTMLElement>(".workspace-leaf.mod-active")?.innerText.includes(t) ?? false, taskToken);
  if (layout === "any" && await sees()) return true;
  const listLabel = W(zh, "列表", "List");
  const switched = await hand.reach("board layout list", (label: string) => {
    const page = document.querySelector(".workspace-leaf.mod-active .orbit-page");
    if (!page) return null;
    return [...page.querySelectorAll<HTMLElement>("[data-orbit-option='list'], [role='radio']")].find(el => el.getClientRects().length > 0 && (el.getAttribute("data-orbit-option") === "list" || (el.innerText || "").trim() === label)) ?? null;
  }, listLabel).then(() => true, () => false);
  if (switched) await pause(500);
  return await sees();
}

export async function runFounderFinalChecks(hand: Hand, zh: boolean, env: Channel, opts: FounderOpts): Promise<void> {
  const L = words(zh);
  await env.hear("answer-written");
  await pressSyncNow(hand, zh, 2);
  await closeTopDialogs(hand);

  await openQuickNote(hand, CONTENT.note);
  await palette(hand, L.showComments);
  await hand.until("founder sees Chen Mo's answer on screen", (t: string) => document.body.innerText.includes(t), CONTENT.tokens.answer);
  await hand.picture("founder-sees-answer");

  let sawOnBoard = false;
  for (let round = 0; round < 6 && !sawOnBoard; round += 1) {
    sawOnBoard = await boardShowsTask(hand, zh, CONTENT.task);
    if (!sawOnBoard) { await pressSyncNow(hand, zh, 1); await pause(800); }
  }
  if (!sawOnBoard) {
    await hand.picture("founder-board-missing-task");
    throw new Error("Founder does not see the task on the board (today or list layout)");
  }
  await hand.picture("founder-board");

  const git = localGit(opts.home);
  await git(opts.vaultDir ?? "", "fetch", "-q", "origin").catch(() => {});
  const logAll = await git(opts.vaultDir ?? "", "log", "-p", "--all");
  assert.ok(logAll.includes(CONTENT.tokens.comment) || logAll.includes(CONTENT.tokens.task), "positive control: remote git log -p --all carries shared work");
  for (const secret of [CONTENT.tokens.priv, CONTENT.tokens.draft, CONTENT.tokens.privNote, CONTENT.privateComment, CONTENT.draft]) {
    assert.ok(!logAll.includes(secret), "remote git log -p --all must not contain " + secret.slice(0, 30));
  }
  const herComments = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return JSON.stringify((await orbit.me.call(orbit.named("comment.list"), { state: "all", most: 100 })).out);
  });
  assert.ok(herComments.includes(CONTENT.tokens.priv), "founder herself still sees her own private comment in her store");
  env.say("founder-done");
}

export async function runJoinerWalk(hand: Hand, zh: boolean, env: Channel): Promise<void> {
  const L = words(zh);
  await env.hear("team-ready");
  await settleNewcomerDialog(hand, zh, 5000);
  await hand.picture("after-somebody-new");

  await joinTeamOnIdentity(hand, zh, CONTENT.joinerName);

  const invitation = await env.hear("invite");
  await confirmInviter(hand, zh, String(invitation.source ?? ""), String(invitation.invitedBy ?? ""));
  console.error("JOINER_TRUSTED_INVITER");

  await ensureGitSyncOn(hand, zh);
  await pressSyncNow(hand, zh, 2);
  await pause(600);
  console.error("JOINER_SYNC " + await syncSnapshot(hand));

  const beforeConfirm = await hand.run(async (token: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const res = (await orbit.me.call(orbit.named("task.list"), { in: "all", limit: 50 })).out;
    const tasks = res?.tasks ?? [];
    return { count: tasks.length, holdsSharedTask: JSON.stringify(tasks).includes(token) };
  }, CONTENT.tokens.task).catch(e => ({ error: String(e) }));
  console.error("BEFORE_CONFIRM_TASKS " + JSON.stringify(beforeConfirm));

  await openTeamSettings(hand, zh);
  const canEditRules = await pressBtn(hand, "edit team rules present?", L.editRules, "settings", { optional: true });
  const rulesRefused = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    try {
      await orbit.me.call(orbit.named("guard.update-protection"), { topLevel: true }, { press: orbit.press() });
      return false;
    } catch { return true; }
  });
  console.error("UNCONFIRMED_RULES_CHECK " + JSON.stringify({ canEditRules, rulesRefused }));
  assert.ok(!canEditRules && rulesRefused, "unconfirmed member must not write team rules (button=" + canEditRules + ", refused=" + rulesRefused + ")");
  await closeTopDialogs(hand);
  await hand.picture("joiner-before-device-confirmation");

  env.say("joiner-joined");
  await env.hear("device-confirmed");

  await pressSyncNow(hand, zh, 2);
  let joinedBoard = false;
  for (let round = 0; round < 8 && !joinedBoard; round += 1) {
    joinedBoard = await boardShowsTask(hand, zh, CONTENT.task);
    if (joinedBoard) break;
    await pressSyncNow(hand, zh, 1);
    if (round === 7) {
      await hand.picture("joiner-still-no-task-after-confirm");
      throw new Error("Confirmed joiner still does not see task on board (today or list layout)");
    }
    await pause(800);
  }
  await hand.picture("joiner-board-sees-task");

  await openQuickNote(hand, CONTENT.note);
  await palette(hand, L.showComments);
  await hand.until("joiner sees Lin Lan's comment", (t: string) => document.body.innerText.includes(t), CONTENT.tokens.comment);
  await hand.picture("joiner-sees-comment");
  await dismissCoachCards(hand);
  await pause(300);
  await hand.picture("joiner-sees-comment-clear");

  const openedThread = await hand.reach("thread row with Lin Lan's comment", (t: string) => {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-id]")].filter(el => el.getClientRects().length > 0 && (el.innerText || "").includes(t));
    rows.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);
    return rows[0] ?? null;
  }, CONTENT.tokens.comment).then(() => true, () => false);
  if (!openedThread) {
    await hand.picture("thread-row-not-found");
    throw new Error("Thread row with Lin Lan's comment not found in the comments sidebar");
  }
  await pause(400);
  await hand.until("thread open with a reply composer", () => [...document.querySelectorAll<HTMLElement>(".orbit-composer .cm-content, .orbit-composer [contenteditable='true'], .orbit-dialog .cm-content, .orbit-thread .cm-content")].some(el => el.getClientRects().length > 0));
  await dismissCoachCards(hand);
  await hand.reach("reply composer", () => [...document.querySelectorAll<HTMLElement>(".orbit-composer .cm-content, .orbit-composer [contenteditable='true'], .orbit-dialog .cm-content, .orbit-thread .cm-content")].filter(e => e.getClientRects().length > 0).at(-1) ?? null);
  await hand.type(CONTENT.answer);
  await pause(200);
  await hand.picture("joiner-reply-typed");
  await sendComposer(hand, L.replySend);
  await hand.until("own reply shown", (t: string) => document.body.innerText.includes(t), CONTENT.tokens.answer);
  await pause(400);
  await pressSyncNow(hand, zh, 2);
  const hisThreads = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return JSON.stringify((await orbit.me.call(orbit.named("comment.list"), { state: "all", most: 100 })).out);
  });
  assert.ok(hisThreads.includes(CONTENT.tokens.comment), "positive control: joiner comment.list sees shared comment thread");
  for (const secret of [CONTENT.tokens.priv, CONTENT.tokens.draft, CONTENT.tokens.privNote]) {
    assert.ok(!hisThreads.includes(secret), "joiner comment.list must not hold private/draft token " + secret);
  }
  const hisBody = await hand.run(() => document.body.innerText);
  for (const secret of [CONTENT.tokens.priv, CONTENT.tokens.draft, CONTENT.tokens.privNote]) {
    assert.ok(!hisBody.includes(secret), "joiner screen must not show private/draft token " + secret);
  }
  env.say("answer-written");

  await env.hear("founder-done");
}

type LogLine = { act?: string; device: string; by: { person: string; agent?: unknown }; do: { in: string; id: string; made?: true }[] } & Record<string, unknown>;

const FORGED_KINDS = ["comment", "thread", "task", "project"];
/** Copies the founder's first comment, task and project under new keys into one unsigned group that names her and her device, and pushes it from a clone of its own. */
async function pushForgedRecords(vaultDir: string, home: string): Promise<void> {
  const git = localGit(home), root = await mkdtemp(join(tmpdir(), "orbit-forger-")), clone = join(root, "vault");
  const sum = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
  try {
    const origin = (await git(vaultDir, "remote", "get-url", "origin")).trim();
    await git(root, "clone", "-q", "--branch", "main", origin, clone);
    for (const [name, value] of [["user.name", "somebody"], ["user.email", "somebody@users.noreply.github.com"], ["commit.gpgSign", "false"]] as const) await git(clone, "config", name, value);
    const paths = (await readdir(join(clone, logRoot), { recursive: true })).filter(path => path.endsWith(".jsonl"));
    const acts = (await Promise.all(paths.map(path => readFile(join(clone, logRoot, path), "utf8")))).flatMap(text => text.split("\n").filter(Boolean).map(line => JSON.parse(line) as LogLine)).filter(line => line.act);
    const copied = ([["comment", CONTENT.comment, CONTENT.forged.comment], ["task", CONTENT.task, CONTENT.forged.task], ["project", CONTENT.project, CONTENT.forged.project]] as const).map(([kind, hers, forged]) => {
      const act = acts.find(one => one.do.some(change => change.made && change.id.startsWith(kind + ":")) && JSON.stringify(one).includes(hers));
      assert.ok(act, "the founder's " + kind + " is in the log that the remote holds");
      const own = act.do.filter(change => FORGED_KINDS.includes(change.id.split(":")[0]!));
      let text = JSON.stringify({ ...act, do: own }).replaceAll(hers, forged);
      for (const { id } of own.filter(change => change.made)) text = text.replaceAll(id, id.slice(0, -8) + randomBytes(4).toString("hex"));
      return JSON.parse(text) as LogLine;
    });
    const device = copied[0]!.device;
    const person = acts.find(act => act.device === device && act.by.person !== "me" && !act.by.agent)?.by.person;
    assert.ok(person, "the founder's device has written under her own person since the founding");
    const writer = randomBytes(12).toString("hex");
    const group = copied.map(({ solo: _solo, link: _link, after: _after, ...act }, at) =>
      JSON.stringify({ ...act, act: writer + "." + (at + 1), n: at + 1, at: new Date().toISOString(), device, by: { person } }) + "\n").join("");
    const body = group + JSON.stringify({ seal: "", of: copied.length, sum: sum(group) }) + "\n";
    await writeFile(join(clone, logRoot, device, writer + "-1-" + copied.length + "." + sum(body) + ".jsonl"), body);
    await git(clone, "add", logRoot);
    await git(clone, "commit", "-qm", "forged records");
    for (let round = 0; ; round += 1) {
      try { await git(clone, "push", "-q", "origin", "main"); return; }
      catch (error) { if (round === 4) throw error; }
      await git(clone, "pull", "-q", "--rebase", "origin", "main");
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}

interface Reading { readonly words: string; readonly sign: boolean; readonly quiet: boolean }
const PLACES = {
  threads: ".orbit-list [data-id]", thread: "[data-entry]",
  rows: ".workspace-leaf.mod-active [data-id]", page: ".orbit-dialog",
} as const;

function readRecord(place: string, token: string): Reading | null {
  const inSight = (element: Element) => element.getClientRects().length > 0;
  const [found] = [...document.querySelectorAll<HTMLElement>(place)].filter(one => inSight(one) && one.innerText.includes(token)).sort((a, b) => a.innerText.length - b.innerText.length);
  if (!found) return null;
  return {
    words: found.innerText.replace(/\s+/g, " "),
    sign: [...found.querySelectorAll(".orbit-proof-mark[data-state]")].some(inSight),
    quiet: [...found.querySelectorAll(".orbit-proof-mark-quiet")].some(inSight),
  };
}

/** What one screen says of the founder's records from before the team and of the forged ones that name her. The forged record is read first: its sign shows that this visit knows the proofs, so that no sign on hers counts. */
class ProofReader {
  readonly #hand: Hand;
  readonly #who: string;
  readonly #wrong: string[] = [];
  constructor(hand: Hand, who: string) { this.#hand = hand; this.#who = who; }

  async step(label: string, work: () => Promise<void>): Promise<void> {
    try { await work(); }
    catch (error) {
      this.#wrong.push(label + ": " + (error instanceof Error ? error.message : String(error)).slice(0, 500));
      await this.#hand.picture("proof-wrong-" + label.replaceAll(" ", "-"));
    }
  }
  async settled(place: string, token: string, wanted: "sign" | "words"): Promise<Reading> {
    let last: Reading | null = null;
    for (const end = Date.now() + 9000; Date.now() < end; await pause(100)) {
      last = await this.#hand.run(readRecord, place, token);
      if (last && (wanted === "words" || last.sign)) return last;
    }
    throw new Error(last ? token + " carries no sign: " + last.words.slice(0, 300) : token + " is not on the screen");
  }
  async forged(label: string, place: string, token: string, signed = true): Promise<void> {
    await this.step(label + " forged", async () => {
      const { words } = await this.settled(place, token, signed ? "sign" : "words");
      console.error("PROOF_READ " + this.#who + " " + label + " forged " + JSON.stringify(words.slice(0, 240)));
      assert.ok(!words.includes(CONTENT.founderName), "the forged record stands under her name: " + words.slice(0, 300));
    });
  }
  async hers(label: string, place: string, token: string, named = true): Promise<void> {
    await this.step(label + " hers", async () => {
      const { words, sign, quiet } = await this.settled(place, token, "words");
      console.error("PROOF_READ " + this.#who + " " + label + " hers quiet=" + quiet + " " + JSON.stringify(words.slice(0, 240)));
      assert.ok(!sign, "her record from before the team carries the sign: " + words.slice(0, 300));
      if (named) assert.ok(words.includes(CONTENT.founderName), "her record doesn't stand under her name: " + words.slice(0, 300));
    });
  }
  end(): void {
    for (const line of this.#wrong) console.error("PROOF_WRONG " + this.#who + " " + line);
    assert.deepEqual(this.#wrong, [], "records of the founder and forged ones on the screen of the " + this.#who);
  }
}

const openRecord = (hand: Hand, place: string, token: string) => hand.reach("record " + token, (place: string, token: string) =>
  [...document.querySelectorAll<HTMLElement>(place)].filter(one => one.getClientRects().length && one.innerText.includes(token)).sort((a, b) => a.innerText.length - b.innerText.length)[0], place, token);

/** On both screens, after everything else: one forged comment, task and project come from a third place. */
export async function runRecordsProof(hand: Hand, zh: boolean, env: Channel, opts: { readonly vaultDir: string; readonly home: string; readonly forges: boolean }): Promise<void> {
  const { tokens } = CONTENT, L = words(zh), reader = new ProofReader(hand, opts.forges ? "joiner" : "founder");
  if (opts.forges) { await pushForgedRecords(opts.vaultDir, opts.home); env.say("forged"); }
  else await env.hear("forged");
  const arrived = () => hand.run(async (token: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return JSON.stringify((await orbit.me.call(orbit.named("comment.list"), { state: "all", most: 100 })).out).includes(token);
  }, tokens.forgedComment);
  for (let round = 0; round < 8 && !await arrived(); round += 1) await pressSyncNow(hand, zh, 1);
  if (!await arrived()) { await hand.picture("forged-records-missing"); throw new Error("The forged records did not arrive: " + await syncSnapshot(hand)); }

  await openQuickNote(hand, CONTENT.note);
  await palette(hand, L.showComments);
  await dismissCoachCards(hand);
  const allThreads = async () => {
    for (let turn = 0; turn < 4 && !await hand.run(readRecord, PLACES.threads, tokens.comment); turn += 1) { await hand.key("Escape", "Escape", 27); await pause(300); }
  };
  await reader.forged("comment list", PLACES.threads, tokens.forgedComment);
  await reader.hers("comment list", PLACES.threads, tokens.comment, false);
  await hand.picture("proof-comment-list");
  await reader.step("comment opened", async () => {
    await openRecord(hand, PLACES.threads, tokens.forgedComment);
    await reader.forged("comment opened", PLACES.thread, tokens.forgedComment);
    await hand.picture("proof-comment-forged");
    await allThreads();
    await openRecord(hand, PLACES.threads, tokens.comment);
    await reader.hers("comment opened", PLACES.thread, tokens.comment);
    await hand.picture("proof-comment-hers");
  });

  const both = async (label: string, list: () => Promise<void>, forged: string, hers: string, signedInList = true) => {
    const show = async (token: string) => { if (!await hand.run(readRecord, PLACES.rows, token)) await list(); };
    await reader.step(label + " list", async () => {
      await list();
      await reader.forged(label + " list", PLACES.rows, forged, signedInList);
      await reader.hers(label + " list", PLACES.rows, hers, false);
      await hand.picture("proof-" + label + "-list");
    });
    for (const [whose, token] of [["forged", forged], ["hers", hers]] as const) await reader.step(label + " opened", async () => {
      await closeTopDialogs(hand);
      await show(token);
      await openRecord(hand, PLACES.rows, token);
      await hand.until(label + " opened", () => [...document.querySelectorAll(".orbit-dialog")].some(one => one.getClientRects().length > 0));
      await dismissCoachCards(hand);
      if (label === "project") {
        await hand.until("history tab of the project", () => document.querySelector('.orbit-dialog [data-fold="detail.history"]'));
        if (!await hand.run(() => document.querySelector('.orbit-dialog [data-fold="detail.history"][aria-expanded="true"]') !== null)) {
          await hand.reach("history of the project", () => [...document.querySelectorAll<HTMLElement>('.orbit-dialog [data-fold="detail.history"]')].find(one => one.getClientRects().length));
        }
        await hand.until("history of the project is read", (made: string) => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(one => one.innerText.includes(made)), W(zh, "新建了这一条", "created this."));
      }
      await reader[whose](label + " opened", PLACES.page, token);
      await hand.picture("proof-" + label + "-" + whose);
      await closeTopDialogs(hand);
    });
  };
  await both("task", async () => {
    if (!await boardShowsTask(hand, zh, CONTENT.task, "list")) throw new Error("her task is not on the board");
  }, tokens.forgedTask, tokens.task);
  await both("project", async () => {
    await closeTopDialogs(hand);
    await palette(hand, W(zh, "打开搜索", "Open search"));
    await hand.reach("search field", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-search input")].find(one => one.getClientRects().length));
    await hand.key("a", "KeyA", 65, MOD);
    await hand.type("ProjectToken");
  }, tokens.forgedProject, tokens.project, false);

  env.say("records-read");
  await env.hear("records-read");
  reader.end();
}

export async function checkCloneGitPrivacy(vault: string, home: string): Promise<void> {
  const git = localGit(home);
  await git(vault, "fetch", "-q", "origin");
  const logAll = await git(vault, "log", "-p", "--all");
  assert.ok(logAll.includes(CONTENT.tokens.comment) || logAll.includes(CONTENT.tokens.task), "clone git log -p --all holds shared work");
  for (const secret of [CONTENT.tokens.priv, CONTENT.tokens.draft, CONTENT.tokens.privNote, CONTENT.privateComment, CONTENT.draft]) {
    assert.ok(!logAll.includes(secret), "clone git log -p --all must not contain " + secret.slice(0, 30));
  }
  const tree = await git(vault, "ls-tree", "-r", "--name-only", "origin/main");
  assert.ok(!tree.includes("Private/PrivateNote.md") && !tree.includes("Orbit-Ob/private/"), "clone remote tree has no private paths: " + tree.slice(0, 500));
}
