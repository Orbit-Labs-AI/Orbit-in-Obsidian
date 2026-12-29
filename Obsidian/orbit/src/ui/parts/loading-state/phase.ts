export const LOADING_DELAY_MS = 300;
export const LOADING_ANNOUNCE_MS = 1000;
export const LOADING_SLOW_MS = 3000;
export const LOAD_DEADLINE_MS = 15_000;
export const SKELETON_MAX_ITEMS = 24;

export type LoadingStage = "grace" | "active" | "slow" | "timed-out";

export function clampSkeletonCount(count: number): number {
  const value = Math.floor(count);
  if (!Number.isFinite(value)) return 3;
  return Math.max(1, Math.min(SKELETON_MAX_ITEMS, value));
}

export function progressPercent(done: number | undefined, total: number | undefined, fraction: number | undefined): number | null {
  if (done !== undefined && total !== undefined && total > 0 && Number.isFinite(done) && Number.isFinite(total)) {
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }
  if (fraction !== undefined && Number.isFinite(fraction)) {
    return Math.max(0, Math.min(100, Math.round(fraction * 100)));
  }
  return null;
}

export function stageAt(elapsedMs: number, delayMs: number, slowMs: number, deadlineMs: number): LoadingStage {
  if (deadlineMs > 0 && elapsedMs >= deadlineMs) return "timed-out";
  if (elapsedMs < Math.max(0, delayMs)) return "grace";
  if (slowMs >= 0 && elapsedMs >= slowMs) return "slow";
  return "active";
}
