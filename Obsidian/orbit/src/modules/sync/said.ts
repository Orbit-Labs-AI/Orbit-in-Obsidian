import type { HeldWhy, syncStatus } from "../../contracts/sync.ts";
import type { Of } from "../../kernel/index.ts";
import { fill, type Words } from "../../ui/index.ts";
import { waysOut } from "./ways-out.ts";

export type Status = Of<typeof syncStatus.output>;
export type Mark = "synced" | "waiting" | "failed" | "canceled";
export interface Said { /** None while Orbit is at work: that is neither good nor bad. */
  readonly mark: Mark | null; readonly short: Words; readonly long: Words; readonly asks: boolean }

/** Whose turn it is with a file that isn't in step. */
export const turns: Readonly<Record<HeldWhy, "you" | "orbit" | "rule">> = {
  rights: "you", "incoming-rights": "you", emptied: "you", uncertain: "you", checkout: "you", clash: "you", many: "you", unexpected: "you",
  later: "orbit", open: "orbit", busy: "orbit", restore: "orbit",
  protected: "rule", "top-level": "rule", "team-file": "rule", "unverified-device": "rule", attributes: "rule",
  unsigned: "rule", "move-blocked": "rule", "kept-copy": "rule", private: "rule", excluded: "rule", "shared-before": "rule", unknown: "rule", "too-large": "rule", hidden: "rule", name: "rule", "type-off": "rule", "other-types-off": "rule", full: "rule",
};

/** Somebody has chosen that these stay here, so nothing is missing and nothing has to be said of them. */
export const meant = (why: HeldWhy) => why === "private" || why === "excluded" || why === "hidden";

/** Deletions are decided together, in the guard, and not file by file. */
export const together = (why: HeldWhy) => why === "many" || why === "unexpected";

/** Asking whether there is news isn't news: what was settled stays so until something waits or stops. */
export const calm = (before: Status | null, now: Status): Status =>
  before?.phase === "settled" && now.phase === "working" && !now.waiting && !now.cause ? { ...now, phase: "settled", since: before.since, says: before.says, ...before.apart && { apart: true } } : now;

const clock = (at: string): Words => ["zh-CN", "en"].map(locale => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(at))) as unknown as Words;
const files = (n: number): Words => [n + " 个文件", n === 1 ? "1 file" : n + " files"];
const waits = (n: number): Words => fill(["{files}待发出", "{files} to send"], { files: files(n) });
export const stillHere = (n: number): Words => fill(["{files}正等着发出。", "{files} waiting to be sent."], { files: files(n) });

const DECIDE: Words = ["{n} 项等你决定", "{n} for you to decide"];

export function said(now: Status): Said {
  const asks = now.asks > 0;
  const held = fill(["{files}未同步", "{files} held back"], { files: files(now.held) });
  const base = ((): Omit<Said, "asks"> => {
    switch (now.phase) {
      case "settled":
        if (now.apart) return {
          mark: "waiting", short: asks ? fill(DECIDE, { n: now.asks }) : now.held ? held : ["同步待核对", "Check sync"],
          long: ["本地分支与服务器上的版本尚未一致。", "The local branch and the server are not yet in step."],
        };
        if (asks) return { mark: "waiting", short: fill(DECIDE, { n: now.asks }), long: fill(["{n} 项等你决定，其余内容都已同步。", "{n} for you to decide. Everything else is in step."], { n: now.asks }) };
        if (now.held) return { mark: "waiting", short: held, long: fill(["{files}还没有同步，其余内容都已同步。", "{files} not in step yet. Everything else is."], { files: files(now.held) }) };
        if (now.waiting) return { mark: "waiting", short: waits(now.waiting), long: stillHere(now.waiting) };
        return { mark: "synced", short: now.since ? fill(["{at} 已同步", "Synced {at}"], { at: clock(now.since) }) : ["已同步", "Synced"], long: ["这里的修改都已发出，别处的修改也已收到。", "Your changes are out, and those of others are here."] };
      case "working": return now.waiting
        ? { mark: null, short: waits(now.waiting), long: stillHere(now.waiting) }
        : { mark: null, short: ["正在同步", "Syncing"], long: ["正在查看有没有新的修改。", "Looking for changes."] };
      case "offline": return { mark: "waiting", short: ["离线", "Offline"], long: ["现在离线。", "You are offline."] };
      case "paused": {
        if (now.holds) return { mark: "waiting", short: ["暂缓同步", "Sync on hold"], long: ["本批操作结束后再同步。", "Sync will resume after this batch."] };
        if (now.paused) {
          const label: Words = now.paused.until
            ? fill(["暂停至 {at}", "Paused until {at}"], { at: clock(now.paused.until) })
            : ["同步已暂停", "Sync paused"];
          return { mark: "waiting", short: label, long: label };
        }
        return { mark: "waiting", short: ["同步暂停", "Sync waits"], long: ["同步暂时停下，稍后自动继续。", "Sync waits for a moment and goes on by itself."] };
      }
      case "not-set-up": return { mark: "canceled", short: ["同步未就绪", "Sync isn't ready"], long: ["同步还不能开始。", "Sync can't begin yet."] };
      case "stopped": return { mark: "failed", short: ["同步已停止", "Sync has stopped"], long: ["同步已停止，修改都保留在这台设备上。", "Sync has stopped. Your changes are safe on this device."] };
      case "failed": return { mark: "failed", short: ["同步没有完成", "Sync didn't finish"], long: ["同步没有完成，修改都保留在这台设备上。", "Sync didn't finish. Your changes are safe on this device."] };
    }
  })();
  let { short } = base;
  if (now.held && now.phase !== "settled") short = fill(["{short}，{held}", "{short}, {held}"], { short, held });
  if (now.waiting && now.phase !== "working" && (now.phase !== "settled" || now.held)) short = fill(["{short}，{waits}", "{short}, {waits}"], { short, waits: waits(now.waiting) });
  if (asks && now.phase !== "settled") short = fill(["{short} · {asks}", "{short} · {asks}"], { short, asks: fill(DECIDE, { n: now.asks }) });
  return { ...base, short, asks };
}

export const troubled = ({ by, phase, cause }: Status) => by.includes("git") && phase !== "settled" && cause && cause !== "off" ? waysOut[cause] : null;
export function item(now: Status): { readonly words: Words | null; readonly tone: "quiet" | "attention" } {
  if (now.damaged) return { words: ["检查同步设置", "Check sync settings"], tone: "attention" };
  if (now.teamGit) return { words: ["需设置 Git 同步", "Set up Git sync"], tone: "attention" };
  if (!now.by.includes("git")) return now.conflicts
    ? { words: fill(["{n} 处冲突待核对", now.conflicts === 1 ? "{n} conflict to check" : "{n} conflicts to check"], { n: now.conflicts }), tone: "attention" }
    : { words: null, tone: "quiet" };
  const { short, asks, mark } = said(now), out = troubled(now);
  return { words: short, tone: now.paused?.long || now.apart || asks || mark === "failed" || out && out.by !== "nobody" ? "attention" : "quiet" };
}
