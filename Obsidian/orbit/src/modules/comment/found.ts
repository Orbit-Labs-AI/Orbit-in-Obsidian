import { comments, readThreads, threads } from "../../contracts/comment.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import { itemSource, itemTimes, limits } from "../../contracts/search.ts";
import type { Context } from "../../kernel/index.ts";
import { matchesScope, type PrivacyCheck } from "./privacy.ts";
import { standingOf, unsettled } from "./rules.ts";

export function foundComments(context: Context, privacy?: PrivacyCheck) {
  return itemSource(context, [threads, comments, registeredFiles], async function* (eye, scope, closed) {
    if (!privacy || !closed) return;
    const shared = scope === "shared" ? scope : undefined;
    const lookup = readThreads({ all: of => eye.all(of, shared), get: eye.get, wrote: eye.wrote, deletedOf: () => [] });
    const paths = new Map<FileKey, string>();
    for (const row of eye.all(registeredFiles, shared)) {
      if (!row.gone && !closed(row.path)) paths.set(row.file, row.path);
    }
    for (const current of eye.all(threads, shared)) {
      const { thread, visible } = lookup(current.thread);
      if (!thread || !visible.length || unsettled(thread, ["on"])) continue;
      const path = paths.get(thread.on as FileKey);
      if (thread.on.startsWith("file:") && !path) continue;
      if (!matchesScope(await privacy(thread.on, eye), thread, "content")) continue;
      const rows = visible.filter(row => row.$.private === thread.$.private);
      if (!rows.length || path && closed(path)) continue;
      const state = standingOf(thread).is;
      yield {
        item: thread.thread, title: rows[0]!.said.text.split("\n", 1)[0]!.slice(0, limits.title),
        ...itemTimes(thread.$), ...(path && { where: path }),
        ...(state === "resolved" && { state: { zh: "已解决", en: "Resolved" } }),
        texts: rows.map(comment => ({ at: comment.comment, text: comment.said.text })),
        properties: { status: [state] },
      };
    }
  });
}
