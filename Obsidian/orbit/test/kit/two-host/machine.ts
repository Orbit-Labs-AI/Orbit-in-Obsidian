import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export function peerCommand(checkout: string, commit: string, order: string) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error("A full commit is required for the second Mac");
  const path = "'" + checkout.replaceAll("'", "'\\''") + "'";
  return [
    "cd " + path,
    'test "$(git rev-parse HEAD)" = ' + commit,
    'changes=$(git status --porcelain) && test -z "$changes"',
    "exec node Obsidian/orbit/test/kit/two-host/peer.ts --remote " + Buffer.from(order).toString("base64url"),
  ].join(" && ");
}

export function machineTag(run: string): string {
  const device = execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8" });
  const id = /"IOPlatformUUID" = "([^"]+)"/.exec(device)?.[1];
  if (!id) throw new Error("this Mac does not tell its hardware ID");
  return createHash("sha256").update(`${run} ${id}`).digest("hex").slice(0, 16);
}
