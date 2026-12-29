import { privateFolders } from "../../../shared/orbit-root.ts";
import type { Host } from "../../../kernel/index.ts";

interface Git {
  text(args: string[], options: { ok?: number[]; signal?: AbortSignal; timeout: number }): Promise<string>;
}

export async function provePrivateFolder(git: Git, signal?: AbortSignal): ReturnType<NonNullable<NonNullable<Host["privacy"]>["git"]>> {
  const options = { ...(signal && { signal }), timeout: 5_000 };
  for (const folder of privateFolders) {
    const rule = await git.text(["check-ignore", "--verbose", "--no-index", "--", folder], { ...options, ok: [0, 1] });
    const [source, matched] = rule.split("\t");
    if (!source || matched !== folder) return "missing";
    const pattern = source.slice(source.lastIndexOf(":") + 1).replace(/^\/|\/$/g, "");
    const name = folder.slice(0, -1);
    if (pattern !== "private" && pattern !== name) {
      const prefix = await git.text(["rev-parse", "--show-prefix"], options);
      if (!prefix || pattern !== prefix + name) return "missing";
    }
  }
  const paths = privateFolders.map(folder => ":(icase,literal)" + folder.slice(0, -1));
  if (await git.text(["ls-files", "--cached", "--", ...paths], options)) return "tracked";
  if (await git.text(["rev-parse", "--is-shallow-repository"], options) !== "false") return "history";
  if (await git.text(["rev-list", "--all", "--reflog", "--full-history", "--max-count=1", "--", ...paths], options)) return "history";
  return "excluded";
}
