import type { Clock, Host, Name } from "../../kernel/index.ts";
import type { ObsidianSyncAdapter, ObsidianSyncReport } from "../../contracts/obsidian-sync.ts";
import { borrow, usesSync, type Reading } from "./borrowed.ts";

const messages = {
  "not-set-up": { en: "Obsidian Sync is not set up for this vault on this device.", zh: "这台设备还没有为此仓库设置 Obsidian Sync。" },
  settled: { en: "Obsidian Sync is connected and idle on this device.", zh: "这台设备的 Obsidian Sync 已连接，当前没有同步任务。" },
  working: { en: "Obsidian Sync is syncing on this device.", zh: "这台设备的 Obsidian Sync 正在同步。" },
  offline: { en: "This device is offline.", zh: "这台设备已离线。" },
  paused: { en: "Obsidian Sync is paused. New tasks and comments stay on this device.", zh: "Obsidian Sync 已暂停，新增的任务和评论只保存在这台设备上。" },
  failed: { en: "Obsidian Sync reports an error. Tasks and comments may not reach your other devices.", zh: "Obsidian Sync 报告了错误，其他设备可能收不到任务和评论。" },
  "other-types-off": { en: "“Sync all other types” is off on this device. Obsidian Sync leaves out tasks and comments.", zh: "这台设备未开启“同步所有其他文件类型”，Obsidian Sync 不会同步任务和评论。" },
  excluded: { en: "Obsidian Sync excludes records on this device. Some tasks and comments stay here.", zh: "Obsidian Sync 排除了部分记录，相应的任务和评论只保存在这台设备上。" },
  unknown: { en: "Orbit cannot confirm Sync status on this device. Check Obsidian Sync settings.", zh: "Orbit 无法确认这台设备的同步状态，请检查 Obsidian Sync 设置。" },
  stopped: { en: "Orbit stopped checking Sync on this device.", zh: "Orbit 已停止检查这台设备的同步状态。" },
} satisfies Record<string, Name>;

function words(reading: Reading): Name {
  if (reading.reason !== "too-large") return messages[reading.reason];
  return {
    en: `“${reading.file}” is too large for Obsidian Sync. Tasks and comments in this file stay on this device.`,
    zh: `“${reading.file}”过大，Obsidian Sync 无法同步。文件中的任务和评论只保存在这台设备上。`,
  };
}

type Wait = { reason: "settled" | "not-set-up" | "unavailable" | "timeout" | "aborted" };

export interface ObsidianSyncRuntime extends ObsidianSyncAdapter, Pick<NonNullable<Host["carrier"]>, "arrived" | "carries"> {
  readonly active: boolean;
  waitForFirstDownload(options?: { timeoutMs?: number | null }, signal?: AbortSignal): Promise<Wait>;
  refreshOnline(): void;
  dispose(): void;
}

interface Options {
  app: unknown;
  clock: Clock;
  isOnline?: () => boolean;
  signal?: AbortSignal;
}

export function createObsidianSyncAdapter({ app, clock, isOnline = () => true, signal }: Options): ObsidianSyncRuntime {
  const sync = borrow(app, isOnline);
  const life = new AbortController();
  const stopped = life.signal;
  const listeners = new Set<(report: ObsidianSyncReport) => void>();
  let stop: (() => void) | undefined;
  let revision = 0;

  function inspect(): ObsidianSyncReport {
    const observed: Reading = stopped.aborted ? { reason: "stopped" } : sync.check();
    const result = observed.reason === "settled" && listeners.size && !stop ? { reason: "unknown" as const } : observed;
    const { reason } = result, conflicts = stopped.aborted ? undefined : sync.conflicts();
    return {
      phase: reason === "other-types-off" || reason === "too-large" || reason === "excluded" ? "failed" : reason,
      summary: words(result),
      otherTypesOff: reason === "other-types-off",
      canEnableOtherTypes: reason === "other-types-off" && sync.canEnable(),
      conflictCopiesOff: !!conflicts, canEnableConflictCopies: conflicts?.canChange === true,
      canOpenSettings: !stopped.aborted && sync.canOpen(),
    };
  }

  function changed() {
    if (!listeners.size || stopped.aborted) return;
    revision++;
    const report = inspect();
    for (const listener of listeners) listener(report);
  }

  function watch(listener: (report: ObsidianSyncReport) => void) {
    if (!stopped.aborted) {
      listeners.add(listener);
      stop ??= sync.listen(changed);
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) { stop?.(); stop = undefined; }
    };
  }

  function dispose() {
    life.abort();
    stop?.();
    listeners.clear();
    signal?.removeEventListener("abort", dispose);
  }
  if (signal?.aborted) dispose();
  else signal?.addEventListener("abort", dispose, { once: true });

  return {
    inspect, watch, dispose, refreshOnline: changed,
    get active() { return !stopped.aborted && usesSync(app); },
    openSettings: () => !stopped.aborted && sync.open(),
    enableConflictCopies() {
      if (stopped.aborted) return false;
      const saved = sync.saveCopies();
      changed();
      return saved;
    },
    enableOtherTypes() {
      const before = revision;
      const enabled = !stopped.aborted && sync.enable();
      if (enabled && revision === before) changed();
      return enabled;
    },
    carries(path, bytes) {
      const result: Reading = stopped.aborted ? { reason: "stopped" } : sync.check(path, bytes);
      const why = result.reason;
      return why === "settled" || why === "working" ? { yes: true } : { yes: false, why, says: words(result) };
    },
    arrived(piece) {
      if (stopped.aborted) return "not-yet";
      const { reason: result } = sync.check(piece.path, piece.bytes, piece);
      if (result === "settled") return "yes";
      return result === "other-types-off" || result === "excluded" || result === "too-large" ? "never" : "not-yet";
    },
    async waitForFirstDownload({ timeoutMs = 60_000 } = {}, signal) {
      const cancel = signal ? AbortSignal.any([signal, stopped]) : stopped;
      if (cancel.aborted) return { reason: "aborted" };
      return new Promise<Wait>(resolve => {
        const life = new AbortController();
        let timer: AbortController | undefined, progress: string | undefined;
        const abort = () => finish("aborted");
        const off = watch(update);
        function finish(reason: Wait["reason"]) {
          if (life.signal.aborted) return;
          life.abort();
          timer?.abort();
          off();
          cancel.removeEventListener("abort", abort);
          resolve({ reason });
        }
        function update({ phase }: ObsidianSyncReport) {
          if (phase === "settled" || phase === "not-set-up") return finish(phase);
          const next = (phase === "working" || phase === "unknown") && sync.progress();
          if (!next || !stop) return finish("unavailable");
          if (next === progress || timeoutMs === null) return;
          progress = next;
          timer?.abort();
          const turn = timer = new AbortController();
          void clock.wait(timeoutMs, turn.signal).then(() => {
            if (turn.signal.aborted) return;
            update(inspect());
            if (!turn.signal.aborted) finish("timeout");
          });
        }
        cancel.addEventListener("abort", abort, { once: true });
        clock.woke(() => update(inspect()), life.signal);
        update(inspect());
      });
    },
  };
}
