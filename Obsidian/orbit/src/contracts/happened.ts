import { flag, moment, one, orNull, point, shape, text, whole } from "../kernel/index.ts";
import type { Eye, Key, Name, Of, Setting, Stay } from "../kernel/index.ts";
import type { Act as Press } from "./detail.ts";

// Stands apart from activity.ts, which names the records of the modules that give to this point: together they would wait for each other.

export const limits = { page: 50, most: 500, title: 300, path: 1_000, days: 120, notes: 5_000, entries: 10_000, arrived: 1_000_000, sources: 50 } as const;

// What has happened: the one place where it is read

/** Where a change was made. An agent stands in `by`. An edit of a note is no act of Orbit, so only its way into the vault is known: in a team that is `away` for what came by sync. */
export const origins = {
  here: { zh: "这台设备", en: "This device" }, mine: { zh: "你的其他设备", en: "Your other devices" },
  others: { zh: "其他人", en: "Other people" }, away: { zh: "另一台设备", en: "Another device" }, outside: { zh: "Orbit 之外", en: "Outside Orbit" },
} as const satisfies Record<string, Name>;
export type Origin = keyof typeof origins;

export const person = text(80), agent = orNull(text(80));
/** What every line says. */
export const has = {
  line: text(300, { zh: "这一条的编号，所有来源中只有一条用它", en: "The key of this line, which no other source uses for another one" }),
  at: moment({ zh: "什么时候，按当时那台设备的时钟", en: "When, by the clock of the device where it was done" }),
  by: orNull(shape({ person, agent }), { zh: "谁做的；Agent 与它代表的人写在一起，不知道时为空。Orbit 还不认识的提交作者写成 `git:` 加上他在 Git 中的名字", en: "Who did it, an agent together with the person he works for; empty if it isn’t known. An author of a commit whom Orbit doesn’t know stands as git: and the name he gave Git" }),
  from: one(origins),
  event: text(100, { zh: "哪一种事，如 task.finished、comment.created；点号前是模块", en: "What kind of thing it is, such as task.finished or comment.created; the part before the dot is the module" }),
  says: shape({ zh: text(300), en: text(300) }, { zh: "发生了什么", en: "What happened" }),
  item: orNull(text<Key>(400, { zh: "哪个条目", en: "The item" })), part: orNull(text<Key>(400, { zh: "条目中的哪一处，如讨论中的一条评论", en: "Which part of the item, such as one comment of a thread" })),
  path: orNull(text(limits.path, { zh: "哪篇笔记或哪个文件", en: "The note or file" })),
  title: text(limits.title), under: orNull(text(limits.title, { zh: "所在的项目、笔记、条目或文件夹", en: "The project, note, item or folder that it is in" })),
  place: orNull(text(limits.path, { zh: "属于哪个项目（编号）或文件夹；可以用作 where", en: "The key of the project or the folder that it belongs to, as `where` takes it" })),
  times: whole(1, 1_000_000, { zh: "这一条代表几次：同一天里对同一条目的连续几次，或同一人一口气改动的五篇以上笔记，这时 path 是它们共同的文件夹", en: "How many this line stands for: several in a row on one item on the same day, or five and more notes that one person or agent changed in one go; `path` is then the folder they share" }),
  first: orNull(moment({ zh: "其中的第一次", en: "The first of them" })),
  concerns: flag({ zh: "别人或 Agent 动了与使用者有关的东西：由他新建，或写着他的名字", en: "Somebody else or an agent did it to something of the person: he made it, or it names him" }),
  fresh: flag({ zh: "上次查看之后才到这台设备", en: "It has come to this device since the last visit" }),
  private: flag({ zh: "只有本人能看到", en: "Only the person can see it" }),
};
const happenedLine = shape(has);
export type Happened = Of<typeof happenedLine>;

export interface Ask {
  /** Only what stands after this place in the order: later `at` first, then `line` from z to a. */
  readonly before: { readonly at: string; readonly line: string } | null;
  /** Nothing from before this moment. */
  readonly until: string | null;
  readonly record: Key | null;
  /** The last visit of this person on this device. */
  readonly visit: { readonly arrived: string; readonly at: string } | null;
  /** Somebody looks, so that the commits of Git may be read. Without it no program starts. */
  readonly git: boolean;
  readonly most: number;
}
export interface Found {
  /** In that order, without a gap, at most `most`. */
  readonly lines: readonly Happened[];
  /** It has nothing older. */
  readonly end: boolean;
  /** How far it has read where that is further than its last line: it knows of nothing between the two. */
  readonly reached?: { readonly at: string; readonly line: string };
  /** Everything since this moment is here; null if nothing is missing. */
  readonly since: string | null;
}
/** Whoever knows of something that has happened reads it here when somebody asks, and not before. It writes nothing. An agent gets no line that is private. */
export interface HappenedSource {
  read(look: Eye, ask: Ask): Found | Promise<Found>;
  /** What a press does where it isn’t the item or the note that opens. */
  opens?(one: Happened, stay: Stay): Press | null;
}
/** `name` stands above the list where it can't be read. `tells`: the setting that decides whether notify tells of its lines that concern the person. Without it none of them is told. */
export const happened = point<{ readonly name: Name; readonly tells?: Setting<boolean> }, HappenedSource>({ id: "activity.happened", feature: "activity.timeline", name: { zh: "发生过的事", en: "What has happened" } });
