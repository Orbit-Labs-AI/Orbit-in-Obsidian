import { comments, threads, type Comment, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { tasks, type Beside, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Difference, type Item } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import { creditsProof, proofOf } from "../../shared/record-credit.ts";
import type { PrivacyCheck } from "./privacy.ts";
import { projectThread, readable, standingOf, unsettled } from "./rules.ts";

const notReady = () => new Refusal("not-ready", { en: "Some discussions are not ready to share. The task page has not changed.", zh: "部分讨论还不能确认是否可以共享，任务页未更新。" });

function update<K extends string, V extends string>(map: Map<K, V>, change: Difference<K>, all: () => Iterable<K>, next: (key: K) => V | null | undefined) {
  const affected = new Set<V>();
  const keys = change.all ? new Set([...map.keys(), ...all()]) : [...change.came, ...change.changed, ...change.went];
  for (const key of keys) {
    const before = map.get(key), after = next(key);
    if (before) affected.add(before);
    if (after) { map.set(key, after); affected.add(after); }
    else map.delete(key);
  }
  return affected;
}

export function readableTasks(context: Context, privacy?: PrivacyCheck): Beside {
  let identityNow: IdentityReads | undefined, current: readonly Item<Record<string, never>, IdentityReads>[] = [], loading: Promise<IdentityReads | undefined> | undefined;
  context.defer(context.items(identityReads, items => {
    current = items;
    const item = items[0];
    if (!item) { identityNow = undefined; loading = undefined; return; }
    if (item.code) { identityNow = item.code; loading = undefined; return; }
    loading = item.load().then(code => { if (!context.signal.aborted) identityNow = code; return code; }, () => undefined);
  }));
  const watchers = new Set<() => void>();
  context.hear(identityChanged, () => { for (const report of [...watchers]) report(); });
  return {
    watchReadable(changed) {
      const on = new Map<ThreadKey, TaskKey>(), inThread = new Map<CommentKey, ThreadKey>();
      const report = () => { const keys = [...new Set(on.values())]; if (keys.length) changed(keys); };
      watchers.add(report);
      const stopThreads = context.live(threads, { where: row => !row.$.private }, (rows, diff) => {
        const touched = update(on, diff, () => rows.map(row => row.thread), key => {
          const item = context.get(threads, key)?.on;
          return item?.startsWith("task:") ? item as TaskKey : null;
        });
        if (touched.size) changed([...touched]);
      });
      const stopComments = context.live(comments, { where: row => !row.$.private }, (rows, diff) => {
        const touched = update(inThread, diff, () => rows.map(row => row.comment), key => context.get(comments, key)?.thread);
        const keys = [...touched].flatMap(key => on.get(key) ?? []);
        if (keys.length) changed(keys);
      });
      return () => { watchers.delete(report); stopThreads(); stopComments(); };
    },
    async readable(keys, eye) {
      const reads = identityNow ?? (loading ? await loading : current[0] ? await current[0].load().catch(() => undefined) : undefined);
      const wanted = new Set(keys), groups = new Map<ThreadKey, Comment[]>(), result = new Map<TaskKey, string>();
      for (const row of eye.all(comments, "shared")) {
        if (!row.thread || row.$.private) continue;
        const group = groups.get(row.thread) ?? [];
        group.push(row);
        groups.set(row.thread, group);
      }
      for (const row of eye.all(threads, "shared")) {
        const key = row.on as TaskKey;
        if (!wanted.has(key) || row.$.private) continue;
        const task = eye.get(tasks, key);
        if (task?.$.private) continue;
        if (!task || unsettled(row, ["on"])) throw notReady();
        const permission = privacy ? await privacy(key, eye) : classifyTarget(context.workspace, undefined, key, () => task);
        if (permission === "unknown") throw notReady();
        if (permission === "private") continue;
        const view = projectThread(eye, row, groups.get(row.thread) ?? [], []);
        if (!view.thread) continue;
        const copy = readable(view.visible.flatMap(comment => {
          if (unsettled(comment, ["thread", "said"])) throw notReady();
          const by = authorOf(comment.$.made), at = writtenAt(comment.$.made);
          if (context.workspace.kind === "solo" && by?.person !== context.me) return [];
          const proof = proofOf([comment.$.made, comment.$.last], { workspace: context.workspace.kind, private: comment.$.private, identity: reads });
          if (proof.state === "unknown" && proof.why === "loading") throw notReady();
          const name = creditsProof(proof)
            ? by?.agent?.id ?? by?.person ?? context.say({ en: "Unknown", zh: "未知" })
            : context.say({ en: "Somebody not known yet", zh: "尚未识别的人" });
          return [{ name, day: at ?? context.say({ en: "Unknown time", zh: "时间未知" }), text: comment.said.text, private: comment.$.private }];
        }));
        if (!copy) continue;
        const label = standingOf(view.thread).is === "resolved" ? { en: "Resolved", zh: "已解决" } : { en: "Open discussion", zh: "未解决的讨论" };
        result.set(key, [result.get(key), context.say(label), copy].filter(Boolean).join("\n\n"));
      }
      return result;
    },
  };
}
