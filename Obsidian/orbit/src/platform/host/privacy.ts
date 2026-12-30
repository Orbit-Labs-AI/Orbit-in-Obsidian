import type { GitDesk } from "../../contracts/git-backup.ts";
import type { Host } from "./kernel.ts";
import type { Tell } from "./messages.ts";

export interface PrivateFolderProof {
  privateFolderProof(signal: AbortSignal): Promise<"excluded" | "tracked" | "history" | "missing">;
  ensurePrivateFolderExcluded?(signal: AbortSignal): Promise<"excluded" | "tracked" | "history" | "missing">;
}

export interface VaultPrivacyOptions {
  readonly workspace?: "solo" | "team";
  readonly hasGitDir?: () => Promise<boolean>;
  readonly desk?: () => Pick<GitDesk, "status" | "latest"> | undefined;
}

export function vaultPrivacy(
  proof: PrivateFolderProof | undefined,
  method: () => string | undefined,
  signal: AbortSignal,
  tell: Tell,
  options?: VaultPrivacyOptions,
): NonNullable<Host["privacy"]> {
  const gitBackup = () => {
    if (method() === "git") return true;
    const current = options?.desk?.();
    return current !== undefined && (current.status().cause !== "off" || current.latest() !== null);
  };
  const privateHistory = options?.hasGitDir
    ? async (): Promise<"excluded" | "tracked" | "history" | "missing" | "none" | "unknown"> => {
        try {
          const hasGit = await options.hasGitDir!();
          if (!hasGit && !gitBackup() && options.workspace === "solo") return "none";
          if (!proof) return "unknown";
          return await proof.privateFolderProof(signal);
        } catch {
          return "unknown";
        }
      }
    : undefined;
  let pendingEnsure: Promise<"excluded" | "tracked" | "history" | "missing"> | undefined;
  const runEnsure = () => {
    if (!proof) return Promise.resolve("missing" as const);
    if (!proof.ensurePrivateFolderExcluded) return proof.privateFolderProof(signal);
    return pendingEnsure ??= proof.ensurePrivateFolderExcluded(signal).finally(() => { pendingEnsure = undefined; });
  };
  return {
    tell,
    get sharedSync() { return method() === "obsidian-sync"; },
    get git() { return proof && method() === "git" ? () => proof.privateFolderProof(signal) : undefined; },
    get ensureGit() { return proof && method() === "git" ? runEnsure : undefined; },
    ...(options ? { gitBackup } : {}),
    ...(privateHistory ? { privateHistory } : {}),
  };
}
