import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type ReportSide = "here" | "mini";

export interface FileReport {
  journey: string;
  side: ReportSide;
}

export const reportFileName = (journey: string, side: ReportSide): string => `report-${journey}-${side}.json`;

export async function writeReport(dir: string | undefined, report: FileReport): Promise<string> {
  if (!dir) throw new Error("ORBIT_GATE_OUT is required to write a peer report");
  await mkdir(dir, { recursive: true });
  const file = reportFileName(report.journey, report.side);
  await writeFile(join(dir, file), JSON.stringify(report) + "\n");
  return file;
}

export async function readReports(
  dirs: Partial<Record<ReportSide, string>>,
  journeys: readonly string[]
): Promise<unknown[]> {
  const reports: unknown[] = [];
  for (const side of ["here", "mini"] as const) {
    const dir = dirs[side];
    if (!dir) continue;
    for (const journey of journeys) {
      let raw: string;
      try {
        raw = await readFile(join(dir, reportFileName(journey, side)), "utf8");
      } catch {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        console.error("two-host report unreadable, treated as missing: " + reportFileName(journey, side));
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        console.error("two-host report is not an object, treated as missing: " + reportFileName(journey, side));
        continue;
      }
      reports.push(parsed);
    }
  }
  return reports;
}
