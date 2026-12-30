import { collection, digest, key, maybe, moment, one, operation, shape, text, writes, type Key, type Look, type Name, type Of } from "../kernel/index.ts";
import { authorOf } from "../shared/author.ts";
import { decisions, type DecisionKey } from "./decision.ts";
import type { FileRegister } from "./document.ts";
import { projects, type ProjectKey } from "./project.ts";
import { tasks, type TaskKey } from "./task.ts";

const item = key(["task", "decision", "project"]);
export const modes = {
  follow: { zh: "关注", en: "Follow" }, mute: { zh: "静音", en: "Mute" }, normal: { zh: "恢复默认通知", en: "Restore default notifications" },
} as const;
export interface Subject { readonly item?: Key | null; readonly path?: string | null }
const name = { zh: "关注与静音", en: "Followed and muted" };
export const subscriptions = collection({
  id: "notify.subscriptions", feature: "notify.news", neverShared: true, name,
  key: { key: key("subscription") },
  fields: { item: maybe(item), path: maybe(text(1_000)), choice: shape({ mode: one(modes), since: moment() }) },
});

export const setSubscription = operation({
  id: "notify.subscribe", feature: "notify.news", does: "write", agent: "never", when: { workspace: "team" },
  name,
  what: { zh: "在此设备上关注或静音一篇笔记、一个任务、一个项目或一项决策。直接问你的事仍会通知你。", en: "Follow or mute a note, task, project or decision on this device. Direct requests still arrive." },
  input: shape({
    item: maybe(item, { zh: "任务、项目或决策的编号。与笔记路径二选一。", en: "Task, project or decision key. Give either this or a note path." }),
    path: maybe(text(1_000), { zh: "笔记在仓库中的路径。", en: "Note path in the vault." }),
    mode: one(modes, { zh: "关注和静音只能选一项。再次选择同一项或选 normal 可恢复默认通知。", en: "Follow and mute are exclusive. Repeat a choice or select normal to restore the default." }),
  }),
  writes: [writes(subscriptions, { create: true, fields: ["item", "path", "choice"] })],
  refuses: { missing: { zh: "现在无法读取这个条目。", en: "This item cannot be read now." } },
  says: ({ mode }, language) => modes[mode][language],
});

export function topic({ item: id, path }: Subject) {
  if (id) return item.check(id).ok ? id : null;
  return path && /\.md$/i.test(path) ? `note:${path}` : null;
}

export interface SubscriptionSubject {
  readonly kind: "note" | "task" | "project" | "decision";
  readonly title: string;
  readonly mine: boolean;
  readonly input: Omit<Of<typeof setSubscription.input>, "mode">;
}
export function subscriptionSubject(look: Look, subject: Subject, files?: FileRegister): SubscriptionSubject | undefined {
  const id = topic(subject);
  if (!id) return;
  if (subject.path && !subject.item) {
    if (!files || files.privacy(subject.path, look, "existing") === "unknown") return;
    return { title: subject.path.split("/").at(-1)!.replace(/\.md$/i, ""), mine: false, kind: "note", input: { path: subject.path } };
  }
  const kind = id.startsWith("task:") ? "task" : id.startsWith("decision:") ? "decision" : "project";
  const row = kind === "task" ? look.get(tasks, id as TaskKey)
    : kind === "decision" ? look.get(decisions, id as DecisionKey) : look.get(projects, id as ProjectKey);
  if (!row) return;
  const author = authorOf(row.$.made);
  return { title: look.nameOf(id), mine: author?.person === look.by.person && !author.agent, kind, input: { item: id as TaskKey | ProjectKey | DecisionKey } };
}

export const subscriptionKey = (person: string, target: string): Key<"subscription"> =>
  `subscription:${digest(JSON.stringify([person, target]))}`;

export function preference(look: Look, subject: Subject) {
  const target = topic(subject);
  if (!target || look.by.agent) return;
  const row = look.get(subscriptions, subscriptionKey(look.by.person, target));
  return row?.$.private && topic(row) === target ? row.choice : undefined;
}

const reasons = {
  mine: { zh: "你写的", en: "Yours" }, named: { zh: "提到了你", en: "You’re named" }, follow: { zh: "你关注的", en: "You follow it" },
} as const satisfies Record<string, Name>;

export function reason(look: Look, row: Subject & { readonly at: string; readonly concerns: boolean }, current: SubscriptionSubject) {
  const choice = preference(look, row);
  if (choice && (choice.mode === "mute" || row.at <= choice.since)) return;
  if (row.concerns) return current.kind === "note" || current.mine ? reasons.mine : reasons.named;
  return choice?.mode === "follow" ? reasons.follow : undefined;
}

export function follows(look: Look, row: Subject & { readonly at: string }) {
  const choice = preference(look, row);
  return choice?.mode === "follow" && row.at > choice.since;
}
