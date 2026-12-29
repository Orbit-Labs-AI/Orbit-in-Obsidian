import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface GateOutLine {
  dir: string;
  pair: string;
  side: "here" | "mini";
}

export interface ShotReport {
  side?: string;
  shots?: readonly string[];
}

const PNG_MAGIC = Buffer.from("89504e470d0a1a0a", "hex");

export function parseGateOutLine(line: string): GateOutLine | null {
  const match = /^gate: returned .* ORBIT_GATE_OUT: (.+\/gate-out\/([0-9a-f]+)\/(here|mini))$/.exec(line);
  if (!match) return null;
  return { dir: match[1]!, pair: match[2]!, side: match[3] as "here" | "mini" };
}

export async function collectShots(
  dirs: Partial<Record<"here" | "mini", string>>,
  reports: readonly unknown[],
  target: string
): Promise<string[]> {
  await mkdir(target, { recursive: true });
  const saved: string[] = [];
  const seen = new Set<string>();
  for (const raw of reports) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const report = raw as ShotReport;
    const side = report.side === "here" || report.side === "mini" ? report.side : null;
    if (!side || !Array.isArray(report.shots) || !report.shots.length) continue;
    const dir = dirs[side];
    if (!dir) {
      console.error("two-host shots skipped for " + side + ": no returned ORBIT_GATE_OUT");
      continue;
    }
    for (const file of report.shots) {
      if (!/^[a-z0-9-]+\.png$/.test(file)) throw new Error("Invalid shot name: " + file);
      if (seen.has(file)) continue;
      let bytes: Buffer;
      try {
        bytes = await readFile(join(dir, file));
      } catch {
        console.error("two-host shot missing, skipped: " + file);
        continue;
      }
      if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) throw new Error("Invalid shot: " + file);
      await writeFile(join(target, file), bytes, { flag: "wx" });
      seen.add(file);
      saved.push(join(target, file));
    }
  }
  return saved.sort();
}
