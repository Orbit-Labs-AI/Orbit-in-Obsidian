import type { Host } from "../../../kernel/index.ts";

interface Git {
  text(args: string[], options: { ok?: number[]; signal?: AbortSignal; timeout: number }): Promise<string>;
}

export async function provePrivateFolder(git: Git, signal?: AbortSignal): ReturnType<NonNullable<NonNullable<Host["privacy"]>["git"]>> {
  const options = { ...(signal && { signal }), timeout: 5_000 };
  const folder = "Orbit/private/";
  const rule = await git.text(["check-ignore", "--verbose", "--no-index", "--", folder], { ...options, ok: [0, 1] });
  if (!/:\/?(?:Orbit\/)?private\/?\tOrbit\/private\/$/i.test(rule)) {
    const prefix = await git.text(["rev-parse", "--show-prefix"], options);
    if (!prefix || ![":" + prefix, ":/" + prefix].some(start => rule.endsWith(start + folder + "\t" + folder))) return "missing";
  }
  const path = ":(icase,literal)Orbit/private";
  if (await git.text(["ls-files", "--cached", "--", path], options)) return "tracked";
  if (await git.text(["rev-parse", "--is-shallow-repository"], options) !== "false") return "history";
  if (await git.text(["rev-list", "--all", "--reflog", "--full-history", "--max-count=1", "--", path], options)) return "history";
  return "excluded";
}
