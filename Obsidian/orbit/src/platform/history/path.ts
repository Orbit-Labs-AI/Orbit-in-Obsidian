import { isOrbitRoot, isPrivateVaultPath } from "../../shared/orbit-root.ts";
import { foldVaultPathKey } from "../../shared/path.ts";

export function historyPath(path: string): boolean {
  if (!path || path.length > 1100 || !path.isWellFormed() || /[\\\p{Cc}]|^[a-z]:/iu.test(path)) return false;
  if (path.split("/").some(part => !part || part === "." || part === ".." || /^\.git$/i.test(part))) return false;
  const folded = foldVaultPathKey(path);
  const [root, folder] = folded.split("/", 2);
  return !isPrivateVaultPath(folded) && !(folder === "kept" && isOrbitRoot(root!));
}
