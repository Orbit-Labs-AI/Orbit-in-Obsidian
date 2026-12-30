import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { git, prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host, listProcesses, ownsProcess } from "../../../../orbit-collab-core/e2e/host.mjs";
import {
  actor, openAndPlaceCursor, pauseSync, pluginRequest, pollUntil, readNote, resumeSync, runCommand, syncNow, syncStatus, waitSynced
} from "../../../../orbit-collab-core/e2e/lib.mjs";
import { guideOffSettings, seedGuideOffProfile } from "../../e2e/app.ts";
import { DAY_OPEN_NOTE } from "./day-of-work.ts";
import { hasMarkers, renderedBodyLines } from "./journeys.ts";
import { startOrbitTeam } from "./team-guard.ts";
import type {
  AdapterName, BlameLine, Comment, CommentThreadRead, ConflictChoiceEvidence, ConflictLook, Look, PullGoal, RecordSummary, ReviewSummary, RightsCheck, RightsEvidence, SyncSnapshot, UnprovenGap, VaultFileEntry, VisibleComment, WordingPlace
} from "./types.ts";

interface Thread {
  id: string;
  heads: string[];
  comments: { id: string; parentId: string | null; author: string; body: string }[];
}

interface RawConflict {
  id: string;
  path: string;
  file: string;
  ours: string;
  theirs: string;
  oursLogin: string;
  theirsLogin: string;
  copyPath: string;
}

interface RenderedPane {
  conflictId: string;
  label: string;
  text: string;
  press: string;
}

interface RenderedCopy {
  path: string;
  text: string;
  uiShown: boolean;
  press?: string;
}

export interface AdapterContext {
  login: string;
  otherLogin?: string;
  autoTrust?: boolean;
  home: string;
  vault: string;
  userdata: string;
  logFile: string;
  log: (line: string) => void;
  useSsh?: boolean;
  sshCommand?: string;
  localRemote?: { link: string; target: string };
  shots?: boolean;
  founding?: boolean;
}

export interface PeerAdapter {
  readonly name: AdapterName;
  start(options: { openNote: string; openQuote: string }): Promise<void>;
  reopen(options: { openNote: string; openQuote: string }): Promise<void>;
  quit(): Promise<{ gone: boolean; portClosed: boolean }>;
  ownsApp(): Promise<boolean>;
  person(): Promise<string>;
  personId(): Promise<string>;
  trustPeer(): Promise<void>;
  rights(check: RightsCheck): Promise<Partial<RightsEvidence>>;
  pauseSync(): Promise<void>;
  resumeSync(): Promise<void>;
  syncOnce(): Promise<SyncSnapshot>;
  waitAutoSync(options?: { tries?: number; waitMs?: number }): Promise<SyncSnapshot>;
  pull(options: { note: string; goal: PullGoal; rememberedRevision?: string; tries?: number; waitMs?: number }): Promise<void>;
  editNote(note: string, anchor: string, replacement: string): Promise<void>;
  appendNote(path: string, text: string): Promise<void>;
  createNote(path: string, content: string): Promise<void>;
  renameNote(from: string, to: string): Promise<void>;
  moveFolder(from: string, to: string): Promise<void>;
  deleteNote(path: string): Promise<void>;
  createTask(title: string): Promise<void>;
  createDecision(question: string, options: string[]): Promise<void>;
  finishTask(title: string): Promise<void>;
  voteDecision(question: string, option: string): Promise<void>;
  answerReview(path: string, verdict: "approved" | "changes-requested"): Promise<void>;
  postComment(note: string, quote: string, text: string): Promise<void>;
  replyComment(text: string): Promise<void>;
  look(note: string): Promise<Look>;
  lookVault(readPaths: string[]): Promise<Look>;
  reviewConflict(note: string): Promise<Look>;
  chooseConflict(note: string, wording: string): Promise<void>;
  closeConflict(): Promise<void>;
  captureScreenshot(name: string): Promise<string | null>;
  revision(): Promise<string>;
  remoteTip(): Promise<string>;
  cutOff(): Promise<boolean>;
  reconnect(): Promise<void>;
  unproven(): UnprovenGap[];
}

export const ORBIT_CARRIER_GAPS = Object.freeze({
  revision: "orbit Git carrier leaves local HEAD untouched and sync.status exposes no shared revision (quality-30)",
  noteAuthorship: "orbit Git carrier leaves local HEAD untouched; per-line note authorship is unproven (quality-30)",
  syncStatus: "orbit plugin does not expose sync.status in this build (quality-30)",
});

const agent = { harness: "E2E Harness", model: "Model X" };
const LAZY_PATH = /^(?:collaboration\/(?:state\/(?:accounts|devices|anchors|index|boards)|log\/(?:history|diagnostics|explorer))|agent\/collaboration\/(?:accounts|devices|anchors|index|history|boards|explorer-history))\//i;
const BACKGROUND_PATH = /^(?:\.obsidian\/workspace|tools\/obsidian\/layout\.json$)/i;
const OFFLINE_SSH = "sh -c 'echo \"ssh: connect to host cut-off.invalid port 22: Network is unreachable\" >&2; exit 255'";

const SKIP_TOP_DIRS = new Set([".git", ".obsidian", ".trash", "私有", ".DS_Store", "Thumbs.db"]);
const SKIP_ORBIT_SUBDIRS = new Set(["private", "device", "cache", "local"]);

export async function scanSharedVault(vault: string): Promise<Array<VaultFileEntry & { gitBlobOid: string }>> {
  const results: Array<VaultFileEntry & { gitBlobOid: string }> = [];
  const walk = async (relDir: string): Promise<void> => {
    const absDir = relDir ? join(vault, relDir) : vault;
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name;
      if (name === ".DS_Store" || name === "Thumbs.db" || name.startsWith(".orbit-")) continue;
      if (!relDir && SKIP_TOP_DIRS.has(name)) continue;
      if ((relDir === "Orbit-Ob" || relDir === "Orbit") && SKIP_ORBIT_SUBDIRS.has(name)) continue;
      const rel = relDir ? `${relDir}/${name}` : name;
      if (entry.isDirectory()) {
        await walk(rel);
      } else if (entry.isFile()) {
        const buf = await readFile(join(vault, rel));
        const sha256 = createHash("sha256").update(buf).digest("hex");
        const gitBlobOid = createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
        results.push({ path: rel, sha256, size: buf.length, gitBlobOid });
      }
    }
  };
  await walk("");
  results.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return results;
}

async function waitUiSettle(host: Host): Promise<void> {
  await host.eval(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150)))));
}

export async function installOrbitSwitch(vault: string): Promise<void> {
  const dir = join(vault, ".obsidian", "plugins", "orbit");
  for (const name of ["manifest.json", "main.js", "styles.css"]) await readFile(join(dir, name));
  await writeFile(join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"], null, 2) + "\n");
}

export async function resolvePendingIdentity(): Promise<boolean> {
  const w = (globalThis as unknown as {
    window?: {
      app?: {
        plugins?: {
          plugins?: {
            orbit?: {
              ready?: Promise<unknown>;
              running?: { pendingIdentity?: { choose: (choice: string) => Promise<unknown> } };
            };
          };
        };
      };
    };
  }).window;
  const plugin = w?.app?.plugins?.plugins?.orbit;
  const pending = plugin?.running?.pendingIdentity;
  if (!pending) return false;
  await pending.choose("new");
  await plugin?.ready;
  return true;
}

async function captureScreenshotFromHost(host: Host, name: string, log: (line: string) => void, enabled: boolean): Promise<string | null> {
  const out = process.env.ORBIT_GATE_OUT;
  if (!enabled || !out || !host.cdp) return null;
  await host.eval(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await new Promise<void>(resolve => setTimeout(resolve, 200));
  const { data } = await host.cdp.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  const bytes = Buffer.from(data, "base64");
  const file = name + ".png";
  await writeFile(join(out, file), bytes, { flag: "wx" });
  log("shot " + file + " (" + data.length + " b64)");
  return file;
}

async function appendNoteInHost(host: Host, rel: string, line: string): Promise<void> {
  await host.eval(async (path: string, extra: string) => {
    const vault = (window as unknown as { app: { vault: { getAbstractFileByPath: (p: string) => unknown; process: (f: unknown, fn: (t: string) => string) => Promise<string> } } }).app.vault;
    const file = vault.getAbstractFileByPath(path);
    if (!file) throw new Error(`note not found for append: ${path}`);
    await vault.process(file, text => `${text.endsWith("\n") ? text : text + "\n"}${extra}\n`);
  }, rel, line);
  await waitUiSettle(host);
}

async function createNoteInHost(host: Host, rel: string, content: string): Promise<void> {
  await host.eval(async (path: string, body: string) => {
    const vault = (window as unknown as {
      app: { vault: { getAbstractFileByPath: (p: string) => unknown; createFolder: (p: string) => Promise<void>; create: (p: string, c: string) => Promise<unknown> } };
    }).app.vault;
    const parts = path.split("/").slice(0, -1);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!vault.getAbstractFileByPath(cur)) await vault.createFolder(cur).catch(() => {});
    }
    await vault.create(path, body);
  }, rel, content);
  await waitUiSettle(host);
}

async function renameAbstractInHost(host: Host, from: string, to: string): Promise<void> {
  await host.eval(async (src: string, dst: string) => {
    const app = (window as unknown as {
      app: {
        vault: { getAbstractFileByPath: (p: string) => unknown; createFolder: (p: string) => Promise<void> };
        fileManager: { renameFile: (f: unknown, newPath: string) => Promise<void> };
      };
    }).app;
    const item = app.vault.getAbstractFileByPath(src);
    if (!item) throw new Error(`path not found for rename/move: ${src}`);
    const parts = dst.split("/").slice(0, -1);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!app.vault.getAbstractFileByPath(cur)) await app.vault.createFolder(cur).catch(() => {});
    }
    await app.fileManager.renameFile(item, dst);
  }, from, to);
  await waitUiSettle(host);
}

async function deleteNoteInHost(host: Host, rel: string): Promise<void> {
  await host.eval(async (path: string) => {
    const vault = (window as unknown as { app: { vault: { getAbstractFileByPath: (p: string) => unknown; delete: (f: unknown) => Promise<void> } } }).app.vault;
    const file = vault.getAbstractFileByPath(path);
    if (!file) throw new Error(`note not found for delete: ${path}`);
    await vault.delete(file);
  }, rel);
  await waitUiSettle(host);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

export function parseBlame(raw: string): BlameLine[] {
  const lines = raw.split("\n");
  const authors = new Map<string, string>();
  const out: BlameLine[] = [];
  let sha = "";
  for (const line of lines) {
    if (/^[0-9a-f]{40} \d+ \d+/.test(line)) {
      sha = line.slice(0, 40);
      continue;
    }
    if (line.startsWith("author ")) {
      authors.set(sha, line.slice("author ".length));
      continue;
    }
    if (line.startsWith("\t")) {
      out.push({ line: line.slice(1), author: authors.get(sha) ?? "" });
    }
  }
  return out;
}

export function parseDirtyPaths(raw: string): string[] {
  const entries = raw.split("\0").filter(Boolean);
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const file = entry.slice(3);
    if (status[0] === "R" || status[0] === "C") i++;
    if (LAZY_PATH.test(file) || BACKGROUND_PATH.test(file)) continue;
    paths.push(file);
  }
  return paths;
}

export function parseConflictPaneAuthor(label: string, viewer: string): string {
  const clean = label.trim();
  if (!clean) return "";
  const at = /@([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(clean);
  if (at) return at[1]!;
  if (/^(?:你的版本|Your version|你在另一台设备上的修改|Your change on another device)/i.test(clean)) {
    return viewer;
  }
  return "";
}

export function isOrbitStatusSynced(text: string): boolean {
  const clean = text.trim();
  return /^(?:(?:(?:上午|下午)\s*)?\d{1,2}:\d{2}\s+已同步|已同步|Synced(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?)?)$/i.test(clean);
}

export function parseCommentAuthorLabel(label: string, viewer: string): string {
  const clean = label.trim();
  if (!clean) return "";
  const at = /@([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(clean);
  if (at) return at[1]!;
  if (/^(?:你|You|我|Me)$/i.test(clean)) return viewer;
  return clean;
}

export interface PersonBadgePart {
  readonly kind: "name" | "seal" | "orbit" | "more" | "other";
  readonly text: string;
  readonly hidden: boolean;
}

export interface ProbedCommentEntry {
  readonly comment: string;
  readonly parts: readonly PersonBadgePart[];
  readonly words: string;
}

export interface VisibleCommentEntry {
  readonly comment: string;
  readonly author: string;
  readonly words: string;
}

export interface CommentThreadSummary {
  readonly thread: string;
  readonly commentIds: readonly string[];
}

export interface ThreadOpen {
  readonly thread: string;
  readonly opened: boolean;
  readonly error?: string;
  readonly visible?: readonly VisibleCommentEntry[];
}

export function visiblePersonName(parts: readonly PersonBadgePart[]): string {
  return parts
    .filter(part => part.kind === "name" && !part.hidden)
    .map(part => part.text.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
}

export function parseProbedEntries(entries: readonly ProbedCommentEntry[], viewer: string): VisibleCommentEntry[] {
  return entries.map(entry => ({
    comment: entry.comment,
    author: parseCommentAuthorLabel(visiblePersonName(entry.parts), viewer),
    words: entry.words,
  }));
}

export function collectCommentThreads(
  threads: readonly CommentThreadSummary[],
  initial: readonly VisibleCommentEntry[],
  opens: readonly ThreadOpen[]
): { shownComments: VisibleComment[]; commentThreads: CommentThreadRead[] } {
  const commentThreads: CommentThreadRead[] = [];
  const aggregated: VisibleComment[] = [];
  const seen = new Set<string>();
  const push = (entry: VisibleCommentEntry): void => {
    if (entry.comment) {
      if (seen.has(entry.comment)) return;
      seen.add(entry.comment);
    }
    aggregated.push({ author: entry.author, words: entry.words });
  };
  for (const summary of threads) {
    const initialHere = initial.filter(entry => summary.commentIds.includes(entry.comment));
    const open = opens.find(entry => entry.thread === summary.thread);
    const afterOpen = (open?.visible ?? []).filter(entry => summary.commentIds.includes(entry.comment));
    const observedById = new Map<string, VisibleCommentEntry>();
    for (const entry of [...initialHere, ...afterOpen]) if (!observedById.has(entry.comment)) observedById.set(entry.comment, entry);
    const ordered = [
      ...summary.commentIds.map(id => observedById.get(id)).filter((entry): entry is VisibleCommentEntry => Boolean(entry)),
      ...[...observedById.values()].filter(entry => !summary.commentIds.includes(entry.comment)),
    ];
    for (const entry of ordered) push(entry);
    commentThreads.push({
      thread: summary.thread,
      initiallyVisible: initialHere.length > 0,
      opened: Boolean(open?.opened),
      ...(open?.error ? { error: open.error } : {}),
      missing: summary.commentIds.filter(id => !observedById.has(id)),
      comments: ordered.map(entry => ({ author: entry.author, words: entry.words })),
    });
  }
  const known = new Set(threads.flatMap(thread => [...thread.commentIds]));
  for (const entry of initial) if (!known.has(entry.comment)) push(entry);
  for (const open of opens) {
    for (const entry of open.visible ?? []) if (!known.has(entry.comment)) push(entry);
  }
  return { shownComments: aggregated, commentThreads };
}

export async function readCommentThreads(input: {
  threads: readonly CommentThreadSummary[];
  initial: readonly VisibleCommentEntry[];
  open: (thread: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  readVisible: (thread: CommentThreadSummary) => Promise<readonly VisibleCommentEntry[]>;
}): Promise<{ shownComments: VisibleComment[]; commentThreads: CommentThreadRead[] }> {
  const opens: ThreadOpen[] = [];
  for (const summary of input.threads) {
    const opened = await input.open(summary.thread);
    if (!opened.ok) {
      opens.push({ thread: summary.thread, opened: false, error: opened.error });
      continue;
    }
    opens.push({ thread: summary.thread, opened: true, visible: await input.readVisible(summary) });
  }
  return collectCommentThreads(input.threads, input.initial, opens);
}

async function readVisibleNoteFromHost(host: Host, note: string): Promise<string> {
  return host.eval((rel: string) => {
    const isVisible = (el: Element | null): boolean => {
      if (!el || !el.isConnected) return false;
      let cur: Element | null = el;
      while (cur && cur !== document.documentElement) {
        if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") return false;
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return false;
        if (cs.clipPath === "inset(100%)") return false;
        const rect = cur.getBoundingClientRect();
        if ((cs.overflow === "hidden" || cs.overflow === "clip") && (rect.width === 0 || rect.height === 0)) return false;
        cur = cur.parentElement;
      }
      const rects = el.getClientRects();
      return rects.length > 0 && [...rects].some(r => r.width > 0 && r.height > 0);
    };
    const visibleText = (root: Element | null): string => {
      if (!isVisible(root)) return "";
      const walker = document.createTreeWalker(root!, NodeFilter.SHOW_TEXT);
      const parts: string[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const raw = node.nodeValue ?? "";
        if (!raw.length) continue;
        const parent = node.parentElement;
        if (!isVisible(parent)) continue;
        if (raw.trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          if (![...range.getClientRects()].some(r => r.width > 0 && r.height > 0)) continue;
        }
        parts.push(raw);
      }
      return parts.join("").trim();
    };
    type Leaf = { view?: { file?: { path?: string }; containerEl?: HTMLElement } };
    const leaves = (window as unknown as { app: { workspace: { getLeavesOfType: (t: string) => Leaf[] } } }).app.workspace.getLeavesOfType("markdown");
    const matched = leaves.filter(leaf => leaf.view?.file?.path === rel && leaf.view?.containerEl);
    for (const leaf of matched) {
      const container = leaf.view!.containerEl!;
      if (!isVisible(container)) continue;
      const cmContent = container.querySelector(".cm-content");
      if (isVisible(cmContent)) {
        const lines = [...cmContent!.querySelectorAll(".cm-line")].filter(isVisible).map(visibleText);
        return lines.join("\n");
      }
      const preview = container.querySelector(".markdown-preview-view");
      if (isVisible(preview)) return visibleText(preview);
    }
    return "";
  }, note);
}

async function readVisibleCommentsFromHost(host: Host, viewer: string): Promise<VisibleComment[]> {
  const raw = await host.eval(() => {
    const isVisible = (el: Element | null): boolean => {
      if (!el || !el.isConnected) return false;
      let cur: Element | null = el;
      while (cur && cur !== document.documentElement) {
        if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") return false;
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return false;
        if (cs.clipPath === "inset(100%)") return false;
        const rect = cur.getBoundingClientRect();
        if ((cs.overflow === "hidden" || cs.overflow === "clip") && (rect.width === 0 || rect.height === 0)) return false;
        cur = cur.parentElement;
      }
      const rects = el.getClientRects();
      return rects.length > 0 && [...rects].some(r => r.width > 0 && r.height > 0);
    };
    const visibleText = (root: Element | null): string => {
      if (!isVisible(root)) return "";
      const walker = document.createTreeWalker(root!, NodeFilter.SHOW_TEXT);
      const parts: string[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const rawText = node.nodeValue ?? "";
        if (!rawText.length) continue;
        const parent = node.parentElement;
        if (!isVisible(parent)) continue;
        if (rawText.trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          if (![...range.getClientRects()].some(r => r.width > 0 && r.height > 0)) continue;
        }
        parts.push(rawText);
      }
      return parts.join("").trim();
    };
    const rows = [...document.querySelectorAll<HTMLElement>('.workspace-leaf-content[data-type="orbit-comments-sidebar"] .orbit-discussion-comment')]
      .filter(isVisible);
    const out: { authorLabel: string; words: string }[] = [];
    for (const row of rows) {
      const words = visibleText(row.querySelector(".orbit-discussion-text"));
      if (!words) continue;
      const meta = row.querySelector(".orbit-discussion-meta");
      const operatorEl = meta?.querySelector('[data-agent-tag="operator"]') ?? null;
      const authorEl = isVisible(operatorEl) ? operatorEl : (meta?.querySelector(".orbit-discussion-author-name") ?? null);
      const authorLabel = visibleText(authorEl);
      out.push({ authorLabel, words });
    }
    return out;
  });
  return raw.map(entry => ({
    author: parseCommentAuthorLabel(entry.authorLabel, viewer),
    words: entry.words,
  }));
}

class Dev23Adapter implements PeerAdapter {
  readonly name: AdapterName = "dev23";
  private readonly ctx: AdapterContext;
  private host: Host | null = null;
  private savedRemoteUrl = "";
  private savedSshCommand: string | null = null;

  constructor(ctx: AdapterContext) {
    this.ctx = ctx;
  }

  unproven(): UnprovenGap[] {
    return [];
  }

  private activeHost(): Host {
    if (!this.host) throw new Error(`${this.ctx.login}: Obsidian is not running`);
    return this.host;
  }

  private async request<T>(body: object): Promise<T> {
    const answer = await pluginRequest(this.activeHost(), "orbit-identity", body);
    if (!answer.ok) throw new Error(`the app refused ${JSON.stringify(body)}: ${answer.error}`);
    return answer.value as T;
  }

  private async launch(firstBoot: boolean, options: { openNote: string; openQuote: string }) {
    const plugins: string[] = JSON.parse(await readFile(join(this.ctx.vault, ".obsidian/community-plugins.json"), "utf8"));
    if (firstBoot) await prepareProfile(this.ctx.userdata);
    const device = {
      name: this.ctx.login,
      home: this.ctx.home,
      userdata: this.ctx.userdata,
      vault: this.ctx.vault,
      port: await freePort(),
      log: this.ctx.logFile,
    };
    const host = new Host(device, { log: this.ctx.log });
    this.host = host;
    await host.launch({ earlyAttach: !firstBoot });
    await host.openVault();
    const { missing } = await host.enablePlugins(plugins);
    if (missing.length) throw new Error(`plugins that did not start: ${missing.join(", ")}`);
    await host.verifyRecorder();
    if (firstBoot) {
      await waitSynced(host, 90_000);
      await pollUntil(async () => {
        const snap = await this.syncSnapshot();
        if (!snap.onlyLocal && snap.saysSynced) return true;
        await syncNow(host, { tries: 1 });
        return null;
      }, { tries: 8, waitMs: 500 });
      await this.request({ operation: "workspace.scan" });
    }
    await openAndPlaceCursor(host, options.openNote, options.openQuote);
    await runCommand(host, "orbit-comments:show-sidebar");
  }

  async start(options: { openNote: string; openQuote: string }): Promise<void> {
    await this.launch(true, options);
  }

  async reopen(options: { openNote: string; openQuote: string }): Promise<void> {
    await this.launch(false, options);
  }

  async quit(): Promise<{ gone: boolean; portClosed: boolean }> {
    if (!this.host) return { gone: true, portClosed: true };
    const host = this.host;
    this.host = null;
    return host.quit();
  }

  async ownsApp(): Promise<boolean> {
    const host = this.activeHost();
    const { port } = host.device;
    const listener = Number(execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }));
    const proc = (await listProcesses()).find(row => row.pid === listener);
    const base = await host.eval(() => (window as unknown as { app: { vault: { adapter: { basePath: string } } } }).app.vault.adapter.basePath);
    return listener === host.pid && proc !== undefined && ownsProcess(proc.command, this.ctx.userdata) && base === this.ctx.vault;
  }

  async person(): Promise<string> {
    return (await actor(this.activeHost())) ?? "";
  }

  async personId(): Promise<string> {
    return "";
  }

  async trustPeer(): Promise<void> {}

  async rights(_check: RightsCheck): Promise<Partial<RightsEvidence>> {
    return {};
  }

  async captureScreenshot(name: string): Promise<string | null> {
    return captureScreenshotFromHost(this.activeHost(), name, this.ctx.log, this.ctx.shots === true);
  }

  async reviewConflict(note: string): Promise<Look> {
    return this.look(note);
  }

  async chooseConflict(_note: string, _wording: string): Promise<void> {
    throw new Error("conflict choice is only supported on the orbit adapter");
  }

  async closeConflict(): Promise<void> {}

  async pauseSync(): Promise<void> {
    await pauseSync(this.activeHost());
  }

  async resumeSync(): Promise<void> {
    await resumeSync(this.activeHost());
  }

  async syncOnce(): Promise<SyncSnapshot> {
    await syncNow(this.activeHost(), { tries: 1 });
    await this.request({ operation: "workspace.scan" }).catch(() => null);
    return this.syncSnapshot();
  }

  async waitAutoSync(options: { tries?: number; waitMs?: number } = {}): Promise<SyncSnapshot> {
    const tries = options.tries ?? 25;
    const waitMs = options.waitMs ?? 1000;
    await pollUntil(async () => {
      const snap = await this.syncSnapshot();
      return !snap.onlyLocal && snap.saysSynced ? true : null;
    }, { tries, waitMs });
    await this.request({ operation: "workspace.scan" }).catch(() => null);
    return this.syncSnapshot();
  }

  async pull(options: { note: string; goal: PullGoal; rememberedRevision?: string; tries?: number; waitMs?: number }): Promise<void> {
    const host = this.activeHost();
    const tries = options.tries ?? 15;
    const waitMs = options.waitMs ?? 1000;
    await resumeSync(host).catch(() => null);
    await pollUntil(async () => {
      await syncNow(host, { tries: 1 });
      await this.request({ operation: "workspace.scan" }).catch(() => null);
      const snap = await this.syncSnapshot();
      if (snap.onlyLocal || !snap.saysSynced) return null;
      if (options.goal.comments !== undefined) {
        const count = (await this.threads()).flatMap(t => t.comments).length;
        if (count < options.goal.comments) return null;
      }
      if (options.goal.revisionChanged && options.rememberedRevision) {
        if ((await this.revision()) === options.rememberedRevision) return null;
      }
      return true;
    }, { tries, waitMs });
    await this.waitConflictsSettled();
  }

  private async waitConflictsSettled(): Promise<void> {
    const host = this.activeHost();
    await pollUntil(async () => {
      const ready = await host.eval(async () => {
        const plugin = (window as unknown as { app: { plugins: { plugins: Record<string, { _store?: { loaded?: boolean }; conflictTimer?: unknown }> } } }).app.plugins.plugins["orbit-sync"];
        return Boolean(plugin && !plugin.conflictTimer);
      });
      return ready ? true : null;
    }, { tries: 10, waitMs: 150 });
  }

  async editNote(note: string, anchor: string, replacement: string): Promise<void> {
    const ok = await this.activeHost().eval(async (rel: string, find: string, next: string) => {
      const vault = (window as unknown as { app: { vault: { getAbstractFileByPath: (p: string) => unknown; process: (f: unknown, fn: (t: string) => string) => Promise<string> } } }).app.vault;
      const file = vault.getAbstractFileByPath(rel);
      if (!file) throw new Error(`note not found: ${rel}`);
      let replaced = false;
      await vault.process(file, text => {
        if (!text.includes(find)) throw new Error(`anchor not found in ${rel}: ${find}`);
        replaced = true;
        return text.replace(find, next);
      });
      return replaced;
    }, note, anchor, replacement);
    if (!ok) throw new Error(`could not edit ${note}`);
    await this.activeHost().eval(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  }

  async appendNote(path: string, text: string): Promise<void> {
    await appendNoteInHost(this.activeHost(), path, text);
  }

  async createNote(path: string, content: string): Promise<void> {
    await createNoteInHost(this.activeHost(), path, content);
  }

  async renameNote(from: string, to: string): Promise<void> {
    await renameAbstractInHost(this.activeHost(), from, to);
  }

  async moveFolder(from: string, to: string): Promise<void> {
    await renameAbstractInHost(this.activeHost(), from, to);
  }

  async deleteNote(path: string): Promise<void> {
    await deleteNoteInHost(this.activeHost(), path);
  }

  async createTask(title: string): Promise<void> {
    const made = await this.request<{ id?: string }>({ operation: "task.create", values: { title, assignees: [this.ctx.login] } });
    if (!made?.id) throw new Error(`${this.ctx.login}: task.create returned no id for "${title}"`);
  }

  async createDecision(question: string, options: string[]): Promise<void> {
    const made = await this.activeHost().eval(async (title: string, labels: string[]) => {
      const api = (window as unknown as { app: { plugins: { plugins: Record<string, { api?: { request?: (body: object) => Promise<unknown> } } | undefined> } } })
        .app.plugins.plugins["orbit-decisions"]?.api;
      if (typeof api?.request !== "function") return { error: "orbit-decisions request API unavailable" };
      try {
        const res = await api.request({ operation: "decision.create", values: { title, options: labels, allowOther: false }, start: true }) as { decision?: { id?: string } | string; id?: string };
        const id = typeof res?.decision === "string" ? res.decision : res?.decision?.id || res?.id || "";
        return { id };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    }, question, options);
    if (!made.id) throw new Error(`${this.ctx.login}: decision.create failed for "${question}": ${made.error ?? "no id"}`);
  }

  async finishTask(title: string): Promise<void> {
    const host = this.activeHost();
    const found = await host.eval((wanted: string) => {
      const api = (window as unknown as { app: { plugins: { plugins: Record<string, { api?: { request?: (body: object) => Promise<unknown>; get?: (kind: string, id: string) => { heads?: string[] } | undefined } } | undefined> } } })
        .app.plugins.plugins["orbit-identity"]?.api;
      return api?.request ? api.request({ operation: "workspace.query", kind: "task" }).then(rows => {
        const hit = (Array.isArray(rows) ? rows : []).find((row: { values?: { title?: string } }) => row?.values?.title === wanted) as { id?: string; heads?: string[] } | undefined;
        return hit?.id ? { id: hit.id, heads: hit.heads ?? api.get?.("task", hit.id)?.heads ?? [] } : null;
      }) : null;
    }, title);
    if (!found?.id) throw new Error(`${this.ctx.login}: dev.23 task not found for "${title}"`);
    await this.request({ operation: "task.toggle", id: found.id, done: true, expectedHeads: found.heads ?? [] });
  }

  async voteDecision(question: string, option: string): Promise<void> {
    const cast = await this.activeHost().eval(async (title: string, label: string) => {
      type Dev23Api = {
        request?: (body: object) => Promise<unknown>;
        get?: (kind: string, id: string) => { values?: { options?: Array<{ id: string; label: string }> } } | undefined;
        vote?: (id: string, choices: string[]) => Promise<unknown>;
      };
      const plugins = (window as unknown as { app: { plugins: { plugins: Record<string, { api?: Dev23Api } | undefined> } } }).app.plugins.plugins;
      const decisions = plugins["orbit-decisions"]?.api, identity = plugins["orbit-identity"]?.api;
      if (typeof decisions?.request !== "function" || typeof decisions.vote !== "function" || !identity?.get) return { error: "orbit-decisions API unavailable" };
      try {
        const listed = await decisions.request({ operation: "decision.query", text: title, limit: 100 }) as { decisions?: Array<{ id: string; title?: string }> };
        const hit = (listed?.decisions ?? []).find(row => row.title === title);
        if (!hit) return { error: `decision "${title}" not found` };
        const options = identity.get("decision", hit.id)?.values?.options ?? [];
        const target = options.find(one => one.label === label) ?? options.find(one => one.id === label);
        if (!target) return { error: `option "${label}" not found in decision "${title}"` };
        await decisions.vote(hit.id, [target.id]);
        return { ok: true };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    }, question, option);
    if (!cast.ok) throw new Error(`${this.ctx.login}: dev.23 vote failed for "${question}": ${cast.error ?? "unknown"}`);
  }

  async answerReview(path: string, verdict: "approved" | "changes-requested"): Promise<void> {
    const to = verdict === "approved" ? "approved" : "changes-requested";
    const result = await this.activeHost().eval(async (target: string, next: string) => {
      const api = (window as unknown as { app: { plugins: { plugins: Record<string, { api?: { reviews?: { transition?: (path: string, to: string, options?: object) => Promise<unknown> } } } | undefined> } } })
        .app.plugins.plugins["orbit-identity"]?.api;
      if (typeof api?.reviews?.transition !== "function") return { error: "dev.23 review API unavailable" };
      try {
        await api.reviews.transition(target, next, { expected: "pending" });
        return { ok: true };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    }, path, to);
    if (!result.ok) throw new Error(`${this.ctx.login}: dev.23 review answer failed for ${path}: ${result.error ?? "unknown"}`);
  }

  async postComment(note: string, quote: string, text: string): Promise<void> {
    await this.request({ operation: "comment.post", path: note, selector: { quote }, text, agent });
  }

  async replyComment(text: string): Promise<void> {
    const [thread] = await this.threads();
    if (!thread) return;
    const { id: threadId, heads: expectedHeads } = await this.request<Thread>({ operation: "comment.thread", id: thread.id });
    await this.request({ operation: "comment.reply", threadId, expectedHeads, text, agent });
  }

  async revision(): Promise<string> {
    return (await git(this.ctx.vault, ["rev-parse", "HEAD"], this.ctx.home)).trim();
  }

  async remoteTip(): Promise<string> {
    const out = await git(this.ctx.vault, ["ls-remote", "--exit-code", "origin", "refs/heads/collab"], this.ctx.home);
    return out.trim().split(/\s+/)[0] ?? "";
  }

  async cutOff(): Promise<boolean> {
    this.savedRemoteUrl = (await git(this.ctx.vault, ["config", "--get", "remote.origin.url"], this.ctx.home)).trim();
    try {
      this.savedSshCommand = (await git(this.ctx.vault, ["config", "--get", "core.sshCommand"], this.ctx.home)).trim();
    } catch {
      this.savedSshCommand = null;
    }
    await git(this.ctx.vault, ["config", "core.sshCommand", OFFLINE_SSH], this.ctx.home);
    await git(this.ctx.vault, ["config", "remote.origin.url", "ssh://cut-off.invalid/repo.git"], this.ctx.home);
    try {
      await git(this.ctx.vault, ["ls-remote", "--exit-code", "origin", "refs/heads/collab"], this.ctx.home);
      return true;
    } catch {
      return false;
    }
  }

  async reconnect(): Promise<void> {
    if (this.savedRemoteUrl) {
      await git(this.ctx.vault, ["config", "remote.origin.url", this.savedRemoteUrl], this.ctx.home);
    }
    if (this.savedSshCommand !== null) {
      await git(this.ctx.vault, ["config", "core.sshCommand", this.savedSshCommand], this.ctx.home);
    } else {
      await git(this.ctx.vault, ["config", "--unset", "core.sshCommand"], this.ctx.home).catch(() => null);
    }
  }

  private async threads(): Promise<Thread[]> {
    const res = await this.request<{ threads: Thread[] }>({ operation: "comment.threads", state: "all", document: "any" });
    return res.threads;
  }

  private async syncSnapshot(): Promise<SyncSnapshot> {
    const host = this.activeHost();
    const rawStatus = (await syncStatus(host)) ?? {};
    const bar = await host.eval(() => {
      const node = document.querySelector<HTMLElement>(".status-bar .orbit-sync-status");
      if (!node || !node.getClientRects().length) return { text: "", label: "" };
      const text = node.querySelector(".orbit-sync-status-text")?.textContent?.trim() ?? node.textContent?.trim() ?? "";
      return { text, label: node.getAttribute("aria-label") ?? "" };
    });
    const state = typeof rawStatus.state === "string" ? rawStatus.state : "unknown";
    const unpushed = Number.isInteger(rawStatus.unpushed) ? (rawStatus.unpushed as number) : 0;
    const conflicts = Number.isInteger(rawStatus.conflicts) ? (rawStatus.conflicts as number) : 0;
    const saysSynced = state === "synced" || /^(已同步|Synced\b)/i.test(bar.label);
    const porcelain = await git(this.ctx.vault, ["status", "--porcelain", "--untracked-files=all", "-z"], this.ctx.home);
    const dirtyFiles = parseDirtyPaths(porcelain);
    const dirty = dirtyFiles.length > 0;
    let ahead = 0;
    try {
      ahead = Number((await git(this.ctx.vault, ["rev-list", "--count", "origin/collab..HEAD"], this.ctx.home)).trim()) || 0;
    } catch {
      ahead = 0;
    }
    return {
      state,
      saysSynced,
      statusText: bar.text,
      statusLabel: bar.label,
      unpushed,
      conflicts,
      onlyLocal: dirty || ahead > 0,
      dirty,
      dirtyFiles,
      ahead,
    };
  }

  private async readConflictsAndCards(note: string): Promise<{
    records: RawConflict[];
    panes: RenderedPane[];
    cards: string[];
    copies: RenderedCopy[];
  }> {
    const host = this.activeHost();
    const folder = dirname(note);
    return host.eval(async (rel: string, dir: string) => {
      const isVisible = (el: Element | null): boolean => {
        if (!el || !el.isConnected) return false;
        let cur: Element | null = el;
        while (cur && cur !== document.documentElement) {
          if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") return false;
          const cs = getComputedStyle(cur);
          if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return false;
          if (cs.clipPath === "inset(100%)") return false;
          const rect = cur.getBoundingClientRect();
          if ((cs.overflow === "hidden" || cs.overflow === "clip") && (rect.width === 0 || rect.height === 0)) return false;
          cur = cur.parentElement;
        }
        const rects = el.getClientRects();
        return rects.length > 0 && [...rects].some(r => r.width > 0 && r.height > 0);
      };
      const visibleText = (root: Element | null): string => {
        if (!isVisible(root)) return "";
        const walker = document.createTreeWalker(root!, NodeFilter.SHOW_TEXT);
        const parts: string[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) {
          const rawText = node.nodeValue ?? "";
          if (!rawText.length) continue;
          const parent = node.parentElement;
          if (!isVisible(parent)) continue;
          if (rawText.trim()) {
            const range = document.createRange();
            range.selectNodeContents(node);
            if (![...range.getClientRects()].some(r => r.width > 0 && r.height > 0)) continue;
          }
          parts.push(rawText);
        }
        return parts.join("").trim();
      };
      type SyncPlugin = {
        api?: { conflicts?: () => { id: string; path: string }[] };
        _store?: { get?: (id: string) => Record<string, unknown> | null; files?: Map<string, string> };
      };
      const w = window as unknown as {
        app: {
          plugins: { plugins: Record<string, SyncPlugin | undefined> };
          vault: {
            getFiles: () => { path: string }[];
            adapter: { exists: (p: string) => Promise<boolean>; read: (p: string) => Promise<string> };
          };
        };
      };
      const plugin = w.app.plugins.plugins["orbit-sync"];
      const summaries = (plugin?.api?.conflicts?.() ?? []).filter(entry => entry.path === rel);
      const records: RawConflict[] = [];
      for (const summary of summaries) {
        const rec = plugin?._store?.get?.(summary.id);
        if (!rec) continue;
        records.push({
          id: summary.id,
          path: rel,
          file: plugin?._store?.files?.get?.(summary.id) ?? `Collaboration/state/conflicts/${summary.id}.json`,
          ours: typeof rec.ours === "string" ? rec.ours : "",
          theirs: typeof rec.theirs === "string" ? rec.theirs : "",
          oursLogin: typeof rec.oursLogin === "string" ? rec.oursLogin : "",
          theirsLogin: typeof rec.theirsLogin === "string" ? rec.theirsLogin : "",
          copyPath: typeof rec.copyPath === "string" ? rec.copyPath : "",
        });
      }
      const cards: string[] = [];
      const panes: RenderedPane[] = [];
      const statusBtn = document.querySelector<HTMLElement>(".status-bar .orbit-sync-status");
      if (records.length && isVisible(statusBtn)) {
        const openPress = "click .status-bar .orbit-sync-status";
        statusBtn!.click();
        for (let i = 0; i < 12; i++) {
          await new Promise(resolve => setTimeout(resolve, 100));
          const panel = [...document.querySelectorAll<HTMLElement>(".modal.orbit-sync-panel")].pop() ?? null;
          if (isVisible(panel) && panel!.querySelector(".orbit-sync-card")) {
            for (const card of panel!.querySelectorAll<HTMLElement>(".orbit-sync-card")) {
              if (!isVisible(card)) continue;
              let press = openPress;
              const moreBtn = card.querySelector<HTMLElement>('button[data-action="show-more"]');
              if (isVisible(moreBtn) && moreBtn!.getAttribute("aria-expanded") === "false") {
                moreBtn!.click();
                press = `${openPress}, click Show more`;
                await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              }
              const cardText = visibleText(card);
              if (cardText) cards.push(cardText);
              const conflictId = card.dataset.conflict ?? "";
              for (const pane of card.querySelectorAll<HTMLElement>(".orbit-sync-pane")) {
                if (!isVisible(pane)) continue;
                const label = visibleText(pane.querySelector(".orbit-sync-pane-label"));
                const text = visibleText(pane.querySelector(".orbit-sync-pane-text"));
                if (text) panes.push({ conflictId, label, text, press });
              }
            }
            break;
          }
        }
        document.querySelectorAll<HTMLElement>(".modal.orbit-sync-panel").forEach(panel => {
          panel.parentElement?.querySelector<HTMLElement>(".modal-close-button")?.click();
        });
      }
      const copyPaths = new Set<string>(records.map(r => r.copyPath).filter(Boolean));
      for (const file of w.app.vault.getFiles()) {
        if (file.path !== rel && file.path.startsWith(`${dir}/`) && /conflict/i.test(file.path)) {
          copyPaths.add(file.path);
        }
      }
      const copies: RenderedCopy[] = [];
      for (const path of copyPaths) {
        if (await w.app.vault.adapter.exists(path)) {
          copies.push({ path, text: await w.app.vault.adapter.read(path), uiShown: false });
        }
      }
      return { records, panes, cards, copies };
    }, note, folder);
  }

  async look(note: string): Promise<Look> {
    const sync = await this.syncSnapshot();
    const text = (await readNote(this.activeHost(), note)) ?? "";
    const expectedLines = renderedBodyLines(text);
    const noteShown = (await pollUntil(async () => {
      const visible = await readVisibleNoteFromHost(this.activeHost(), note);
      if (!visible.length || hasMarkers(visible)) return null;
      const shownLines = renderedBodyLines(visible);
      if (shownLines.length === expectedLines.length && shownLines.every((line, index) => line === expectedLines[index])) {
        return visible;
      }
      return null;
    }, { tries: 10, waitMs: 120 })) ?? (await readVisibleNoteFromHost(this.activeHost(), note));
    let blame: BlameLine[] = [];
    try {
      const rawBlame = await git(this.ctx.vault, ["blame", "--porcelain", "--", note], this.ctx.home);
      blame = parseBlame(rawBlame);
    } catch {
      blame = [];
    }
    const found = await this.threads();
    const comments: Comment[] = found.flatMap(thread =>
      thread.comments.map(({ id, parentId, author, body }) => ({ id, parent: parentId, author, words: body }))
    );
    await pollUntil(async () => ((await readVisibleCommentsFromHost(this.activeHost(), this.ctx.login)).length === comments.length ? true : null), { tries: 12, waitMs: 250 });
    const shownComments = await readVisibleCommentsFromHost(this.activeHost(), this.ctx.login);
    const shown = shownComments.map(entry => entry.words);
    const { records, panes, cards, copies } = await this.readConflictsAndCards(note);

    const places: WordingPlace[] = blame
      .filter(entry => entry.line.trim().length > 0)
      .map(entry => ({
        place: `note:${note}`,
        words: entry.line,
        author: entry.author,
        uiShown: noteShown.includes(entry.line.trim()),
      }));

    const fileById = new Map(records.map(rec => [rec.id, rec.file]));
    for (const pane of panes) {
      const file = fileById.get(pane.conflictId) ?? `Collaboration/state/conflicts/${pane.conflictId || "unknown"}.json`;
      places.push({
        place: `conflict:${file} (Sync panel)`,
        words: pane.text,
        author: parseConflictPaneAuthor(pane.label, this.ctx.login),
        uiShown: true,
        press: pane.press,
      });
    }
    for (const rec of records) {
      const place = `conflict:${rec.file} (Sync panel)`;
      const recPanes = panes.filter(p => !p.conflictId || p.conflictId === rec.id);
      if (rec.ours.trim() && !recPanes.some(p => p.text.includes(rec.ours.trim()))) {
        places.push({ place, words: rec.ours, author: rec.oursLogin, uiShown: false });
      }
      if (rec.theirs.trim() && !recPanes.some(p => p.text.includes(rec.theirs.trim()))) {
        places.push({ place, words: rec.theirs, author: rec.theirsLogin, uiShown: false });
      }
    }
    for (const copy of copies) {
      const matched = records.find(r => r.copyPath === copy.path);
      places.push({
        place: `copy:${copy.path}`,
        words: copy.text,
        author: matched?.theirsLogin ?? "",
        uiShown: copy.uiShown,
        ...(copy.press ? { press: copy.press } : {}),
      });
    }

    return {
      threads: found.length,
      comments,
      shown,
      shownComments,
      note: text,
      noteShown,
      blame,
      places,
      conflictCards: cards,
      sync,
    };
  }

  async lookVault(readPaths: string[]): Promise<Look> {
    const base = await this.look(DAY_OPEN_NOTE);
    const scanned = await scanSharedVault(this.ctx.vault);
    const notes: Record<string, string> = {};
    for (const rel of readPaths) {
      try {
        notes[rel] = await readFile(join(this.ctx.vault, rel), "utf8");
      } catch {}
    }
    const records = await this.activeHost().eval(async () => {
      type IdentityApi = { request?: (body: object) => Promise<unknown>; reviews?: { list?: () => Array<{ path?: string; state?: string; round?: number }> } };
      type DecisionsApi = { request?: (body: object) => Promise<unknown> };
      const plugins = (window as unknown as { app: { plugins: { plugins: Record<string, { api?: IdentityApi & DecisionsApi } | undefined> } } }).app.plugins.plugins;
      const identity = plugins["orbit-identity"]?.api, decisions = plugins["orbit-decisions"]?.api;
      const normalize = (state?: string): string => {
        if (state === "pending") return "waiting";
        if (state === "changes-requested") return "sent-back";
        return state ?? "";
      };
      const out: {
        tasks: Array<{ id: string; text: string; author: string; state: string }>;
        decisions: Array<{ id: string; text: string; author: string; state: string; ballots: Array<{ voter: string; labels: string[] }> }>;
        reviews: Array<{ path: string; state: string; round: number; answers: Array<{ person: string; state: string }> }>;
      } = { tasks: [], decisions: [], reviews: [] };
      try {
        const rows = identity?.request ? await identity.request({ operation: "workspace.query", kind: "task" }) : [];
        out.tasks = (Array.isArray(rows) ? rows : []).map((row: { id?: string; values?: { title?: string; author?: string; createdBy?: string; owner?: string; status?: string } }) => ({
          id: String(row?.id ?? ""), text: String(row?.values?.title ?? ""),
          author: String(row?.values?.author ?? row?.values?.createdBy ?? row?.values?.owner ?? ""),
          state: String(row?.values?.status ?? ""),
        }));
      } catch {}
      try {
        const listed = decisions?.request ? await decisions.request({ operation: "decision.query", results: true, limit: 500 }) as { decisions?: Array<{ id?: string; title?: string; owner?: string; phase?: string; tally?: { ballots?: Array<{ actor?: string; choices?: string[] }> } }> } : null;
        out.decisions = (listed?.decisions ?? []).map(row => ({
          id: String(row.id ?? ""), text: String(row.title ?? ""), author: String(row.owner ?? ""), state: String(row.phase ?? ""),
          ballots: (row.tally?.ballots ?? []).map(ballot => ({ voter: String(ballot.actor ?? ""), labels: (ballot.choices ?? []).map(String) })),
        }));
      } catch {}
      try {
        const rows = identity?.reviews?.list?.() ?? [];
        out.reviews = rows.map(row => ({ path: String(row.path ?? ""), state: normalize(row.state), round: Number(row.round ?? 0), answers: [] }));
      } catch {}
      return out;
    });
    return {
      ...base,
      vaultFiles: scanned.map(({ path, sha256, size }) => ({ path, sha256, size })),
      notes,
      tasks: records.tasks,
      decisions: records.decisions,
      reviews: records.reviews,
    };
  }
}

export class OrbitAdapter implements PeerAdapter {
  readonly name: AdapterName = "orbit";
  private readonly ctx: AdapterContext;
  private readonly gaps: UnprovenGap[] = [];
  private host: Host | null = null;
  private savedSshCommand: string | null = null;
  private savedHomeGitconfig: string | null = null;
  private lastNote = "";
  private lastConflict: { conflict: string; first: string; second: string } | null = null;
  private choice: ConflictChoiceEvidence | null = null;

  constructor(ctx: AdapterContext) {
    this.ctx = ctx;
  }

  private recordGap(gap: UnprovenGap): void {
    const key = `${gap.capability}:${gap.step ?? ""}`;
    if (!this.gaps.some(existing => `${existing.capability}:${existing.step ?? ""}` === key)) {
      this.gaps.push(gap);
    }
  }

  unproven(): UnprovenGap[] {
    return this.gaps.map(gap => ({ ...gap }));
  }

  private activeHost(): Host {
    if (!this.host) throw new Error(`${this.ctx.login}: Obsidian is not running`);
    return this.host;
  }

  private async orbitRequest<T>(
    operation: string,
    input: Record<string, unknown> = {},
    press = false,
    expect?: string
  ): Promise<{ ok: true; value: T } | { ok: false; error: string; code?: string }> {
    return this.activeHost().eval(async (op: string, payload: Record<string, unknown>, withPress: boolean, wantExpect: string | undefined) => {
      type OrbitKernel = {
        named: (name: string) => unknown;
        press?: () => unknown;
        me: { call: (opDef: unknown, input: unknown, options?: { press?: unknown; expect?: unknown }) => Promise<{ out?: unknown }> };
      };
      type OrbitPlugin = { running?: { orbit?: OrbitKernel } };
      const plugin = (window as unknown as { app: { plugins: { plugins: Record<string, OrbitPlugin | undefined> } } }).app.plugins.plugins["orbit"];
      const orbit = plugin?.running?.orbit;
      if (!orbit || typeof orbit.named !== "function" || typeof orbit.me?.call !== "function") {
        return { ok: false as const, error: `orbit kernel unavailable for ${op}` };
      }
      try {
        const options = (withPress && orbit.press) || wantExpect
          ? { ...(withPress && orbit.press ? { press: orbit.press() } : {}), ...(wantExpect ? { expect: wantExpect } : {}) }
          : undefined;
        const res = await orbit.me.call(orbit.named(op), payload, options);
        return { ok: true as const, value: JSON.parse(JSON.stringify(res?.out ?? null)) as T };
      } catch (error) {
        const err = error as { code?: string; message?: string; says?: { en?: string } };
        const detail = err?.says?.en ? `${err.code ?? "refused"}: ${err.says.en}` : (err?.message ?? String(error));
        return { ok: false as const, error: detail, ...(err?.code ? { code: err.code } : {}) };
      }
    }, operation, input, press, expect);
  }

  private async waitKernelReady(host: Host): Promise<void> {
    const waitRunning = async (label: string): Promise<void> => {
      const ready = await pollUntil(async () => {
        const ok = await host.eval(() => {
          const plugin = (window as unknown as { app?: { plugins?: { plugins?: { orbit?: { running?: { orbit?: unknown } } } } } }).app?.plugins?.plugins?.orbit;
          return Boolean(plugin?.running?.orbit);
        });
        return ok ? true : null;
      }, { tries: 120, waitMs: 250 });
      if (!ready) throw new Error(`${this.ctx.login}: orbit kernel did not start within 30 s (${label})`);
    };
    await waitRunning("boot");
    if (await host.eval(resolvePendingIdentity)) await waitRunning("after-pending-identity");

    await host.eval(async () => {
      const w = window as unknown as { app: { plugins: { plugins: { orbit?: { running?: { orbit?: { still?: () => Promise<void> } } } } } } };
      await w.app.plugins.plugins.orbit?.running?.orbit?.still?.();
      for (let i = 0; i < 40; i++) {
        if (document.querySelector(".orbit-setting-sheet")) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const sheet = document.querySelector(".orbit-setting-sheet");
      if (!sheet) return;
      sheet.closest(".orbit-dialog")?.querySelector<HTMLElement>(".orbit-dialog-controls > button")?.click();
      for (let i = 0; i < 40; i++) {
        if (!document.querySelector(".orbit-setting-sheet, .orbit-dialog")) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    });
  }

  private async launch(firstBoot: boolean, options: { openNote: string; openQuote: string }) {
    this.lastNote = options.openNote;
    const plugins: string[] = JSON.parse(await readFile(join(this.ctx.vault, ".obsidian/community-plugins.json"), "utf8"));
    if (firstBoot) {
      await prepareProfile(this.ctx.userdata);
      const appJsonPath = join(this.ctx.vault, ".obsidian/app.json");
      try {
        const current = JSON.parse(await readFile(appJsonPath, "utf8")) as Record<string, unknown>;
        current.userName = this.ctx.login;
        await writeFile(appJsonPath, JSON.stringify(current, null, 2) + "\n");
      } catch {
        await writeFile(appJsonPath, JSON.stringify({ userName: this.ctx.login }, null, 2) + "\n");
      }
    }
    const device = {
      name: this.ctx.login,
      home: this.ctx.home,
      userdata: this.ctx.userdata,
      vault: this.ctx.vault,
      port: await freePort(),
      log: this.ctx.logFile,
    };
    const host = new Host(device, { log: this.ctx.log });
    this.host = host;
    await host.launch({ earlyAttach: !firstBoot });
    await host.openVault();
    if (firstBoot) await host.eval(seedGuideOffProfile, guideOffSettings(), false);
    const { missing } = await host.enablePlugins(plugins);
    if (missing.length) throw new Error(`plugins that did not start: ${missing.join(", ")}`);
    await this.waitKernelReady(host);
    if (firstBoot) {
      await host.eval(async (login: string) => {
        const plugin = (window as unknown as {
          app?: {
            plugins?: {
              plugins?: {
                orbit?: {
                  changePerson?: (target: { kind: "signIn"; name: string; called?: string }) => Promise<unknown>;
                  ready?: Promise<unknown>;
                };
              };
            };
          };
        }).app?.plugins?.plugins?.orbit;
        if (typeof plugin?.changePerson !== "function") return false;
        await plugin.changePerson({ kind: "signIn", name: login, called: login });
        await plugin.ready;
        return true;
      }, this.ctx.login);
      await this.waitKernelReady(host);
      if (this.ctx.founding === false && this.ctx.autoTrust === true) await this.trustPeer();
      await startOrbitTeam((operation, input, press) => this.orbitRequest(operation, input, press), { canFound: this.ctx.founding !== false });
      await pollUntil(async () => {
        const now = await this.orbitRequest<{ phase?: string }>("sync.now", {});
        if (!now.ok) return true;
        const phase = now.value?.phase ?? "";
        if (phase === "settled" || phase === "stopped" || phase === "failed" || phase === "offline") return true;
        return null;
      }, { tries: 12, waitMs: 500 });
    }
    await openAndPlaceCursor(host, options.openNote, options.openQuote);
  }

  async start(options: { openNote: string; openQuote: string }): Promise<void> {
    await this.launch(true, options);
  }

  async reopen(options: { openNote: string; openQuote: string }): Promise<void> {
    await this.launch(false, options);
  }

  async quit(): Promise<{ gone: boolean; portClosed: boolean }> {
    if (!this.host) return { gone: true, portClosed: true };
    const host = this.host;
    this.host = null;
    return host.quit();
  }

  async ownsApp(): Promise<boolean> {
    const host = this.activeHost();
    const { port } = host.device;
    const listener = Number(execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }));
    const proc = (await listProcesses()).find(row => row.pid === listener);
    const base = await host.eval(() => (window as unknown as { app: { vault: { adapter: { basePath: string } } } }).app.vault.adapter.basePath);
    return listener === host.pid && proc !== undefined && ownsProcess(proc.command, this.ctx.userdata) && base === this.ctx.vault;
  }

  async person(): Promise<string> {
    return this.ctx.login;
  }

  async personId(): Promise<string> {
    if (!this.host) return "";
    return this.activeHost().eval(() => {
      const running = (window as unknown as { app?: { plugins?: { plugins?: { orbit?: { running?: { host?: { person?: { id?: string } } } } } } } }).app?.plugins?.plugins?.orbit?.running;
      return running?.host?.person?.id ?? "";
    });
  }

  async trustPeer(): Promise<void> {
    const other = this.ctx.otherLogin;
    if (!other) return;
    for (let attempt = 0; attempt < 60; attempt++) {
      const listed = await this.orbitRequest<Array<{ source: string; person?: string | null; whose?: string | null; is?: string }>>("identity.list-devices", {});
      if (!listed.ok) throw new Error(this.ctx.login + ": identity.list-devices failed: " + listed.error);
      const rows = listed.value.filter(row => (row.person === other || row.whose === other) && row.is !== "gone" && row.is !== "stopped");
      const waiting = rows.filter(row => row.is === "waiting");
      if (rows.length && !waiting.length) return;
      if (waiting.length) {
        for (const row of waiting) {
          const trusted = await this.orbitRequest("identity.trust-device", { key: row.source, person: other }, true);
          if (!trusted.ok) throw new Error(this.ctx.login + ": identity.trust-device failed: " + trusted.error);
        }
        await this.orbitRequest("sync.now", {});
        continue;
      }
      await this.orbitRequest("sync.now", {});
      await new Promise<void>(resolve => setTimeout(resolve, 250));
    }
    throw new Error(this.ctx.login + ": the device of " + other + " never appeared to trust");
  }

  async rights(check: RightsCheck): Promise<Partial<RightsEvidence>> {
    type TeamStatus = { maintains?: boolean | null; maintainers?: string[]; protection?: { topLevel?: boolean } };
    const teamStatus = async () => {
      const res = await this.orbitRequest<TeamStatus>("guard.team-status", {});
      return res.ok ? res.value : null;
    };
    if (check === "self-promote") {
      const own = await this.orbitRequest<{ person?: string }>("identity.get", {});
      const person = own.ok ? String(own.value?.person ?? "") : "";
      const attempt = await this.orbitRequest("guard.hand-over-maintainers", { add: [person] }, true);
      const after = await teamStatus();
      return {
        joinerPerson: person,
        selfPromoteRefused: !attempt.ok,
        selfPromoteError: attempt.ok ? "" : attempt.error,
        joinerMaintainsBefore: after ? after.maintains ?? null : null,
        joinerMaintainersBefore: after?.maintainers ?? [],
      };
    }
    if (check === "maintainers") {
      const status = await teamStatus();
      return { adminMaintains: status ? status.maintains ?? null : null, adminMaintainers: status?.maintainers ?? [] };
    }
    if (check === "appoint-maintainer") {
      const other = this.ctx.otherLogin ?? "";
      const res = await this.orbitRequest("guard.hand-over-maintainers", { add: [other] }, true);
      return { appointed: res.ok, appointedError: res.ok ? "" : res.error };
    }
    if (check === "accept-appointment") {
      const status = await teamStatus();
      return { joinerMaintainsAppointed: status ? status.maintains ?? null : null, joinerMaintainersAppointed: status?.maintainers ?? [] };
    }
    if (check === "remove-maintainer") {
      const other = this.ctx.otherLogin ?? "";
      const res = await this.orbitRequest("guard.hand-over-maintainers", { remove: [other] }, true);
      return { removedMaintainer: res.ok, removedMaintainerError: res.ok ? "" : res.error };
    }
    if (check === "after-removal") {
      const status = await teamStatus();
      const attempt = await this.orbitRequest("guard.update-protection", { topLevel: false }, true);
      return {
        joinerMaintainsAfter: status ? status.maintains ?? null : null,
        joinerMaintainersAfter: status?.maintainers ?? [],
        removedWriteRefused: !attempt.ok,
        removedWriteError: attempt.ok ? "" : attempt.error,
      };
    }
    if (check === "observe-removed") {
      const status = await teamStatus();
      return { adminMaintainersAfter: status?.maintainers ?? [] };
    }
    throw new Error("unknown rights check " + check);
  }

  async pauseSync(): Promise<void> {
    const paused = await this.orbitRequest("sync.pause", {});
    if (!paused.ok) throw new Error(`${this.ctx.login}: sync.pause failed: ${paused.error}`);
    const settled = await pollUntil(async () => {
      const status = await this.orbitRequest<{ paused?: unknown }>("sync.status", {});
      return status.ok && status.value?.paused ? true : null;
    }, { tries: 15, waitMs: 200 });
    if (!settled) throw new Error(`${this.ctx.login}: sync.status did not report paused after sync.pause`);
  }

  async resumeSync(): Promise<void> {
    const resumed = await this.orbitRequest("sync.resume", {});
    if (!resumed.ok) throw new Error(`${this.ctx.login}: sync.resume failed: ${resumed.error}`);
    const settled = await pollUntil(async () => {
      const status = await this.orbitRequest<{ paused?: unknown }>("sync.status", {});
      return status.ok && !status.value?.paused ? true : null;
    }, { tries: 15, waitMs: 200 });
    if (!settled) throw new Error(`${this.ctx.login}: sync.status still reported paused after sync.resume`);
  }

  async captureScreenshot(name: string): Promise<string | null> {
    return captureScreenshotFromHost(this.activeHost(), name, this.ctx.log, this.ctx.shots === true);
  }

  async syncOnce(): Promise<SyncSnapshot> {
    await this.orbitRequest("sync.now", {});
    return this.syncSnapshot(this.lastNote);
  }

  async waitAutoSync(options: { tries?: number; waitMs?: number } = {}): Promise<SyncSnapshot> {
    const tries = options.tries ?? 20;
    const waitMs = options.waitMs ?? 1000;
    let stuckHeld = 0;
    await pollUntil(async () => {
      const snap = await this.syncSnapshot(this.lastNote);
      if (!snap.onlyLocal && snap.saysSynced) return true;
      if (snap.state.startsWith("stopped") || snap.state.startsWith("failed")) return true;
      if (snap.state.includes("held:type-off") || snap.state.includes("held:clash")) {
        stuckHeld += 1;
        if (stuckHeld >= 4) return true;
      }
      return null;
    }, { tries, waitMs });
    return this.syncSnapshot(this.lastNote);
  }

  async pull(options: { note: string; goal: PullGoal; rememberedRevision?: string; tries?: number; waitMs?: number }): Promise<void> {
    this.lastNote = options.note;
    if (options.goal.revisionChanged && !options.rememberedRevision) {
      this.recordGap({ capability: "revision", step: "pull", reason: ORBIT_CARRIER_GAPS.revision });
    }
    const tries = options.tries ?? (options.goal.vaultWide ? 14 : 10);
    const waitMs = options.waitMs ?? 1000;
    let stuckHeld = 0;
    await pollUntil(async () => {
      await this.orbitRequest("sync.now", {});
      const snap = await this.syncSnapshot(options.note);
      if (snap.state.startsWith("stopped") || snap.state.startsWith("failed")) return true;
      if (snap.state.includes("held:later") || snap.state.includes("held:type-off") || snap.state.includes("held:clash")) {
        stuckHeld += 1;
        if (stuckHeld >= 2) return true;
      } else if (snap.state.includes("held:")) {
        stuckHeld += 1;
        if (stuckHeld >= 4) return true;
      }
      if (snap.conflicts > 0 && !snap.onlyLocal && !snap.dirty && snap.unpushed === 0) return true;
      if (snap.onlyLocal || !snap.saysSynced) return null;
      if (options.goal.vaultWide) {
        const remote = await this.remoteTip().catch(() => "");
        const shared = await this.orbitRef("shared");
        if (remote && shared && remote !== shared) return null;
      }
      if (options.goal.comments !== undefined && !this.gaps.some(g => g.capability === "comments")) {
        const read = await this.readOrbitComments(options.note || DAY_OPEN_NOTE);
        if (read.available && read.comments.length < options.goal.comments) return null;
      }
      return true;
    }, { tries, waitMs });
  }

  async appendNote(path: string, text: string): Promise<void> {
    await appendNoteInHost(this.activeHost(), path, text);
  }

  async createNote(path: string, content: string): Promise<void> {
    await createNoteInHost(this.activeHost(), path, content);
  }

  async renameNote(from: string, to: string): Promise<void> {
    await renameAbstractInHost(this.activeHost(), from, to);
  }

  async moveFolder(from: string, to: string): Promise<void> {
    await renameAbstractInHost(this.activeHost(), from, to);
  }

  async deleteNote(path: string): Promise<void> {
    await deleteNoteInHost(this.activeHost(), path);
  }

  async createTask(title: string): Promise<void> {
    const res = await this.orbitRequest<{ task?: string }>("task.create", { title });
    if (!res.ok) {
      this.recordGap({ capability: "tasks", step: "createTask", reason: `task.create refused: ${res.error}` });
    }
  }

  async createDecision(question: string, options: string[]): Promise<void> {
    const res = await this.orbitRequest<{ decision?: string }>("decision.create", {
      question,
      options: options.map(words => ({ words })),
      open: true,
    });
    if (!res.ok) {
      this.recordGap({ capability: "decisions", step: "createDecision", reason: `decision.create refused: ${res.error}` });
    }
  }

  async finishTask(title: string): Promise<void> {
    const listed = await this.orbitRequest<{ tasks?: Array<{ key: string; title: string }> }>("task.list", { search: title, in: "all", limit: 50 });
    const hit = listed.ok ? listed.value?.tasks?.find(task => task.title === title) : undefined;
    if (!hit) {
      this.recordGap({ capability: "tasks", step: "finishTask", reason: listed.ok ? `task "${title}" not found` : `task.list refused: ${listed.error}` });
      return;
    }
    const got = await this.orbitRequest<{ revision?: string }>("task.get", { task: hit.key });
    const revision = got.ok ? got.value?.revision : undefined;
    const done = await this.orbitRequest("task.finish", { tasks: [hit.key] }, true, revision);
    if (!done.ok) this.recordGap({ capability: "tasks", step: "finishTask", reason: `task.finish refused: ${done.error}` });
  }

  async voteDecision(question: string, option: string): Promise<void> {
    const listed = await this.orbitRequest<{ decisions?: Array<{ key: string; question: string }> }>("decision.list", { search: question, limit: 50 });
    const hit = listed.ok ? listed.value?.decisions?.find(row => row.question === question) : undefined;
    if (!hit) {
      this.recordGap({ capability: "decisions", step: "voteDecision", reason: listed.ok ? `decision "${question}" not found` : `decision.list refused: ${listed.error}` });
      return;
    }
    const got = await this.orbitRequest<{ wording?: string; options?: Array<{ id: string; words: string }> }>("decision.get", { decision: hit.key });
    const target = got.ok ? got.value?.options?.find(one => one.words === option) : undefined;
    if (!target || !got.ok) {
      this.recordGap({ capability: "decisions", step: "voteDecision", reason: got.ok ? `option "${option}" not found` : `decision.get refused: ${got.error}` });
      return;
    }
    const voted = await this.orbitRequest("decision.vote", { decision: hit.key, wording: got.value?.wording ?? "", options: [target.id] }, true);
    if (!voted.ok) this.recordGap({ capability: "decisions", step: "voteDecision", reason: `decision.vote refused: ${voted.error}` });
  }

  async answerReview(path: string, verdict: "approved" | "changes-requested"): Promise<void> {
    if (verdict === "approved") {
      const res = await this.orbitRequest("review.approve", { path }, true);
      if (!res.ok) this.recordGap({ capability: "reviews", step: "answerReview", reason: `review.approve refused: ${res.error}` });
    } else {
      const res = await this.orbitRequest("review.send-back", { path, reason: "The planned changes are needed." }, true);
      if (!res.ok) this.recordGap({ capability: "reviews", step: "answerReview", reason: `review.send-back refused: ${res.error}` });
    }
  }

  async editNote(note: string, anchor: string, replacement: string): Promise<void> {
    this.lastNote = note;
    const ok = await this.activeHost().eval(async (rel: string, find: string, next: string) => {
      const vault = (window as unknown as { app: { vault: { getAbstractFileByPath: (p: string) => unknown; process: (f: unknown, fn: (t: string) => string) => Promise<string> } } }).app.vault;
      const file = vault.getAbstractFileByPath(rel);
      if (!file) throw new Error(`note not found: ${rel}`);
      let replaced = false;
      await vault.process(file, text => {
        if (!text.includes(find)) throw new Error(`anchor not found in ${rel}: ${find}`);
        replaced = true;
        return text.replace(find, next);
      });
      return replaced;
    }, note, anchor, replacement);
    if (!ok) throw new Error(`could not edit ${note}`);
    await this.activeHost().eval(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  }

  async postComment(note: string, _quote: string, text: string): Promise<void> {
    this.lastNote = note;
    const ensured = await this.orbitRequest<{ file?: string }>("document.ensure-key", { path: note });
    if (!ensured.ok || !ensured.value?.file) {
      this.recordGap({ capability: "comments", step: "comment", reason: ensured.ok ? "document.ensure-key returned no file key" : `document.ensure-key failed: ${ensured.error}` });
      return;
    }
    const created = await this.orbitRequest<{ thread?: string; comment?: string }>("comment.create", {
      on: { item: ensured.value.file },
      text,
    });
    if (!created.ok || !created.value?.thread) {
      this.recordGap({ capability: "comments", step: "comment", reason: created.ok ? "comment.create returned no thread" : `comment.create refused: ${created.error}` });
      return;
    }
    await this.orbitRequest("comment.open", { thread: created.value.thread, ...(created.value.comment ? { comment: created.value.comment } : {}) });
  }

  async replyComment(text: string): Promise<void> {
    const read = await this.readOrbitComments(this.lastNote);
    const thread = read.available && read.threadIds.length === 1 ? read.threadIds[0] : undefined;
    const question = read.available && read.comments.length === 1 ? read.comments[0] : undefined;
    if (!thread || !question || question.parent !== null) {
      this.recordGap({ capability: "comments", step: "reply", reason: read.available ? "no unique question available for comment.reply" : read.error });
      return;
    }
    const replied = await this.orbitRequest<{ comment?: string }>("comment.reply", { thread, after: question.id, text });
    if (!replied.ok) {
      this.recordGap({ capability: "comments", step: "reply", reason: `comment.reply refused: ${replied.error}` });
      return;
    }
    await this.orbitRequest("comment.open", { thread, ...(replied.value?.comment ? { comment: replied.value.comment } : {}) });
  }

  async revision(): Promise<string> {
    this.recordGap({ capability: "revision", step: "revision", reason: ORBIT_CARRIER_GAPS.revision });
    return "";
  }

  async remoteTip(): Promise<string> {
    const out = await git(this.ctx.vault, ["ls-remote", "--exit-code", "origin", "refs/heads/collab"], this.ctx.home);
    return out.trim().split(/\s+/)[0] ?? "";
  }

  async cutOff(): Promise<boolean> {
    if (this.ctx.localRemote) {
      const broken = join(dirname(this.ctx.localRemote.link), "cut-off-nowhere.git");
      await rm(this.ctx.localRemote.link, { force: true });
      await symlink(broken, this.ctx.localRemote.link);
    } else {
      try {
        this.savedSshCommand = (await git(this.ctx.vault, ["config", "--get", "core.sshCommand"], this.ctx.home)).trim();
      } catch {
        this.savedSshCommand = null;
      }
      const gitconfigPath = join(this.ctx.home, ".gitconfig");
      try {
        this.savedHomeGitconfig = await readFile(gitconfigPath, "utf8");
      } catch {
        this.savedHomeGitconfig = null;
      }
      await git(this.ctx.vault, ["config", "core.sshCommand", OFFLINE_SSH], this.ctx.home);
      await writeFile(gitconfigPath, `[core]\n\tsshCommand = ${OFFLINE_SSH}\n`);
    }
    try {
      await git(this.ctx.vault, ["ls-remote", "--exit-code", "origin", "refs/heads/collab"], this.ctx.home);
      return true;
    } catch {
      return false;
    }
  }

  async reconnect(): Promise<void> {
    if (this.ctx.localRemote) {
      await rm(this.ctx.localRemote.link, { force: true });
      await symlink(this.ctx.localRemote.target, this.ctx.localRemote.link);
      return;
    }
    if (this.savedSshCommand !== null) {
      await git(this.ctx.vault, ["config", "core.sshCommand", this.savedSshCommand], this.ctx.home);
    } else {
      await git(this.ctx.vault, ["config", "--unset", "core.sshCommand"], this.ctx.home).catch(() => null);
    }
    const gitconfigPath = join(this.ctx.home, ".gitconfig");
    if (this.savedHomeGitconfig !== null) {
      await writeFile(gitconfigPath, this.savedHomeGitconfig);
    } else {
      await writeFile(gitconfigPath, this.ctx.sshCommand ? `[core]\n\tsshCommand = ${this.ctx.sshCommand}\n` : "");
    }
  }

  private async orbitRef(suffix: "shared" | "common"): Promise<string> {
    try {
      const out = (await git(this.ctx.vault, ["for-each-ref", "--format=%(objectname)", `refs/orbit/*/${suffix}`], this.ctx.home)).trim();
      const first = out.split("\n").map(line => line.trim()).find(Boolean);
      if (first) return first;
    } catch {}
    try {
      return (await git(this.ctx.vault, ["rev-parse", "HEAD"], this.ctx.home)).trim();
    } catch {
      return "";
    }
  }

  private async blobAt(commit: string, relPath: string): Promise<string | null> {
    if (!commit) return null;
    try {
      return (await git(this.ctx.vault, ["rev-parse", `${commit}:${relPath}`], this.ctx.home)).trim();
    } catch {
      return null;
    }
  }

  private async treeOids(commit: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!commit) return map;
    try {
      const raw = await git(this.ctx.vault, ["ls-tree", "-r", "-z", commit], this.ctx.home);
      for (const entry of raw.split("\0")) {
        if (!entry) continue;
        const tab = entry.indexOf("\t");
        if (tab < 0) continue;
        const meta = entry.slice(0, tab).split(" ");
        const oid = meta[2] ?? "";
        const path = entry.slice(tab + 1);
        if (!path || path.startsWith(".obsidian/") || path.startsWith(".agents/") || path.startsWith("私有/")) continue;
        if (oid) map.set(path, oid);
      }
    } catch {}
    return map;
  }

  private async localUnsentFiles(note: string): Promise<string[]> {
    const shared = await this.orbitRef("shared");
    const common = await this.orbitRef("common");
    if (!note) {
      const [scanned, sharedMap, commonMap] = await Promise.all([
        scanSharedVault(this.ctx.vault),
        this.treeOids(shared),
        this.treeOids(common),
      ]);
      const localMap = new Map(scanned.map(entry => [entry.path, entry.gitBlobOid]));
      const allPaths = new Set([...localMap.keys(), ...sharedMap.keys(), ...commonMap.keys()]);
      const unsent: string[] = [];
      for (const rel of allPaths) {
        if (rel.startsWith(".agents/") || rel.startsWith(".obsidian/")) continue;
        const localOid = localMap.get(rel) ?? null;
        const sharedOid = sharedMap.get(rel) ?? null;
        const commonOid = commonMap.get(rel) ?? null;
        if (localOid !== sharedOid && localOid !== commonOid) unsent.push(rel);
      }
      return unsent.sort();
    }
    const candidates = new Set<string>([note]);
    try {
      const entries = await readdir(join(this.ctx.vault, "Orbit-Ob/log"), { recursive: true });
      for (const entry of entries) {
        const rel = String(entry).replaceAll("\\", "/");
        if (rel.endsWith(".jsonl")) candidates.add(`Orbit-Ob/log/${rel}`);
      }
    } catch {}
    const unsent: string[] = [];
    for (const rel of candidates) {
      let localOid: string | null = null;
      try {
        localOid = (await git(this.ctx.vault, ["hash-object", "--", rel], this.ctx.home)).trim();
      } catch {
        localOid = null;
      }
      const [sharedOid, commonOid] = await Promise.all([this.blobAt(shared, rel), this.blobAt(common, rel)]);
      if (localOid !== sharedOid && localOid !== commonOid) unsent.push(rel);
    }
    return unsent;
  }

  private async syncSnapshot(note: string): Promise<SyncSnapshot> {
    let res = await this.orbitRequest<{
      phase?: string;
      waiting?: number;
      held?: number;
      conflicts?: number;
      asks?: number;
      cause?: string | null;
      file?: { at?: string; says?: { en?: string; zh?: string } | null } | null;
    }>("sync.status", note ? { file: note } : {});
    if (!res.ok && note && res.code === "missing") {
      res = await this.orbitRequest("sync.status", {});
    }
    if (!res.ok) {
      this.recordGap({ capability: "sync-status", step: "look", reason: `${ORBIT_CARRIER_GAPS.syncStatus}: ${res.error}` });
    }
    const heldRes = await this.orbitRequest<{
      total?: number;
      files?: Array<{ path: string; why: string; says?: { en?: string; zh?: string } }>;
    }>("sync.held", {});
    const heldFiles = heldRes.ok && Array.isArray(heldRes.value?.files) ? heldRes.value.files : [];
    const noteHeld = note ? heldFiles.find(entry => entry.path === note) : heldFiles[0];
    if (noteHeld && noteHeld.why === "later") {
      this.recordGap({
        capability: "incoming-notes",
        step: "look",
        reason: `incoming note changes wait for carrier-notes-2 (held why=later: ${noteHeld.says?.en ?? ""})`,
      });
    }

    const status = res.ok ? res.value : {};
    const phase = typeof status.phase === "string" ? status.phase : "unknown";
    const waiting = Number.isInteger(status.waiting) ? (status.waiting as number) : 0;
    const heldCount = Number.isInteger(status.held) ? (status.held as number) : 0;
    const conflictsCount = Number.isInteger(status.conflicts) ? (status.conflicts as number) : 0;
    const asks = Number.isInteger(status.asks) ? (status.asks as number) : 0;
    const cause = typeof status.cause === "string" && status.cause ? status.cause : "";
    const fileAt = status.file?.at ?? "";
    const bar = await this.activeHost().eval(() => {
      const node =
        document.querySelector<HTMLElement>('.status-bar .orbit-status-item[data-status-id="sync.status-item"]')
        ?? document.querySelector<HTMLElement>(".status-bar .orbit-status-item:not([data-status-id=\"layout.text-width-status\"]):not(.orbit-status-more)");
      if (!node || getComputedStyle(node).display === "none" || !node.getClientRects().length) {
        return { text: "", label: "", tone: "" };
      }
      const text = (node.innerText || node.textContent || "").trim();
      const tone = node.dataset.tone ?? "";
      return { text, label: tone ? `${text} [${tone}]` : text, tone };
    });
    const barSaysSynced = isOrbitStatusSynced(bar.text);
    const saysSynced = bar.text
      ? barSaysSynced
      : (phase === "settled" && waiting === 0 && heldCount === 0 && asks === 0 && (!fileAt || fileAt === "elsewhere"));
    const dirtyFiles = await this.localUnsentFiles(note);
    const dirty = dirtyFiles.length > 0;
    const onlyLocal = dirty || waiting > 0 || fileAt === "here" || fileAt === "on-its-way";
    const tags = [cause ? `cause=${cause}` : "", noteHeld ? `held:${noteHeld.why}` : ""].filter(Boolean);
    const state = tags.length ? `${phase}(${tags.join(",")})` : phase;
    return {
      state,
      saysSynced,
      statusText: bar.text,
      statusLabel: bar.label,
      unpushed: waiting,
      conflicts: heldCount + conflictsCount,
      onlyLocal,
      dirty,
      dirtyFiles,
      ahead: waiting,
    };
  }

  private async probeOrbitComments(): Promise<
    | {
        available: true;
        threads: Array<{ thread: string; on: string }>;
        comments: Array<{ id: string; parent: string | null; thread: string | null; author: string; words: string }>;
      }
    | { available: false; error: string }
  > {
    return this.activeHost().eval(async (viewer: string) => {
      type CommentRow = {
        comment: string;
        thread: string | null;
        after: string | null;
        said?: { text?: string };
        $?: { made?: { by?: { person?: string }; at?: string } };
      };
      type ThreadRow = { thread: string; on?: string };
      type Running = {
        host?: { person?: { id?: string; name?: string } };
        orbit?: {
          part: (id: string) => { of?: { collections?: Array<{ id: string }> } };
          store?: {
            load?: (col: unknown) => Promise<void>;
            lookUp?: { all: (col: unknown) => Iterable<unknown> };
          };
          me?: { nameOf?: (person: string) => string };
        };
      };
      const w = window as unknown as { app: { plugins: { plugins: { orbit?: { running?: Running } } } } };
      const running = w.app.plugins.plugins.orbit?.running;
      const orbit = running?.orbit;
      if (!orbit?.store?.lookUp || typeof orbit.part !== "function") {
        return { available: false as const, error: "orbit store unavailable" };
      }
      let cols: Array<{ id: string }> = [];
      try {
        cols = orbit.part("comment")?.of?.collections ?? [];
      } catch {
        return { available: false as const, error: "orbit comment module unavailable" };
      }
      const threadsCol = cols.find(c => c.id === "comment.threads");
      const commentsCol = cols.find(c => c.id === "comment.comments");
      if (!threadsCol || !commentsCol) {
        return { available: false as const, error: "orbit comment collections unavailable" };
      }
      let allThreads: ThreadRow[] = [];
      let allComments: CommentRow[] = [];
      try {
        await orbit.store.load?.(threadsCol);
        await orbit.store.load?.(commentsCol);
        allThreads = [...orbit.store.lookUp.all(threadsCol)] as ThreadRow[];
        allComments = [...orbit.store.lookUp.all(commentsCol)] as CommentRow[];
      } catch (error) {
        return { available: false as const, error: error instanceof Error ? error.message : String(error) };
      }
      const myId = running?.host?.person?.id ?? "";
      const authorOf = (personId?: string): string => {
        if (!personId) return "";
        if (personId === myId) return viewer;
        const named = orbit.me?.nameOf?.(personId);
        return named && named !== personId ? named : personId;
      };
      const sortedComments = [...allComments].sort((a, b) => (a.$?.made?.at ?? "").localeCompare(b.$?.made?.at ?? ""));
      return {
        available: true as const,
        threads: allThreads.map(t => ({ thread: t.thread, on: t.on ?? "" })),
        comments: sortedComments.map(row => ({
          id: row.comment,
          parent: row.after ?? null,
          thread: row.thread ?? null,
          author: authorOf(row.$?.made?.by?.person),
          words: row.said?.text ?? "",
        })),
      };
    }, this.ctx.login);
  }

  private async probeVisibleComments(): Promise<VisibleCommentEntry[]> {
    const raw = await this.activeHost().eval(() => {
      const isVisible = (el: Element | null): boolean => {
        if (!el || !el.isConnected) return false;
        let cur: Element | null = el;
        while (cur && cur !== document.documentElement) {
          if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") return false;
          const cs = getComputedStyle(cur);
          if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) === 0) return false;
          cur = cur.parentElement;
        }
        const rects = el.getClientRects();
        return rects.length > 0 && [...rects].some(r => r.width > 0 && r.height > 0);
      };
      const visibleText = (root: Element | null): string => {
        if (!root || !isVisible(root)) return "";
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const parts: string[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) {
          const text = node.nodeValue ?? "";
          if (!text.length) continue;
          const parent = node.parentElement;
          if (!isVisible(parent)) continue;
          parts.push(text);
        }
        return parts.join("").trim();
      };
      const partsOf = (who: Element | null): Array<{ kind: "name" | "seal" | "orbit" | "more" | "other"; text: string; hidden: boolean }> => {
        if (!who) return [];
        const mark = who.querySelector(".orbit-person-mark");
        if (!mark) {
          const name = visibleText(who);
          return name ? [{ kind: "name", text: name, hidden: false }] : [];
        }
        return [...mark.children].map(child => {
          const kind: "name" | "seal" | "orbit" | "more" | "other" = child.classList.contains("orbit-person-mark-seal") ? "seal"
            : child.classList.contains("orbit-person-mark-orbit") ? "orbit"
              : child.classList.contains("orbit-person-mark-more") ? "more"
                : "name";
          return { kind, text: (child.textContent ?? "").trim(), hidden: child.getAttribute("aria-hidden") === "true" || !isVisible(child) };
        });
      };
      const out: Array<{
        comment: string;
        parts: Array<{ kind: "name" | "seal" | "orbit" | "more" | "other"; text: string; hidden: boolean }>;
        words: string;
      }> = [];
      for (const entry of document.querySelectorAll<HTMLElement>(".orbit-thread-entry")) {
        if (!isVisible(entry)) continue;
        const body = entry.querySelector<HTMLElement>(".orbit-thread-entry-body");
        const words = (body?.innerText || "").trim();
        if (!words) continue;
        out.push({
          comment: entry.getAttribute("data-entry") ?? "",
          parts: partsOf(entry.querySelector(".orbit-thread-who")),
          words,
        });
      }
      return out;
    });
    return parseProbedEntries(raw, this.ctx.login);
  }

  private async waitForVisibleComments(summary: CommentThreadSummary): Promise<VisibleCommentEntry[]> {
    if (!summary.commentIds.length) return this.probeVisibleComments();
    const seen = await pollUntil(async () => {
      const now = await this.probeVisibleComments();
      const ids = new Set(now.map(entry => entry.comment));
      return summary.commentIds.every(id => ids.has(id)) ? now : null;
    }, { tries: 12, waitMs: 120 });
    return seen ?? this.probeVisibleComments();
  }

  private async readOrbitComments(_note: string): Promise<
    | {
        available: true;
        threads: number;
        threadIds: string[];
        comments: Comment[];
        shownComments: VisibleComment[];
        commentThreads: CommentThreadRead[];
      }
    | { available: false; error: string }
  > {
    const probe = await this.probeOrbitComments();
    if (!probe.available) return probe;
    const threads: CommentThreadSummary[] = probe.threads.map(thread => ({
      thread: thread.thread,
      commentIds: probe.comments.filter(comment => comment.thread === thread.thread).map(comment => comment.id),
    }));
    const initial = await this.probeVisibleComments();
    const read = await readCommentThreads({
      threads,
      initial,
      open: async thread => {
        const res = await this.orbitRequest<{ shown?: string }>("comment.open", { thread });
        return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
      },
      readVisible: summary => this.waitForVisibleComments(summary),
    });
    return {
      available: true,
      threads: threads.length,
      threadIds: probe.threads.map(thread => thread.thread),
      comments: probe.comments.map(({ id, parent, author, words }) => ({ id, parent, author, words })),
      shownComments: read.shownComments,
      commentThreads: read.commentThreads,
    };
  }
  private async readConflictEvidence(
    note: string
  ): Promise<{ ok: true; total: number; conflict?: ConflictLook } | { ok: false; error: string }> {
    const listed = await this.orbitRequest<{ entries?: Array<{ conflict?: string }>; total?: number }>(
      "sync.list-conflicts",
      note ? { path: note } : {}
    );
    if (!listed.ok) return { ok: false, error: listed.error };
    const entries = Array.isArray(listed.value?.entries) ? listed.value.entries : [];
    const total = Number.isInteger(listed.value?.total) ? (listed.value!.total as number) : entries.length;
    const conflict = entries[0]?.conflict ?? "";
    if (!conflict) return { ok: true, total };
    const read = await this.orbitRequest<{
      issue?: { first?: { words?: string | null }; second?: { words?: string | null } };
      current?: string | null;
      allowed?: string[];
    }>("sync.read-conflict", { conflict });
    if (!read.ok) return { ok: false, error: read.error };
    const first = read.value?.issue?.first?.words ?? "";
    const second = read.value?.issue?.second?.words ?? "";
    this.lastConflict = { conflict, first, second };
    return {
      ok: true,
      total,
      conflict: {
        total,
        conflict,
        first,
        second,
        current: read.value?.current ?? "",
        allowed: Array.isArray(read.value?.allowed) ? read.value.allowed : [],
      },
    };
  }

  private async waitConflictDialog(first: string, second: string): Promise<{ both: boolean; halves: string[] }> {
    const read = async () => this.activeHost().eval((wantedFirst: string, wantedSecond: string) => {
      const squashText = (value: string) => value.replace(/\s+/g, "");
      const dialogs = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(el => el.getClientRects().length > 0);
      const dialog = dialogs.at(-1);
      if (!dialog) return null;
      const halves = [...dialog.querySelectorAll<HTMLElement>(".orbit-pair-half")]
        .filter(el => el.getClientRects().length > 0)
        .map(el => (el.innerText || "").trim());
      const has = (wanted: string) => !!wanted && halves.some(half => squashText(half).includes(squashText(wanted)));
      return { halves, both: halves.length >= 2 && has(wantedFirst) && has(wantedSecond) };
    }, first, second);
    const settled = await pollUntil(async () => {
      const seen = await read();
      return seen?.both ? seen : null;
    }, { tries: 30, waitMs: 150 });
    if (settled) return { both: true, halves: settled.halves.map(half => half.replace(/\s+/g, " ").trim()) };
    const last = await read();
    return { both: false, halves: (last?.halves ?? []).map(half => half.replace(/\s+/g, " ").trim()) };
  }

  async reviewConflict(note: string): Promise<Look> {
    this.lastNote = note;
    const base = await this.look(note);
    const evidence = base.conflict;
    if (!evidence) return base;
    if (evidence.error) {
      this.recordGap({ capability: "conflict-ui", step: "reviewConflict", reason: evidence.error });
      return base;
    }
    if (evidence.total === 0 || !evidence.conflict) return base;
    const shown = await this.orbitRequest("sync.show-conflicts", { conflict: evidence.conflict });
    if (!shown.ok) {
      this.recordGap({ capability: "conflict-ui", step: "reviewConflict", reason: shown.error });
      return { ...base, conflict: { ...evidence, error: shown.error } };
    }
    const dialog = await this.waitConflictDialog(evidence.first ?? "", evidence.second ?? "");
    return {
      ...base,
      conflict: { ...evidence, dialog: { shown: dialog.both, halves: dialog.halves } },
      conflictCards: dialog.both ? dialog.halves : base.conflictCards,
    };
  }

  async chooseConflict(note: string, wording: string): Promise<void> {
    this.lastNote = note;
    const squash = (value: string) => value.replace(/\s+/g, "");
    const target = squash(wording);
    const clicked = await this.activeHost().eval((wanted: string) => {
      const squashText = (value: string) => value.replace(/\s+/g, "");
      const open = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(el => el.getClientRects().length > 0);
      const dialog = open.at(-1);
      if (!dialog) return { ok: false as const, error: "no open .orbit-dialog" };
      const halves = [...dialog.querySelectorAll<HTMLElement>(".orbit-pair-half")].filter(el => el.getClientRects().length > 0);
      const half = halves.find(el => squashText(el.innerText || "").includes(wanted));
      if (!half) return { ok: false as const, error: "no visible .orbit-pair-half shows the wanted wording" };
      const usable = (el: HTMLElement) => {
        if (!el.getClientRects().length) return false;
        if (el instanceof HTMLButtonElement && el.disabled) return false;
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      };
      const buttons = [...half.querySelectorAll<HTMLElement>("button, [role=button]")].filter(usable);
      const button = buttons.at(-1);
      if (!button) return { ok: false as const, error: "no choice button inside the matching .orbit-pair-half" };
      const label = (button.innerText || button.getAttribute("aria-label") || "").trim();
      button.click();
      return { ok: true as const, label };
    }, target);
    if (!clicked.ok) throw new Error(`${this.ctx.login}: conflict choice failed: ${clicked.error}`);
    const closed = await pollUntil(() => this.activeHost().eval(() => (document.querySelector(".orbit-dialog") ? null : true)), { tries: 30, waitMs: 150 });
    const cleared = await pollUntil(async () => {
      const listed = await this.orbitRequest<{ entries?: unknown[]; total?: number }>("sync.list-conflicts", {});
      if (!listed.ok) return null;
      const total = Number.isInteger(listed.value?.total)
        ? (listed.value!.total as number)
        : (Array.isArray(listed.value?.entries) ? listed.value!.entries!.length : -1);
      return total === 0 ? true : null;
    }, { tries: 20, waitMs: 250 });
    const chosen = this.lastConflict
      ? (target && target === squash(this.lastConflict.first) ? "first" : target && target === squash(this.lastConflict.second) ? "second" : "")
      : "";
    this.choice = { chosen, wording, dialogClosed: Boolean(closed), afterTotal: cleared ? 0 : -1 };
    if (!closed) throw new Error(`${this.ctx.login}: conflict dialog did not close after choosing ${wording}`);
    if (!cleared) throw new Error(`${this.ctx.login}: sync.list-conflicts total did not reach 0 after choosing ${wording}`);
  }

  async closeConflict(): Promise<void> {
    await this.activeHost().eval(() => {
      const open = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(el => el.getClientRects().length > 0);
      for (const dialog of open) {
        const controls = [...dialog.querySelectorAll<HTMLElement>(".orbit-dialog-controls button, .orbit-dialog-controls [role=button], .orbit-dialog-controls .orbit-unfolding-action")];
        const close = controls.find(el => /close|关闭/i.test(`${el.getAttribute("aria-label") ?? ""} ${el.innerText ?? ""}`)) ?? controls.at(-1);
        close?.click();
      }
      for (const target of [document, window]) {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      }
    });
    await pollUntil(() => this.activeHost().eval(() => (document.querySelector(".orbit-dialog") ? null : true)), { tries: 15, waitMs: 100 });
  }

  async look(note: string): Promise<Look> {
    this.lastNote = note;
    const sync = await this.syncSnapshot(note);
    const text = (await readNote(this.activeHost(), note)) ?? "";
    let disk: { sha256: string; bytes: number } | null = null;
    try {
      const raw = await readFile(join(this.ctx.vault, note));
      disk = { sha256: createHash("sha256").update(raw).digest("hex"), bytes: raw.length };
    } catch {
      disk = null;
    }
    const expectedLines = renderedBodyLines(text);
    const noteShown = (await pollUntil(async () => {
      const visible = await readVisibleNoteFromHost(this.activeHost(), note);
      if (!visible.length || hasMarkers(visible)) return null;
      const shownLines = renderedBodyLines(visible);
      if (shownLines.length === expectedLines.length && shownLines.every((line, index) => line === expectedLines[index])) {
        return visible;
      }
      return null;
    }, { tries: 10, waitMs: 120 })) ?? (await readVisibleNoteFromHost(this.activeHost(), note));
    const read = await this.readOrbitComments(note);
    if (!read.available) {
      this.recordGap({ capability: "comments", step: "look", reason: read.error });
    }
    this.recordGap({ capability: "note-authorship", step: "look", reason: ORBIT_CARRIER_GAPS.noteAuthorship });
    const places: WordingPlace[] = noteShown
      ? [{ place: `note:${note}`, words: noteShown, author: "", uiShown: true }]
      : [];
    const conflictRead = await this.readConflictEvidence(note);
    let conflict: ConflictLook;
    if (!conflictRead.ok) {
      conflict = { total: 0, error: conflictRead.error };
    } else {
      conflict = conflictRead.conflict ?? { total: conflictRead.total };
    }
    if (this.choice) conflict = { ...conflict, choice: { ...this.choice } };
    const conflictWords = conflictRead.ok && conflictRead.conflict
      ? [conflictRead.conflict.first, conflictRead.conflict.second].filter((words): words is string => Boolean(words))
      : [];
    for (const words of conflictWords) {
      places.push({
        place: `conflict:${conflictRead.ok && conflictRead.conflict?.conflict ? conflictRead.conflict.conflict : "sync.conflicts"}`,
        words,
        author: "",
        uiShown: Boolean(conflict.dialog?.shown),
      });
    }
    const comments = read.available ? read.comments : [];
    const shownComments = read.available ? read.shownComments : [];
    const commentThreads = read.available ? read.commentThreads : undefined;
    return {
      threads: read.available ? read.threads : 0,
      comments,
      shown: shownComments.map(entry => entry.words),
      shownComments,
      ...(commentThreads ? { commentThreads } : {}),
      note: text,
      ...(disk ? { noteSha256: disk.sha256, noteBytes: disk.bytes } : {}),
      noteShown,
      blame: [],
      places,
      conflictCards: conflictWords,
      conflict,
      sync,
    };
  }

  private async readOrbitRecords(
    moduleId: "task" | "decision",
    collectionId: string,
    textField: "title" | "question"
  ): Promise<{ available: true; records: RecordSummary[] } | { available: false; error: string }> {
    return this.activeHost().eval(async (mod: string, colId: string, field: string, viewer: string) => {
      type BallotRow = { options?: string[]; words?: string; withdrawn?: boolean };
      type OptionRow = { id?: string; words?: string };
      type Row = {
        key?: string;
        title?: string;
        question?: string;
        status?: string;
        askedBy?: string;
        owner?: string;
        oldFinish?: { at?: string; person?: string | null } | null;
        options?: OptionRow[];
        ballots?: Record<string, BallotRow[]>;
        $?: { made?: { by?: { person?: string }; at?: string } };
      };
      type Running = {
        host?: { person?: { id?: string; name?: string } };
        orbit?: {
          part: (id: string) => { of?: { collections?: Array<{ id: string }> } };
          store?: { load?: (col: unknown) => Promise<void>; lookUp?: { all: (col: unknown) => Iterable<unknown> } };
          me?: { nameOf?: (person: string) => string };
        };
      };
      const w = window as unknown as { app: { plugins: { plugins: { orbit?: { running?: Running } } } } };
      const running = w.app.plugins.plugins.orbit?.running;
      const orbit = running?.orbit;
      if (!orbit?.store?.lookUp || typeof orbit.part !== "function") {
        return { available: false as const, error: `orbit store unavailable for ${mod}` };
      }
      let cols: Array<{ id: string }> = [];
      try {
        cols = orbit.part(mod)?.of?.collections ?? [];
      } catch {
        return { available: false as const, error: `orbit ${mod} module unavailable` };
      }
      const col = cols.find(c => c.id === colId);
      if (!col) return { available: false as const, error: `${colId} collection unavailable` };
      try {
        await orbit.store.load?.(col);
        const rows = [...orbit.store.lookUp.all(col)] as Row[];
        const myId = running?.host?.person?.id ?? "";
        const nameOf = (raw?: string | null): string => {
          const personId = raw ? String(raw) : "";
          if (!personId) return "";
          if (personId === myId) return viewer;
          const named = orbit.me?.nameOf?.(personId);
          if (named && named !== personId) return named;
          if (personId.startsWith("old:team:")) return personId.slice("old:team:".length);
          return personId;
        };
        const records = rows
          .map(row => {
            const base: RecordSummary = {
              id: String(row.key ?? ""),
              text: String((field === "title" ? row.title : row.question) ?? ""),
              author: nameOf(row.$?.made?.by?.person) || nameOf(row.askedBy) || nameOf(row.owner),
            };
            if (mod === "task") {
              return { ...base, state: String(row.status ?? ""), ...(row.oldFinish?.person ? { finishedBy: nameOf(row.oldFinish.person) } : {}) };
            }
            const labels = new Map((row.options ?? []).map(option => [String(option.id ?? ""), String(option.words ?? "")]));
            const ballots = Object.entries(row.ballots ?? {}).flatMap(([person, list]) =>
              (Array.isArray(list) ? list : []).filter(ballot => ballot.withdrawn !== true).map(ballot => ({
                voter: nameOf(person),
                labels: (ballot.options ?? []).map(choice => labels.get(String(choice)) ?? String(choice)),
              }))
            );
            return { ...base, ballots };
          })
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return { available: true as const, records };
      } catch (error) {
        return { available: false as const, error: error instanceof Error ? error.message : String(error) };
      }
    }, moduleId, collectionId, textField, this.ctx.login);
  }

  private async readOrbitReviews(): Promise<{ available: true; reviews: ReviewSummary[] } | { available: false; error: string }> {
    return this.activeHost().eval(async (viewer: string) => {
      type ReviewRow = {
        path?: string | null;
        state?: string;
        round?: number;
        people?: Array<{ person?: string; is?: string }>;
      };
      type Running = {
        host?: { person?: { id?: string }; };
        orbit?: {
          named?: (name: string) => unknown;
          me?: { call?: (op: unknown, input: unknown) => Promise<{ out?: unknown }>; nameOf?: (person: string) => string };
        };
      };
      const running = (window as unknown as { app: { plugins: { plugins: { orbit?: { running?: Running } } } } }).app.plugins.plugins.orbit?.running;
      const orbit = running?.orbit;
      if (!orbit?.named || typeof orbit.me?.call !== "function") {
        return { available: false as const, error: "orbit kernel unavailable for review.list" };
      }
      try {
        const res = await orbit.me.call(orbit.named("review.list"), { limit: 200 }) as { out?: { reviews?: ReviewRow[] } };
        const myId = running?.host?.person?.id ?? "";
        const nameOf = (raw?: string | null): string => {
          const personId = raw ? String(raw) : "";
          if (!personId) return "";
          if (personId === myId) return viewer;
          const named = orbit.me?.nameOf?.(personId);
          if (named && named !== personId) return named;
          if (personId.startsWith("old:team:")) return personId.slice("old:team:".length);
          return personId;
        };
        const reviews = (res?.out?.reviews ?? []).map(row => ({
          path: String(row.path ?? ""),
          state: String(row.state ?? ""),
          round: Number.isInteger(row.round) ? Number(row.round) : 0,
          answers: (Array.isArray(row.people) ? row.people : []).map(entry => ({ person: nameOf(entry.person), state: String(entry.is ?? "") })),
        }));
        return { available: true as const, reviews };
      } catch (error) {
        return { available: false as const, error: error instanceof Error ? error.message : String(error) };
      }
    }, this.ctx.login);
  }

  async lookVault(readPaths: string[]): Promise<Look> {
    this.lastNote = "";
    const sync = await this.syncSnapshot("");
    const scanned = await scanSharedVault(this.ctx.vault);
    const notes: Record<string, string> = {};
    for (const rel of readPaths) {
      try {
        notes[rel] = await readFile(join(this.ctx.vault, rel), "utf8");
      } catch {}
    }
    let disk: { sha256: string; bytes: number } | null = null;
    try {
      const raw = await readFile(join(this.ctx.vault, DAY_OPEN_NOTE));
      disk = { sha256: createHash("sha256").update(raw).digest("hex"), bytes: raw.length };
    } catch {
      disk = null;
    }
    const text = notes[DAY_OPEN_NOTE] ?? (await readNote(this.activeHost(), DAY_OPEN_NOTE)) ?? "";
    const noteShown = await readVisibleNoteFromHost(this.activeHost(), DAY_OPEN_NOTE);
    const [commentsRead, tasksRead, decisionsRead, reviewsRead] = await Promise.all([
      this.readOrbitComments(DAY_OPEN_NOTE),
      this.readOrbitRecords("task", "task.tasks", "title"),
      this.readOrbitRecords("decision", "decision.decisions", "question"),
      this.readOrbitReviews(),
    ]);
    if (!commentsRead.available) this.recordGap({ capability: "comments", step: "lookVault", reason: commentsRead.error });
    if (!tasksRead.available) this.recordGap({ capability: "tasks", step: "lookVault", reason: tasksRead.error });
    if (!decisionsRead.available) this.recordGap({ capability: "decisions", step: "lookVault", reason: decisionsRead.error });
    if (!reviewsRead.available) this.recordGap({ capability: "reviews", step: "lookVault", reason: reviewsRead.error });
    this.recordGap({ capability: "note-authorship", step: "lookVault", reason: ORBIT_CARRIER_GAPS.noteAuthorship });
    const comments = commentsRead.available ? commentsRead.comments : [];
    const shownComments = commentsRead.available ? commentsRead.shownComments : [];
    const commentThreads = commentsRead.available ? commentsRead.commentThreads : undefined;
    return {
      threads: commentsRead.available ? commentsRead.threads : 0,
      comments,
      shown: shownComments.map(entry => entry.words),
      shownComments,
      ...(commentThreads ? { commentThreads } : {}),
      note: text,
      ...(disk ? { noteSha256: disk.sha256, noteBytes: disk.bytes } : {}),
      noteShown,
      blame: [],
      places: noteShown ? [{ place: `note:${DAY_OPEN_NOTE}`, words: noteShown, author: "", uiShown: true }] : [],
      conflictCards: [],
      sync,
      vaultFiles: scanned.map(({ path, sha256, size }) => ({ path, sha256, size })),
      notes,
      tasks: tasksRead.available ? tasksRead.records : [],
      decisions: decisionsRead.available ? decisionsRead.records : [],
      reviews: reviewsRead.available ? reviewsRead.reviews : [],
    };
  }
}

export function createAdapter(name: AdapterName, ctx: AdapterContext): PeerAdapter {
  if (name === "dev23") return new Dev23Adapter(ctx);
  if (name === "orbit") return new OrbitAdapter(ctx);
  throw new Error(`unknown adapter: ${String(name)}`);
}
