import type { Host } from "./kernel.ts";
import type { Tell } from "./messages.ts";

export interface PrivateFolderProof {
  privateFolderProof(signal: AbortSignal): Promise<"excluded" | "tracked" | "history" | "missing">;
}

export function vaultPrivacy(proof: PrivateFolderProof | undefined, method: () => string | undefined, signal: AbortSignal, tell: Tell): NonNullable<Host["privacy"]> {
  return {
    tell,
    get sharedSync() { return method() === "obsidian-sync"; },
    get git() { return proof && method() === "git" ? () => proof.privateFolderProof(signal) : undefined; },
  };
}
