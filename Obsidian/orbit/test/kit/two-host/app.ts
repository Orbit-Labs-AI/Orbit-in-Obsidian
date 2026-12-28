import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { git, prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host, listProcesses, ownsProcess } from "../../../../orbit-collab-core/e2e/host.mjs";
import {
  actor, openAndPlaceCursor, pauseSync, pluginRequest, pollUntil, readNote, resumeSync, runCommand, syncNow, syncStatus, waitSynced
} from "../../../../orbit-collab-core/e2e/lib.mjs";
import type { AdapterName, BlameLine, Comment, Look, PullGoal, SyncSnapshot, WordingPlace } from "./types.ts";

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
}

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

function parseBlame(raw: string): BlameLine[] {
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

function parseDirtyPaths(raw: string): string[] {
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

class Dev23Adapter implements PeerAdapter {
  readonly name: AdapterName = "dev23";
  private readonly ctx: AdapterContext;
  private host: Host | null = null;
  private savedRemoteUrl = "";
  private savedSshCommand: string | null = null;

  constructor(ctx: AdapterContext) {
    this.ctx = ctx;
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

  private async wordsInPane(): Promise<string[]> {
    return this.activeHost().eval(() =>
      [...document.querySelectorAll<HTMLElement>('.workspace-leaf-content[data-type="orbit-comments-sidebar"] .orbit-discussion-comment')]
        .filter(row => row.getClientRects().length > 0)
        .map(row => row.querySelector(".orbit-discussion-text")?.textContent?.trim() ?? "")
    );
  }

  private async syncSnapshot(): Promise<SyncSnapshot> {
    const host = this.activeHost();
    const rawStatus = (await syncStatus(host)) ?? {};
    const bar = await host.eval(() => {
      const node = document.querySelector<HTMLElement>(".status-bar .orbit-sync-status");
      if (!node) return { text: "", label: "" };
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

  private async readConflictsAndCards(note: string): Promise<{ records: RawConflict[]; cards: string[]; copies: { path: string; text: string }[] }> {
    const host = this.activeHost();
    const folder = dirname(note);
    return host.eval(async (rel: string, dir: string) => {
      type SyncPlugin = {
        api?: { conflicts?: () => { id: string; path: string }[] };
        _store?: { get?: (id: string) => Record<string, unknown> | null; files?: Map<string, string> };
        openPanel?: () => void;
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
      if (records.length && typeof plugin?.openPanel === "function") {
        plugin.openPanel();
        for (let i = 0; i < 10; i++) {
          await new Promise(resolve => setTimeout(resolve, 100));
          const panel = [...document.querySelectorAll<HTMLElement>(".modal.orbit-sync-panel")].pop();
          if (panel && panel.querySelector(".orbit-sync-card")) {
            for (const card of panel.querySelectorAll<HTMLElement>(".orbit-sync-card")) {
              if (card.getClientRects().length > 0) cards.push(card.textContent?.trim() ?? "");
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
      const copies: { path: string; text: string }[] = [];
      for (const path of copyPaths) {
        if (await w.app.vault.adapter.exists(path)) {
          copies.push({ path, text: await w.app.vault.adapter.read(path) });
        }
      }
      return { records, cards, copies };
    }, note, folder);
  }

  async look(note: string): Promise<Look> {
    const found = await this.threads();
    const comments: Comment[] = found.flatMap(thread =>
      thread.comments.map(({ id, parentId, author, body }) => ({ id, parent: parentId, author, words: body }))
    );
    await pollUntil(async () => ((await this.wordsInPane()).length === comments.length ? true : null), { tries: 12, waitMs: 250 });
    const shown = await this.wordsInPane();
    const text = (await readNote(this.activeHost(), note)) ?? "";
    let blame: BlameLine[] = [];
    try {
      const rawBlame = await git(this.ctx.vault, ["blame", "--porcelain", "--", note], this.ctx.home);
      blame = parseBlame(rawBlame);
    } catch {
      blame = [];
    }
    const sync = await this.syncSnapshot();
    const { records, cards, copies } = await this.readConflictsAndCards(note);
    const places: WordingPlace[] = blame
      .filter(entry => entry.line.trim().length > 0)
      .map(entry => ({ place: `note:${note}`, words: entry.line, author: entry.author, uiShown: true }));
    const cardShows = (words: string) => Boolean(words.trim()) && cards.some(card => card.includes(words.trim()));
    for (const rec of records) {
      const place = `conflict:${rec.file} (Sync panel)`;
      if (rec.ours) places.push({ place, words: rec.ours, author: rec.oursLogin, uiShown: cardShows(rec.ours) });
      if (rec.theirs) places.push({ place, words: rec.theirs, author: rec.theirsLogin, uiShown: cardShows(rec.theirs) });
    }
    for (const copy of copies) {
      const matched = records.find(r => r.copyPath === copy.path);
      places.push({ place: `copy:${copy.path}`, words: copy.text, author: matched?.theirsLogin ?? "", uiShown: true });
    }
    return { threads: found.length, comments, shown, note: text, blame, places, conflictCards: cards, sync };
  }
}

export function createAdapter(name: AdapterName, ctx: AdapterContext): PeerAdapter {
  if (name === "dev23") return new Dev23Adapter(ctx);
  throw new Error(`unknown adapter: ${String(name)}`);
}
