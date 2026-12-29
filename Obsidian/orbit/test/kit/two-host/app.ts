import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { git, prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host, listProcesses, ownsProcess } from "../../../../orbit-collab-core/e2e/host.mjs";
import {
  actor, openAndPlaceCursor, pauseSync, pluginRequest, pollUntil, readNote, resumeSync, runCommand, syncNow, syncStatus, waitSynced
} from "../../../../orbit-collab-core/e2e/lib.mjs";
import { hasMarkers, renderedBodyLines } from "./journeys.ts";
import type {
  AdapterName, BlameLine, Comment, Look, PullGoal, SyncSnapshot, UnprovenGap, VisibleComment, WordingPlace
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
  home: string;
  vault: string;
  userdata: string;
  logFile: string;
  log: (line: string) => void;
}

export interface PeerAdapter {
  readonly name: AdapterName;
  start(options: { openNote: string; openQuote: string }): Promise<void>;
  reopen(options: { openNote: string; openQuote: string }): Promise<void>;
  quit(): Promise<{ gone: boolean; portClosed: boolean }>;
  ownsApp(): Promise<boolean>;
  person(): Promise<string>;
  pauseSync(): Promise<void>;
  resumeSync(): Promise<void>;
  syncOnce(): Promise<SyncSnapshot>;
  waitAutoSync(options?: { tries?: number; waitMs?: number }): Promise<SyncSnapshot>;
  pull(options: { note: string; goal: PullGoal; rememberedRevision?: string; tries?: number; waitMs?: number }): Promise<void>;
  editNote(note: string, anchor: string, replacement: string): Promise<void>;
  postComment(note: string, quote: string, text: string): Promise<void>;
  replyComment(text: string): Promise<void>;
  look(note: string): Promise<Look>;
  revision(): Promise<string>;
  remoteTip(): Promise<string>;
  cutOff(): Promise<boolean>;
  reconnect(): Promise<void>;
  unproven(): UnprovenGap[];
}

export const ORBIT_CARRIER_GAPS = Object.freeze({
  pause: "orbit Git carrier exposes sync.now and sync.status but no pause/resume edit barrier (quality-30)",
  revision: "orbit Git carrier leaves local HEAD untouched and sync.status exposes no shared revision (quality-30)",
  noteAuthorship: "orbit Git carrier leaves local HEAD untouched; per-line note authorship is unproven (quality-30)",
  syncStatus: "orbit plugin does not expose sync.status in this build (quality-30)",
});

const agent = { harness: "E2E Harness", model: "Model X" };
const LAZY_PATH = /^(?:collaboration\/(?:state\/(?:accounts|devices|anchors|index|boards)|log\/(?:history|diagnostics|explorer))|agent\/collaboration\/(?:accounts|devices|anchors|index|history|boards|explorer-history))\//i;
const BACKGROUND_PATH = /^(?:\.obsidian\/workspace|tools\/obsidian\/layout\.json$)/i;
const OFFLINE_SSH = "sh -c 'echo \"ssh: connect to host cut-off.invalid port 22: Network is unreachable\" >&2; exit 255'";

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

export function parseCommentAuthorLabel(label: string, viewer: string): string {
  const clean = label.trim();
  if (!clean) return "";
  const at = /@([A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(clean);
  if (at) return at[1]!;
  if (/^(?:你|You)$/i.test(clean)) return viewer;
  return clean;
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
}

export class OrbitAdapter implements PeerAdapter {
  readonly name: AdapterName = "orbit";
  private readonly ctx: AdapterContext;
  private readonly gaps: UnprovenGap[] = [];
  private host: Host | null = null;
  private savedRemoteUrl = "";
  private savedSshCommand: string | null = null;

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

  private async orbitRequest<T>(operation: string, input: Record<string, unknown> = {}): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    return this.activeHost().eval(async (op: string, payload: Record<string, unknown>) => {
      type OrbitPlugin = {
        api?: { call?: (id: string, input: unknown) => Promise<unknown>; run?: (id: string, input: unknown) => Promise<unknown> };
        orbit?: { call?: (id: string, input: unknown) => Promise<unknown> };
      };
      const plugin = (window as unknown as { app: { plugins: { plugins: Record<string, OrbitPlugin | undefined> } } }).app.plugins.plugins["orbit"];
      const fn = plugin?.api?.call ?? plugin?.api?.run ?? plugin?.orbit?.call;
      if (typeof fn !== "function") return { ok: false as const, error: `orbit plugin operation API unavailable for ${op}` };
      try {
        return { ok: true as const, value: (await fn(op, payload)) as T };
      } catch (error) {
        return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
      }
    }, operation, input);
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

  async pauseSync(): Promise<void> {
    this.recordGap({ capability: "pause", step: "pause", reason: ORBIT_CARRIER_GAPS.pause });
  }

  async resumeSync(): Promise<void> {
    this.recordGap({ capability: "pause", step: "resume", reason: ORBIT_CARRIER_GAPS.pause });
  }

  async syncOnce(): Promise<SyncSnapshot> {
    await this.orbitRequest("sync.now", {});
    return this.syncSnapshot("");
  }

  async waitAutoSync(options: { tries?: number; waitMs?: number } = {}): Promise<SyncSnapshot> {
    const tries = options.tries ?? 25;
    const waitMs = options.waitMs ?? 1000;
    await pollUntil(async () => {
      const snap = await this.syncSnapshot("");
      return !snap.onlyLocal && snap.saysSynced ? true : null;
    }, { tries, waitMs });
    return this.syncSnapshot("");
  }

  async pull(options: { note: string; goal: PullGoal; rememberedRevision?: string; tries?: number; waitMs?: number }): Promise<void> {
    if (options.goal.revisionChanged && !options.rememberedRevision) {
      this.recordGap({ capability: "revision", step: "pull", reason: ORBIT_CARRIER_GAPS.revision });
    }
    const tries = options.tries ?? 15;
    const waitMs = options.waitMs ?? 1000;
    await pollUntil(async () => {
      await this.orbitRequest("sync.now", {});
      const snap = await this.syncSnapshot(options.note);
      if (snap.onlyLocal || !snap.saysSynced) return null;
      return true;
    }, { tries, waitMs });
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

  async postComment(note: string, quote: string, text: string): Promise<void> {
    const res = await this.orbitRequest("comment.post", { path: note, selector: { quote }, text });
    if (!res.ok) this.recordGap({ capability: "comments", step: "comment", reason: res.error });
  }

  async replyComment(text: string): Promise<void> {
    const res = await this.orbitRequest("comment.reply", { text });
    if (!res.ok) this.recordGap({ capability: "comments", step: "reply", reason: res.error });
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

  private async noteMatchesRemote(note: string): Promise<boolean | null> {
    if (!note) return null;
    try {
      const localOid = (await git(this.ctx.vault, ["hash-object", "--", note], this.ctx.home)).trim();
      const remoteOid = (await git(this.ctx.vault, ["rev-parse", `origin/collab:${note}`], this.ctx.home)).trim();
      return Boolean(localOid) && localOid === remoteOid;
    } catch {
      return null;
    }
  }

  private async syncSnapshot(note: string): Promise<SyncSnapshot> {
    const res = await this.orbitRequest<{ phase?: string; waiting?: number; held?: number; file?: { at?: string } | null }>(
      "sync.status",
      note ? { file: note } : {}
    );
    if (!res.ok) {
      this.recordGap({ capability: "sync-status", step: "look", reason: ORBIT_CARRIER_GAPS.syncStatus });
    }
    const status = res.ok ? res.value : {};
    const phase = typeof status.phase === "string" ? status.phase : "unknown";
    const waiting = Number.isInteger(status.waiting) ? (status.waiting as number) : 0;
    const fileAt = status.file?.at ?? "";
    const bar = await this.activeHost().eval(() => {
      const node = document.querySelector<HTMLElement>(".status-bar .orbit-sync-status");
      if (!node || !node.getClientRects().length) return { text: "", label: "" };
      return { text: node.textContent?.trim() ?? "", label: node.getAttribute("aria-label") ?? "" };
    });
    const saysSynced = phase === "settled" || fileAt === "elsewhere" || /^(已同步|Synced\b)/i.test(bar.label);
    const remoteMatches = await this.noteMatchesRemote(note);
    const dirty = remoteMatches === false || fileAt === "here" || fileAt === "on-its-way";
    const onlyLocal = dirty || waiting > 0;
    return {
      state: phase,
      saysSynced,
      statusText: bar.text,
      statusLabel: bar.label,
      unpushed: waiting,
      conflicts: Number.isInteger(status.held) ? (status.held as number) : 0,
      onlyLocal,
      dirty,
      dirtyFiles: dirty && note ? [note] : [],
      ahead: waiting,
    };
  }

  async look(note: string): Promise<Look> {
    const sync = await this.syncSnapshot(note);
    const text = (await readNote(this.activeHost(), note)) ?? "";
    const noteShown = await readVisibleNoteFromHost(this.activeHost(), note);
    const shownComments = await readVisibleCommentsFromHost(this.activeHost(), this.ctx.login);
    this.recordGap({ capability: "note-authorship", step: "look", reason: ORBIT_CARRIER_GAPS.noteAuthorship });
    const places: WordingPlace[] = noteShown
      ? [{ place: `note:${note}`, words: noteShown, author: "", uiShown: true }]
      : [];
    return {
      threads: 0,
      comments: [],
      shown: shownComments.map(entry => entry.words),
      shownComments,
      note: text,
      noteShown,
      blame: [],
      places,
      conflictCards: [],
      sync,
    };
  }
}

export function createAdapter(name: AdapterName, ctx: AdapterContext): PeerAdapter {
  if (name === "dev23") return new Dev23Adapter(ctx);
  if (name === "orbit") return new OrbitAdapter(ctx);
  throw new Error(`unknown adapter: ${String(name)}`);
}
