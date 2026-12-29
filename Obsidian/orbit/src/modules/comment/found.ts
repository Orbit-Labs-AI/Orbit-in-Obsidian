import { comments, readThreads, threads } from "../../contracts/comment.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import { itemSource, itemTimes, limits } from "../../contracts/search.ts";
import type { Context, Eye } from "../../kernel/index.ts";
import { matchesScope, type PrivacyCheck } from "./privacy.ts";
import { standingOf, unsettled } from "./rules.ts";

export function foundComments(context: Context, privacy?: PrivacyCheck, registerReady?: Promise<void>) {
  return itemSource(context, [threads, comments, registeredFiles], async function* (eye, scope, closed) {
    if (!privacy || !closed) return;
    await registerReady;
    const shared = scope === "shared" ? scope : undefined;
    const lookup = readThreads({ all: of => eye.all(of, shared), get: eye.get, wrote: eye.wrote, deletedOf: () => [] });
    const files = new Map([...eye.all(registeredFiles, shared)].map(row => [row.file, row]));
    const pathOf = (key: FileKey) => {
      let row = files.get(key);
      const seen = new Set<FileKey>();
      while (row?.sameAs) {
        if (seen.has(row.file)) return;
        seen.add(row.file);
        row = files.get(row.sameAs);
      }
      return row && !row.gone ? row.path : undefined;
    };
    const allowed = (of: unknown, key: string) => of !== registeredFiles || files.has(key as FileKey);
    const reader: Eye = shared ? {
      ...eye, readPrivate: () => false, all: of => eye.all(of, shared),
      get: (of, key) => allowed(of, key) ? eye.get(of, key) : undefined,
      fate: (of, key) => allowed(of, key) ? eye.fate(of, key) : "unknown",
      wrote: (of, key, field, member) => allowed(of, key) ? eye.wrote(of, key, field, member) : null,
      deleted: () => undefined, deletedOf: () => [],
    } : eye;
    for (const current of eye.all(threads, shared)) {
      const { thread, visible } = lookup(current.thread);
      if (!thread || !visible.length || unsettled(thread, ["on"])) continue;
      const path = pathOf(thread.on as FileKey);
      if (thread.on.startsWith("file:") && (!path || closed(path))) continue;
      if (!matchesScope(await privacy(thread.on, reader), thread, "content")) continue;
      const rows = visible.filter(row => row.$.private === thread.$.private);
      if (!rows.length) continue;
      let changed = thread.$.last.at;
      for (const row of rows) {
        const at = row.$.last.at;
        if (at && (!changed || Date.parse(at) > Date.parse(changed))) changed = at;
      }
      const state = standingOf(thread).is;
      yield {
        item: thread.thread, title: rows[0]!.said.text.split("\n", 1)[0]!.slice(0, limits.title),
        ...itemTimes(thread.$), ...(changed && { changed }), ...(path && { where: path }),
        ...(state === "resolved" && { state: { zh: "已解决", en: "Resolved" } }),
        texts: rows.map(comment => ({ at: comment.comment, text: comment.said.text })),
        properties: { status: [state] },
      };
    }
  });
}
