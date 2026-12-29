import type { GitChoice, GitDesk, Recording, SignedReceipt } from "../../../contracts/git-backup.ts";
import type { Guard } from "../../../contracts/guard.ts";
import { heldPage, heldReasons, stopCauses, type HeldWhy } from "../../../contracts/sync.ts";
import { Refusal } from "../../../kernel/index.ts";
import { GitError, openGit, type GitRepository } from "../git/index.ts";
import { preferredGit } from "./automation.ts";
import type { BackupHistory } from "../history/backup.ts";
import { accepts, type BackupLoop, type GitCarrier, type GitCarrierOptions } from "../git-carrier/index.ts";
import { explained, Trouble } from "../git-carrier/trouble.ts";
import { historyBranch } from "./checkpoint.ts";
import { Recorder, type RecordHost } from "./record.ts";

export interface DeskHost extends Omit<RecordHost, "approved" | "guard" | "program" | "prepare"> {
  carrier: GitCarrier;
  readonly backupHistory?: BackupHistory | undefined;
}

type Setup = (options: GitCarrierOptions, choice: () => GitChoice | null, guard: () => Guard | null, onIgnoreChanged?: () => void) =>
  Pick<GitDesk, "review" | "confirm"> & Pick<RecordHost, "approved"> & { activate?(choice: GitChoice, signal: AbortSignal): Promise<void> };
type Catalogue = (open: (signal: AbortSignal) => Promise<{ repo: GitRepository; binding: string | null }>) =>
  Pick<GitDesk, "worktrees" | "saves">;

const off: Recording = { phase: "not-set-up", cause: "off", says: null, waiting: 0, held: 0, branch: null, separate: false, last: null };

function stopped(error: unknown): Pick<Recording, "phase" | "cause" | "says"> {
  const [phase, reason] = explained(error);
  const code = error instanceof Trouble || error instanceof GitError ? error.kind : null;
  const cause = stopCauses.find(key => key === code) ?? "unknown";
  const says = cause === "moved" ? {
    en: "Check this repository, branch, and destination before backing up.",
    zh: "备份前，请核对当前仓库、分支和备份位置。",
  } : cause === "second" ? {
    en: "Choose either Git sync or Git backup, not both.",
    zh: "请选择 Git 同步或 Git 备份，不能同时启用两者。",
  } : reason;
  return { phase, cause, says };
}

export function createDesk(host: DeskHost, setup: Setup, catalogue: Catalogue): GitDesk & { close(): Promise<void> } {
  const { options, carrier } = host;
  let ready = carrier.configure(null);
  let choice: GitChoice | null = null, guard: Guard | null = null;
  let mode: AbortController | undefined;
  let state = off, receipt: SignedReceipt | null = null;
  let holds = new Map<string, HeldWhy>(), revision = 0;
  const access = setup({ ...options, obsidianSync: host.mixed }, () => choice, () => guard, () => carrier.touched(".gitignore", { byOrbit: true }));
  const detachHistory = host.backupHistory?.bind(options.root, access.approved);
  const browse = catalogue(async signal => {
    const deviceDir = await options.deviceDir();
    const repo = await openGit(options.root, signal, { deviceDir, gitPath: await preferredGit(options, choice?.program) });
    try { return { repo, binding: await access.approved(repo, signal) }; }
    catch (error) { await repo.dispose(); throw error; }
  });

  function writer(active: GitChoice, protect: Guard, changed: () => void, life: AbortSignal): BackupLoop {
    const recorder = new Recorder({
      ...host, program: active.program, guard: protect,
      approved: (repo, signal) => access.approved(repo, signal),
      prepare: signal => carrier.prepare(signal),
      paused: () => carrier.onHold || host.paused() || life.aborted,
    });
    const dirty = new Map<string, boolean>();
    let failures = 0, busy = 0;
    const show = (change: Partial<Recording>) => {
      if (life.aborted) return;
      const saved = recorder.checkpoint;
      const branch = saved?.branch ?? state.branch;
      state = {
        ...state, branch, separate: !!branch && branch !== historyBranch,
        held: holds.size, last: saved?.confirmed ?? state.last, ...change,
      };
      receipt = saved?.receipt ?? receipt;
      changed();
    };
    return {
      touch(path, deleted) {
        dirty.set(path, deleted);
        show({ waiting: dirty.size, ...(!carrier.onHold && { phase: "working", cause: null, says: null }) });
      },
      held() { show(stopped(new Trouble("held"))); },
      async round(all, signal) {
        const paths = [...dirty.keys()], deleted = paths.filter(path => dirty.get(path));
        dirty.clear();
        show({ phase: "working", cause: null, says: null, waiting: paths.length || 1 });
        try {
          await recorder.run(signal, { ...(!all && paths.length && { paths }), deleted });
          if (signal.aborted) return null;
          failures = 0;
          holds = recorder.held;
          revision++;
          const first = holds.values().next().value;
          const waiting = dirty.size + Number(recorder.more);
          const says = first ? heldReasons[first] : host.mixed() ? {
            en: "Saved the files on this device. Other devices may still have changes.",
            zh: "已保存这台设备上的文件，其他设备仍可能有修改。",
          } : null;
          show({ phase: waiting ? "working" : "settled", cause: null, says, waiting });
          if (recorder.more) return 0;
          if (![...holds.values()].includes("busy")) busy = 0;
          else if (busy < 3) return 500 * 2 ** busy++;
          return null;
        } catch (error) {
          if (signal.aborted) return null;
          const stop = stopped(error);
          show({ ...stop, waiting: Math.max(1, dirty.size, paths.length) });
          if (stop.cause === "policy" || stop.cause === "moved" || stop.cause === "owner") await recorder.close();
          if (stop.phase === "not-set-up" || stop.phase === "stopped") return null;
          return Math.min(600_000, (stop.phase === "paused" ? 5_000 : 30_000) * 2 ** failures++);
        }
      },
      close: () => recorder.close(),
    };
  }

  const desk: GitDesk & { close(): Promise<void> } = {
    use(next, protect, changed, signal) {
      mode?.abort();
      mode = new AbortController();
      const life = AbortSignal.any([signal, mode.signal]);
      ready = carrier.configure(null);
      state = off;
      receipt = null;
      holds = new Map();
      revision++;
      choice = life.aborted ? null : next;
      guard = life.aborted ? null : protect;
      if (life.aborted) return;
      life.addEventListener("abort", () => {
        choice = null;
        guard = null;
        state = off;
        receipt = null;
        holds = new Map();
        ready = carrier.configure(null);
      }, { once: true });
      ready = ready.then(async () => {
        if (life.aborted) return;
        try { await access.activate?.(next, life); }
        catch (error) {
          if (!life.aborted) { state = { ...off, ...stopped(error) }; changed(); }
          return;
        }
        if (life.aborted) return;
        if (protect && accepts(next, "sync")) await carrier.configure(next);
        else if (protect && accepts(next, "backup")) {
          state = { ...off, phase: "working", cause: null, waiting: 1 };
          void carrier.record(writer(next, protect, changed, life), life);
        } else if (next.backup && next.sync) state = { ...off, ...stopped(new Trouble("second")) };
        else if (next.backup && !protect) state = { ...off, ...stopped(new Trouble("unguarded")) };
        if (!life.aborted) changed();
      });
    },
    status: () => state,
    latest: () => receipt,
    async now(signal) {
      await ready;
      signal.throwIfAborted();
      await carrier.recordNow(signal);
      return state;
    },
    review: (signal, maintainer) => access.review(signal, maintainer),
    async confirm(action, version, signal, authorize, handback) {
      const accepted = await access.confirm(action, version, signal, authorize, handback && (async () => {
        await handback();
        await ready;
      }));
      if (accepted && choice?.backup) carrier.online();
      return accepted;
    },
    worktrees: (cursor, signal) => browse.worktrees(cursor, signal),
    saves: (cursor, signal) => browse.saves(cursor, signal),
    async excluded(cursor, signal) {
      signal.throwIfAborted();
      const start = cursor ? Number(cursor.split(":")[1]) : 0;
      if (cursor && (cursor !== revision + ":" + start || !Number.isSafeInteger(start) || start < 0 || start >= holds.size)) {
        throw new Refusal("stale", { en: "The list of files has changed. Open it again.", zh: "文件列表已修改，请重新打开。" });
      }
      const entries: { path: string; why: HeldWhy }[] = [];
      let index = 0;
      for (const [path, why] of holds) {
        if (index++ < start) continue;
        entries.push({ path, why });
        if (entries.length === heldPage) break;
      }
      const end = start + entries.length;
      return { entries, next: end < holds.size ? revision + ":" + end : null };
    },
    async close() {
      detachHistory?.();
      mode?.abort();
      await ready;
    },
  };
  return desk;
}
