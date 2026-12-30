import { collection, digest, key, maybe, moment, one, operation, shape, text, writes, type Key, type Look, type Name, type Of, type Rec, type Watch } from "../kernel/index.ts";
import { authorOf } from "../shared/author.ts";
import { decisions, type DecisionKey } from "./decision.ts";
import { fileKey, fileRegister, type FileKey, type FileRegister } from "./document.ts";
import { projects, type ProjectKey } from "./project.ts";
import { tasks, type TaskKey } from "./task.ts";

const item = key(["task", "decision", "project"]);
export const modes = {
  follow: { zh: "关注", en: "Follow" }, mute: { zh: "静音", en: "Mute" }, normal: { zh: "恢复默认通知", en: "Restore default notifications" },
} as const;
export interface Subject { readonly item?: Key | null; readonly path?: string | null; readonly file?: FileKey | null }
const name = { zh: "关注与静音", en: "Followed and muted" };
export const subscriptions = collection({
  id: "notify.subscriptions", feature: "notify.news", neverShared: true, name,
  key: { key: key("subscription") },
  fields: { item: maybe(item), path: maybe(text(1_000)), file: maybe(fileKey), choice: maybe(shape({ mode: one(modes), since: moment() })) },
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
  writes: [writes(subscriptions, { create: true, fields: ["item", "path", "file", "choice"] })],
  refuses: { missing: { zh: "现在无法读取这个条目。", en: "This item cannot be read now." } },
  says: ({ mode }, language) => modes[mode][language],
});

export const trackSubscriptions = operation({
  id: "notify.track-notes", feature: "notify.news", does: "write", agent: "may", catalogue: "internal", when: { workspace: "team" },
  name: { zh: "跟随笔记移动", en: "Keep notification choices with moved notes" },
  what: { zh: "仅在检测到笔记移动或取得编号时自动运行，保留此设备上原有的关注或静音选择。", en: "Runs automatically only after a note moves or receives a file key. Keeps the existing choice on this device." },
  input: shape({}), writes: setSubscription.writes,
  says: (_, language) => language === "zh" ? "更新笔记的通知选择" : "Update notification choices for moved notes",
});

export function topic({ item: id, path, file }: Subject) {
  if (file) return file;
  if (id) return item.check(id).ok ? id : null;
  return path && /\.md$/i.test(path) ? `note:${path}` : null;
}

export interface SubscriptionSubject {
  readonly kind: "note" | "task" | "project" | "decision";
  readonly title: string;
  readonly mine: boolean;
  readonly file?: FileKey;
  readonly input: Omit<Of<typeof setSubscription.input>, "mode">;
}
export function subscriptionSubject(look: Look, subject: Subject, files?: FileRegister): SubscriptionSubject | undefined {
  const id = topic(subject);
  if (!id) return;
  if (subject.file || subject.path && !subject.item) {
    if (!files) return;
    const known = subject.file && files.about(subject.file, look);
    if (known && (known.is !== "here" || subject.path && subject.path !== known.path)) return;
    const path = known?.path ?? subject.path;
    if (!path || files.privacy(path, look, "existing") === "unknown") return;
    const file = files.keyOf(path, look);
    if (subject.file && (!file || !files.same(subject.file, file, look))) return;
    return { title: path.split("/").at(-1)!.replace(/\.md$/i, ""), mine: false, kind: "note", input: { path }, ...file && { file } };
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

export function ownSubscription(row: Rec<typeof subscriptions>, person: string) {
  const id = topic(row);
  return !!id && row.$.private && row.key === subscriptionKey(person, id);
}

function registerOf(look: Look & Partial<Pick<Watch, "items">>) {
  let files: FileRegister | undefined;
  look.items?.(fileRegister, all => { files = all[0]?.code; })();
  return files;
}

export function preference(look: Look, subject: Subject, files?: FileRegister) {
  const target = topic(subject);
  if (!target || look.by.agent) return;
  const choice = (id: string) => {
    const row = look.get(subscriptions, subscriptionKey(look.by.person, id));
    return row?.$.private && topic(row) === id ? row.choice ?? undefined : undefined;
  };
  if (subject.path && !subject.item && !subject.file) {
    for (const key of (files ?? registerOf(look))?.keysOf(subject.path, look) ?? []) {
      const found = choice(key);
      if (found) return found;
    }
  }
  return choice(target);
}

const reasons = {
  mine: { zh: "你写的", en: "Yours" }, named: { zh: "提到了你", en: "You’re named" }, follow: { zh: "你关注的", en: "You follow it" },
} as const satisfies Record<string, Name>;

export function reason(look: Look, row: Subject & { readonly at: string; readonly concerns: boolean }, current: SubscriptionSubject) {
  const choice = preference(look, current.file ? { file: current.file } : row);
  if (choice && (choice.mode === "mute" || row.at <= choice.since)) return;
  if (row.concerns) return current.kind === "note" || current.mine ? reasons.mine : reasons.named;
  return choice?.mode === "follow" ? reasons.follow : undefined;
}

export function follows(look: Look, row: Subject & { readonly at: string }, files?: FileRegister) {
  const choice = preference(look, row, files);
  return choice?.mode === "follow" && row.at > choice.since;
}
