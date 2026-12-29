import type { JourneyId } from "./types.ts";

export const PULL_BUDGET_MS = 45_000;

export type BudgetOutcome = "settled" | "late";

export interface PairBooking {
  journeys: readonly JourneyId[];
  here: string;
  mini: string;
  packageRound: boolean;
}

export async function withinBudget(work: Promise<unknown>, budgetMs: number): Promise<BudgetOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<BudgetOutcome>(resolve => {
    timer = setTimeout(() => resolve("late"), budgetMs);
  });
  try {
    return await Promise.race([work.then(() => "settled" as const), late]);
  } finally {
    clearTimeout(timer);
  }
}

export function pairGateArgs(booking: PairBooking): string[] {
  const hasDay = booking.journeys.includes("day-of-work");
  const timeoutSeconds = Math.min(900, Math.max(hasDay ? 600 : 300, booking.journeys.length * 180 + (hasDay ? 240 : 0)));
  return [
    "pair", "-w", "2", "-m", "3072",
    "-t", String(timeoutSeconds),
    "-q", booking.packageRound ? "3600" : "900",
    "-l", booking.packageRound ? "package" : "two-host",
    "--here", booking.here, "--mini", booking.mini,
  ];
}
