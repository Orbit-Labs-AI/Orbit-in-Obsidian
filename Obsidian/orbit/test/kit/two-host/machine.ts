import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export function machineTag(run: string): string {
  const device = execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8" });
  const id = /"IOPlatformUUID" = "([^"]+)"/.exec(device)?.[1];
  if (!id) throw new Error("this Mac does not tell its hardware ID");
  return createHash("sha256").update(`${run} ${id}`).digest("hex").slice(0, 16);
}
