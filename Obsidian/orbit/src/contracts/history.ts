import { touching } from "./access-touches.ts";
import {
  collection, command, contract, either, files, flag, give, list, maybe, moment, one, operation, orNull, point, service, shape, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Moment, Of, Press, Words } from "../kernel/index.ts";
import { versionHistory } from "./anchor.ts";
import { docmodelModule, managedNotes } from "./docmodel.ts";
import { registeredFiles } from "./document.ts";


export const sources = {
  git: { zh: "Git", en: "Git" },
  "obsidian-sync": { zh: "Obsidian Sync", en: "Obsidian Sync" },
  recovery: { zh: "文件恢复", en: "File recovery" },
  kept: { zh: "这台设备保留的版本", en: "Kept on this device" },
} as const;
export type SourceId = keyof typeof sources;

export const sourceStates = ["ready", "empty", "partial", "off", "not-here", "unreadable", "person-only"] as const;
export type SourceState = (typeof sourceStates)[number];

/** What a person reads where a source has nothing to show. `ready` needs no words. */
export const sourceSays = {
  git: {
    empty: { zh: "Git 还没有提交过这篇笔记。", en: "No Git commit holds this note yet." },
    partial: { zh: "这里只有 Git 的部分历史，可能是浅克隆或备份读取失败。", en: "Only part of Git’s history is here: the clone may be shallow, or a backup couldn’t be read." },
    off: { zh: "这个仓库不在 Git 仓库的根目录，或电脑上没有 Git 2.46 以上的版本。", en: "This vault isn’t the root of a Git repository, or this computer lacks Git 2.46 or later." },
    "not-here": { zh: "手机和平板没有 Git。请在电脑上查看 Git 中的版本。", en: "Phones and tablets have no Git. See the versions in Git on a computer." },
    unreadable: { zh: "暂时无法读取 Git 历史，请重试。", en: "Git’s history can’t be read right now. Try again." },
  },
  "obsidian-sync": {
    empty: { zh: "Obsidian Sync 还没有这篇笔记的版本。", en: "Obsidian Sync has no version of this note yet." },
    partial: { zh: "只读到 Obsidian Sync 的一部分版本，请检查网络后重试。", en: "Only some versions came from Obsidian Sync. Check the connection and try again." },
    off: { zh: "这个仓库没有启用 Obsidian Sync。", en: "Obsidian Sync isn’t on for this vault." },
    "not-here": { zh: "这个版本的 Obsidian 不提供 Obsidian Sync 的历史版本。", en: "This version of Obsidian doesn’t offer Sync’s version history." },
    unreadable: { zh: "无法读取 Obsidian Sync 的历史版本，请检查网络后重试。", en: "Obsidian Sync’s versions can’t be read. Check the connection and try again." },
  },
  recovery: {
    empty: { zh: "“文件恢复”还没有这篇笔记的快照。", en: "File recovery has no snapshot of this note yet." },
    partial: { zh: "“文件恢复”只在这台设备保留最近的快照。", en: "File recovery keeps only recent snapshots, on this device." },
    off: { zh: "尚未启用 Obsidian 的核心插件“文件恢复”。", en: "Obsidian’s core plugin File recovery is off." },
    "not-here": { zh: "这个版本的 Obsidian 不提供“文件恢复”的快照。", en: "This version of Obsidian doesn’t offer the snapshots of File recovery." },
    unreadable: { zh: "暂时无法读取“文件恢复”的快照，请重试。", en: "The snapshots of File recovery can’t be read right now. Try again." },
  },
  kept: {
    empty: { zh: "Orbit 近 30 天没有替换过这篇笔记，因此没有保留版本。", en: "Orbit hasn’t replaced this note in the last 30 days, so it kept no version." },
    off: { zh: "这台设备的版本存储不可用。", en: "The store for kept versions isn’t available on this device." },
    unreadable: { zh: "暂时无法读取这台设备保留的版本，请重试。", en: "The versions kept on this device can’t be read right now. Try again." },
    "person-only": { zh: "这台设备保留的版本仅限本人查看。", en: "Only the person can see the versions kept on this device." },
  },
} as const satisfies { readonly [Source in SourceId]: { readonly [State in SourceState]?: Words } };

const TEXT = 1_048_576, PATH = 1_100, MOST = 200, BATCH = 50;
const notePath = text(PATH, { zh: "哪篇笔记：在仓库中的路径，如 Projects/Delta.md，或持久编号（file:…）", en: "The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…)" });
const versionId = text(300, { zh: "版本编号，照抄 history.list-versions 的 id", en: "Which version: the id that history.list-versions gave" });
/** The fingerprint of a whole text as docmodel names it; equal texts have the same one in every source. */
const textVersion = text(80, { zh: "笔记正文的版本，照抄 docmodel.get 的 version", en: "A version of the text, as docmodel.get names it" });
const source = one(sources);

export const versionInfo = shape({
  id: versionId, source, at: moment(),
  path: text(PATH, { zh: "当时的路径", en: "Where the note was then" }),
  by: orNull(shape({ name: text(300), email: text(300) }, { zh: "谁写的；来源不知道时为 null", en: "Who wrote it; null if the source doesn’t know" })),
  message: orNull(text(20_000)),
  isNew: flag({ zh: "上次查看之后才到这台设备，不论写于何时", en: "It reached this device after the last look, whenever it was written" }),
});
export type VersionInfo = Of<typeof versionInfo>;

export type VersionText = { readonly is: "text"; readonly text: string } | { readonly is: "deleted" | "too-large" | "gone" | "unreadable" };

export interface SourceList {
  readonly state: SourceState;
  /** Newest first. */
  readonly versions: readonly Omit<VersionInfo, "source">[];
  readonly next: string | null;
  /** The newest thing this source knows of the note. Given back as `since`, it tells what has arrived later. */
  readonly mark: string | null;
}
export interface LineAuthor { readonly line: number; readonly by: VersionInfo["by"]; readonly at: Moment | null }
/** One place that keeps earlier versions. Reads only, starts nothing before it is asked, and never rejects because of its own trouble: that is a state. */
export interface NoteSource {
  readonly id: SourceId;
  list(path: string, ask: { readonly most: number; readonly after: string | null; readonly since: string | null }, signal: AbortSignal): Promise<SourceList>;
  /** All texts of a batch at once. Text has LF and no byte order mark. */
  read(versions: readonly { readonly id: string; readonly path: string }[], signal: AbortSignal): Promise<ReadonlyMap<string, VersionText>>;
  /** Only where the source knows people: who wrote these lines (from 1) of the newest version it has. */
  authors?(lines: ReadonlyMap<string, readonly number[]>, signal: AbortSignal): Promise<ReadonlyMap<string, readonly LineAuthor[]>>;
}
/** The sources of this device for whoever asks: an agent isn’t given what the guard keeps for the person. */
export interface NoteVersions {
  readonly sources: readonly NoteSource[];
  onArrival?(tell: () => void): () => void;
}
export const noteVersions = service<NoteVersions>("host.note-versions", {
  zh: "当前无法读取笔记的历史版本。", en: "Earlier versions of notes can’t be read here.",
}, ["history"]);

const refusals = {
  "no-note": { zh: "没有这篇笔记。", en: "There is no such note." },
  gone: { zh: "这个版本已不在来源中，请刷新列表。", en: "The source no longer has this version. Refresh the list." },
  "too-large": { zh: "这篇笔记超过 1 MB，无法显示或恢复这个版本。", en: "The note is larger than 1 MB, so this version can’t be shown or brought back." },
  unreadable: { zh: "暂时无法读取这个版本，请重试。", en: "This version can’t be read right now. Try again." },
} as const satisfies Record<string, Words>;

export const listVersions = operation({
  id: "history.list-versions", feature: "history.note-timeline", does: "read", agent: "may", uses: [noteVersions],
  name: { zh: "列出笔记的历史版本", en: "List the versions of a note" },
  what: { zh: "把 Git、Obsidian Sync、文件恢复和这台设备保留的版本排成一列，新的在前，包括改名之前的。没有版本的来源会说明原因。", en: "One list from Git, Obsidian Sync, File recovery and what Orbit kept, newest first, also from before a rename. A source without versions says why." },
  input: shape({
    path: notePath,
    from: maybe(list(source, 4, { zh: "只看这些来源", en: "Only these sources" })),
    most: maybe(whole(1, MOST, { zh: "最多几个，默认 50", en: "How many at most, 50 unless said otherwise" })),
    after: maybe(text(4_000, { zh: "上一次回答的 next", en: "`next` of the answer before" })),
  }),
  output: shape({
    path: text(PATH), versions: list(versionInfo, MOST),
    sources: list(shape({ source, state: one(sourceStates), says: orNull(shape({ zh: text(500), en: text(500) })) }), 4),
    next: orNull(text(4_000, { zh: "还有更早的版本时，作为 after 传回", en: "Pass it on as `after` for earlier versions" })),
  }),
  refuses: { "no-note": refusals["no-note"] },
  example: { input: { path: "Projects/Delta.md" } },
});

export const getVersion = operation({
  id: "history.get-version", feature: "history.note-timeline", does: "read", agent: "may", uses: [noteVersions],
  name: { zh: "读取一个历史版本", en: "Read an earlier version" },
  what: { zh: "给出笔记在那个版本的全文，不修改现在的笔记。", en: "Gives the whole text of a note in that version and leaves the note as it is." },
  input: shape({ path: notePath, version: versionId }),
  output: shape({ text: text(TEXT), version: textVersion }),
  refuses: refusals,
  example: { input: { path: "Projects/Delta.md", version: "git:4f2c0d9b7a615e38c1d4a0b6f8e92d3c5a7b1e60" } },
});

const nothing = shape({ is: one({
  "no-source": { zh: "这台设备没有任何来源", en: "This device has no source at all" },
  "not-here-yet": { zh: "来源中还没有所问的版本", en: "No source has the version yet" },
  unreadable: { zh: "来源暂时无法读取", en: "The sources can’t be read right now" },
}) });

export const getVersions = operation({
  id: "history.get-versions", feature: "history.note-timeline", does: "read", agent: "may", uses: [noteVersions],
  name: { zh: "读取两个版本之间的正文", en: "Read the texts between two versions" },
  what: { zh: "一次为多篇笔记给出两个版本之间的正文，旧的在前，均匀取至多 most 份，首尾必在其中。", en: "For many notes at once: the texts from one version to another, oldest first, evenly thinned to `most`, with both ends." },
  input: shape({ requests: list(shape({ file: notePath, from: textVersion, to: textVersion, most: whole(2, 32) }), BATCH) }),
  output: shape({ answers: list(either(
    shape({ is: one(["versions"]), texts: list(shape({ version: textVersion, at: orNull(moment()), text: text(TEXT), more: flag({ zh: "它与下一份之间略去了版本", en: "Versions between it and the next one were left out" }) }), 32) }),
    nothing,
  ), BATCH) }),
  example: { input: { requests: [{ file: "Projects/Delta.md", from: "k3f9x2ab01", to: "p0s8wz4e77", most: 8 }] } },
});

export const getAuthors = operation({
  id: "history.get-authors", feature: "history.git-source", does: "read", agent: "may", uses: [noteVersions],
  name: { zh: "查看各行由谁写下", en: "See who wrote which lines" },
  what: { zh: "一次为多处原文给出作者。只有 Git 知道作者；尚未提交的行为 null，从不猜测。", en: "Names the authors of passages in many notes at once. Only Git knows them; a line that no commit holds yet is null, never a guess." },
  input: shape({ requests: list(shape({ file: notePath, version: textVersion, from: whole(1, 1_000_000, { zh: "第一行，从 1 数起", en: "First line, counted from 1" }), to: whole(1, 1_000_000) }), BATCH) }),
  output: shape({ answers: list(either(
    shape({ is: one(["authors"]), lines: list(shape({ line: whole(1, 1_000_000), by: versionInfo.fields.by, at: orNull(moment()) }), 5_000) }),
    nothing,
  ), BATCH) }),
  example: { input: { requests: [{ file: "Projects/Delta.md", version: "k3f9x2ab01", from: 3, to: 5 }] } },
});

const span = shape({ from: whole(0, TEXT), to: whole(0, TEXT) });
export const restoreVersion = operation({
  id: "history.restore", feature: "history.restore", does: "reach", stays: "here", agent: "asks", inNotes: true, uses: [files, noteVersions],
  name: { zh: "恢复历史版本", en: "Bring back an earlier version" },
  what: { zh: "用旧版本替换整篇笔记或其中一段。现在的内容会先保留 30 天，打开的笔记可以直接撤销。确认之后笔记又有修改时不写入。", en: "Puts an earlier version in place of the note or of one passage. What stands there now is kept for 30 days first, and an open note can undo it. Nothing is written if the note changed after it was shown." },
  input: shape({
    path: notePath, version: versionId, since: textVersion,
    passage: maybe(shape({ now: span, then: span }, { zh: "只恢复一段：现在正文中的位置和旧版本中的位置", en: "Only one passage: where it stands in the note now and where in the earlier version" })),
  }),
  output: shape({ version: textVersion }),
  refuses: {
    ...refusals,
    changed: { zh: "笔记刚有修改，没有恢复。请核对新的对比后重试。", en: "The note changed, so nothing was brought back. Check the new comparison and try again." },
  },
  says: ({ path, passage }, language, nameOf) => {
    const name = path.startsWith("file:") ? nameOf(path) : path;
    return language === "zh" ? `把“${name}”${passage ? "的一段" : ""}恢复为旧版本` : `Bring back ${passage ? "a passage" : "an earlier version"} of "${name}"`;
  },
  saysField: "path",
});

export const looks = collection({
  id: "history.looks", feature: "history.since-last-look", place: "device", most: 1_000,
  name: { zh: "上次看到哪个版本", en: "Versions last looked at" },
  key: { path: text(PATH) },
  fields: { marks: list(shape({ source, mark: text(300) }), 4) },
});
export const keepLook = operation({
  id: "history.keep-look", feature: "history.since-last-look", does: "write", silent: true, agent: "never",
  name: { zh: "记下看到的版本", en: "Remember what was looked at" },
  what: { zh: "本人看过修改记录后，由页面记下各来源当时的最新版本，只留在这台设备。", en: "Called by the page once the person has seen it: the newest version of each source, on this device only." },
  input: shape({ path: text(PATH), marks: looks.fields.marks }),
  writes: [writes(looks, { create: true, fields: ["marks"] })],
});

export interface VersionMark {
  /** The text that was read when it was written; the moment decides where no source has that text. */
  readonly version: string | null;
  readonly at: Moment;
  readonly icon: string;
  readonly words: Words;
  readonly opens: Press;
}
/** What was written while somebody read a certain version, such as a comment. */
export const versionMarks = point<Record<never, never>, (path: string, signal: AbortSignal) => Promise<readonly VersionMark[]>>({
  id: "history.marks", feature: "history.comment-versions", name: { zh: "写在某个版本上的内容", en: "Written on a version" },
});

export const openHistory = operation({
  id: "history.open", feature: "history.note-timeline", does: "read", agent: "may",
  name: { zh: "查看修改记录", en: "Show the history of this note" },
  what: { zh: "打开一篇笔记的修改记录，可以直接停在某个版本。", en: "Opens the history of a note, at one version if you name it." },
  input: shape({ path: notePath, version: maybe(versionId) }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-note": refusals["no-note"] },
  example: { input: { path: "Projects/Delta.md" }, output: { shown: "here" } },
});
export const historyView = view({
  id: "history.note", feature: "history.note-timeline", name: { zh: "修改记录", en: "Note history" }, icon: "history", place: "side",
  input: openHistory.input, type: "orbit-changes",
  replaces: ["team/orbit-identity/view/orbit-changes", "team/orbit-notify/view/orbit-changes", "personal/orbit-personal/view/orbit-changes"],
});

export const historyModule = contract({
  id: "history", name: { zh: "历史", en: "History" },
  what: { zh: "看清一篇笔记怎样变成现在的样子，并取回旧的内容。", en: "Shows how a note came to be what it is and brings back what it was." },
  needs: [docmodelModule],
  reads: [registeredFiles],
  collections: [looks],
  operations: { getAuthors, getVersion, getVersions, keepLook, listVersions, openHistory, restoreVersion },
  points: [versionMarks],
  gives: [
    way("menu", openHistory, { id: "history.menu", at: "file", group: "open", icon: "history", menuGroup: 1, menuOrder: 10 }),
    historyView,
    give(managedNotes, { id: "history.notes", feature: "history.restore", data: {} }),
    command(openHistory, { icon: "history", needs: "note", replaces: ["personal/orbit-personal/command/show-history"] }),
    touching(restoreVersion, ({ path }) => [{ does: "edit", path }]),
    give(versionHistory, { id: "history.versions", feature: "history.note-timeline", data: {} }),
  ],
  skill: {
    zh: "想知道笔记以前怎么写、谁改过时，先用 history.list-versions，再用 history.get-version 读需要的版本。只有使用者要求恢复时才调用 history.restore，since 填 docmodel.get 刚给出的 version。",
    en: "To learn what a note said before or who changed it, use history.list-versions, then history.get-version for the versions you need. Call history.restore only if the person asks for it, with `since` = the version docmodel.get has just given.",
  },
});
