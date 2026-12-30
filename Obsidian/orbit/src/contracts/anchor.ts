import { followWords, type Transit } from "./compose-follow.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import {
  collection,
  contract,
  either,
  event,
  flag,
  give,
  key,
  list,
  maybe,
  moment,
  one,
  operation,
  orNull,
  point,
  shape,
  text,
  whole,
  writes,
} from "../kernel/index.ts";
import type { Eye, Key, Moment, Name, Of, Rec, Stamp, Tx } from "../kernel/index.ts";
import { registeredFiles, type FileKey } from "./document.ts";
import { eraseCopies } from "./erase.ts";

export type { FileKey };
export type AnchorKey = Key<"anchor">;
export type Place = string;
export type Version = string;
export type PersonId = string;

export const place = text<Place>(400);
export const version = text<Version>(80);
const sum = text(16);
const size = whole(0, 50_000_000);

export const span = shape({ from: size, to: size });
export type Span = Of<typeof span>;

export const selection = shape(
  { at: place, since: version, span: maybe(span) },
  {
    zh: "所选原文的位置、读取时的版本和确切的起止字符",
    en: "Where the selected passage stands, the version that was read, and its exact characters",
  },
);
export type Selection = Of<typeof selection>;

export const evidence = shape({
  version,
  place,
  around: maybe(orNull(place)),
  span: maybe(orNull(span)),
  words: text(4_000),
  end: text(1_100),
  length: size,
  before: text(200),
  after: text(200),
  headings: list(text(300), 6),
  sum,
  rest: sum,
});
export type Evidence = Of<typeof evidence>;

export const step = shape({
  of: sum,
  version,
  place,
  around: maybe(orNull(place)),
  span: maybe(orNull(span)),
  blocks: sum,
  sure: flag(),
});
export type Step = Of<typeof step>;

export const oldPassage = shape({
  text: text(64),
  from: size,
  length: size,
  quote: text(4_000),
  before: text(64),
  after: text(64),
  headings: list(text(300), 6),
});
export type OldPassage = Of<typeof oldPassage>;

export const passages = collection({
  id: "anchor.passages",
  feature: "anchor.find",
  oldRights: {},
  name: { zh: "所指的原文", en: "Passages that are pointed at" },
  key: { key: key("anchor") },
  fields: {
    file: maybe(key("file")),
    read: maybe(evidence),
    old: maybe(shape({ first: oldPassage, last: maybe(orNull(oldPassage)) })),
    chosen: maybe(evidence),
    step: maybe(step),
  },
  quiet: ["step"],
  replaces: ["team/orbit-comments/record/Collaboration/state/anchors/<topic>--<login>--<device>.json"],
});
export type PassageRow = Rec<typeof passages>;

export const rivalChoices = (row: PassageRow) =>
  row.$.open.flatMap((one): { value: Evidence | null; wrote: Stamp }[] => {
    if (one.is !== "other-value" || one.field !== "chosen") return [];
    if (one.value === null) return [{ value: null, wrote: one.wrote }];
    const checked = evidence.check(one.value);
    return checked.ok ? [{ value: checked.value, wrote: one.wrote }] : [];
  });

export const seen = collection({
  id: "anchor.seen",
  feature: "anchor.restart",
  name: { zh: "这台设备找到的位置", en: "Places found on this device" },
  key: { key: key("anchor") },
  place: "device",
  most: 20_000,
  fields: {
    step: maybe(step),
    checked: maybe(version),
    basis: maybe(sum),
    span: maybe(span),
    is: maybe(one(["here", "rewritten", "unsure", "gone"])),
    ended: maybe(shape({ last: version, lost: version })),
  },
});
export type SeenRow = Rec<typeof seen>;

export const moved = event({
  id: "anchor.moved",
  feature: "anchor.choose-again",
  name: { zh: "重新选择了原文", en: "Another passage was chosen" },
  of: passages,
  is: "changed",
  fields: ["chosen"],
});

export interface PassageBlock {
  readonly kind: string;
  readonly children: readonly PassageBlock[];
  readonly level?: number;
}

export interface Spot {
  readonly blocks: readonly [PassageBlock, ...PassageBlock[]];
  readonly section: boolean;
  readonly words: Span | null;
  readonly core?: Span;
}

export type Standing =
  | { readonly is: "here"; readonly at: Spot | null; readonly words: "same" | "changed"; readonly around: "same" | "changed"; readonly proven: boolean }
  | { readonly is: "rewritten"; readonly at: Spot }
  | { readonly is: "unsure"; readonly among: readonly Spot[]; readonly why: "alike" | "two-choices" | "disagree" }
  | { readonly is: "gone"; readonly near: PassageBlock | null };

declare const provenTarget: unique symbol;

export interface Target {
  readonly at: Place;
  readonly since: Version;
  readonly [provenTarget]: true;
}

export interface EditStep {
  readonly origin?: "editor" | "disk";
  mapPos(at: number, side?: number): number;
  readonly invertedDesc: EditStep;
}

const anchorKey = key("anchor", { zh: "哪一处原文", en: "Which passage" });
const sameWords = one(["same", "changed"]);

export const notSelected = {
  stale: { zh: "笔记已变，请重新读取", en: "The note has changed; read it again" },
  unproven: { zh: "这个位置已不能确定，请重新选择", en: "This place is no longer certain; choose again" },
} as const satisfies Record<string, Name>;

const privateNote: Name = {
  zh: "无法确认笔记的共享范围，未保存原文位置",
  en: "The passage was not saved because the note’s sharing scope could not be verified.",
};

const exampleEvidence: Evidence = {
  version: "a1b2c3d4e5",
  place: "file:k7m2q9xd4p/p/k3f9x2ab",
  around: null,
  span: { from: 0, to: 18 },
  words: "The fee is 40 crowns",
  end: "",
  length: 20,
  before: "",
  after: "",
  headings: ["Harbour"],
  sum: "0123456789abcdef",
  rest: "",
};

export const createAnchor = operation({
  id: "anchor.create",
  feature: "anchor.find",
  does: "write",
  agent: "may",
  name: { zh: "记下所指的原文", en: "Keep a passage that is pointed at" },
  what: {
    zh: "由评论和任务在自己的操作里调用；原文由 anchors.read 读出，笔记不会被修改。",
    en: "Called by comment and task inside their own operations with what anchors.read gave; the note isn't changed.",
  },
  input: shape({
    file: key("file", { zh: "哪篇笔记", en: "Which note" }),
    read: evidence,
    anchor: maybe(key("anchor", { zh: "指定原文编号；不写则自动生成", en: "Optional key for the passage; generated if omitted" })),
  }),
  output: shape({ anchor: anchorKey }),
  writes: [writes(passages, { create: true })],
  refuses: {
    taken: { zh: "这个编号下已有另一处原文", en: "Another passage stands under this key" },
    "other-note": { zh: "原文证据与目标笔记不一致", en: "The passage evidence belongs to another note" },
    private: privateNote,
  },
  says: ({ file, read }, language, nameOf) =>
    language === "zh"
      ? `记下“${nameOf(file)}”中的原文“${read.words.slice(0, 40)}”`
      : `Keep the passage "${read.words.slice(0, 40)}" of "${nameOf(file)}"`,
  example: {
    input: {
      file: "file:k7m2q9xd4p",
      read: exampleEvidence,
    },
  },
});

const candidate = shape({ text: text(400), headings: list(text(300), 6) });
export const choice = shape({
  take: text(100),
  original: flag(),
  by: text<PersonId>(80),
  at: maybe(moment()),
  text: text(400),
});
export type Choice = Of<typeof choice>;

const passageWas = shape({
  version,
  text: text(4_000),
  end: text(1_100),
  length: size,
  headings: list(text(300), 6),
  pointedBy: text<PersonId>(80),
  at: maybe(moment()),
});
export type PassageWas = Of<typeof passageWas>;

const passageNow = either(
  shape({
    is: one(["here"]),
    version,
    text: text(4_000),
    length: size,
    headings: list(text(300), 6),
    words: sameWords,
    around: sameWords,
    target: maybe(orNull(shape({ at: place, since: version }))),
  }),
  shape({
    is: one(["rewritten"]),
    version,
    text: text(4_000),
    headings: list(text(300), 6),
  }),
  shape({
    is: one(["unsure"]),
    version,
    why: one(["alike", "two-choices", "disagree"]),
    among: list(candidate, 5),
  }),
  shape({
    is: one(["gone"]),
    version,
    near: maybe(orNull(text(400))),
    last: maybe(orNull(shape({ version, at: maybe(orNull(moment())), text: maybe(orNull(text(4_000))) }))),
    history: maybe(orNull(one(["no-source", "not-here-yet", "unreadable"]))),
  }),
  shape({
    is: one(["deleted", "on-its-way", "unknown"]),
  }),
);
export type PassageNow = Of<typeof passageNow>;

export const passageReport = shape({
  anchor: key("anchor"),
  file: maybe(orNull(key("file"))),
  was: maybe(orNull(passageWas)),
  choices: list(choice, 20),
  now: passageNow,
});
export type PassageReport = Of<typeof passageReport>;

export const getPassage = operation({
  id: "anchor.get-passage",
  feature: "anchor.agent-read",
  does: "read",
  agent: "may",
  name: { zh: "读取所指的原文", en: "Read the passage that is pointed at" },
  what: {
    zh: "给出评论者当时读到的文字、现在的文字和是否能确定位置；最多一次一百处。",
    en: "Gives what was read when somebody pointed there, what stands there now and whether the place is certain; up to a hundred at once.",
  },
  input: shape({
    anchors: list(key("anchor"), 100, { zh: "哪些原文", en: "Which passages" }),
  }),
  output: shape({
    passages: list(passageReport, 100),
  }),
  example: {
    input: { anchors: ["anchor:k7m2q9xd4p"] },
  },
});

export const moveAnchor = operation({
  id: "anchor.move",
  feature: "anchor.choose-again",
  does: "write",
  agent: "may",
  name: { zh: "重新选择原文", en: "Choose the passage again" },
  what: {
    zh: "让评论或任务指向同一篇笔记里的另一处；最初的原文和每次选择都留在记录中。",
    en: "Lets a comment or task point at another place in the same note; the original passage and every choice stay in the history.",
  },
  input: shape({
    anchor: anchorKey,
    to: maybe(orNull(selection)),
  }),
  writes: [writes(passages, { fields: ["chosen"] })],
  refuses: {
    ...notSelected,
    "other-note": { zh: "只能选择同一篇笔记里的原文", en: "Only a passage of the same note can be chosen" },
    private: privateNote,
  },
  replaces: ["personal/orbit-personal/operation/comment.reattach", "team/orbit-identity/operation/comment.reattach"],
  says: ({ to }, language) =>
    language === "zh"
      ? (to ? "让它指向另一处原文" : "恢复最初的原文")
      : (to ? "Point it at another passage" : "Go back to the original passage"),
  example: {
    input: { anchor: "anchor:k7m2q9xd4p" },
  },
});

export const removeAnchor = operation({
  id: "anchor.remove",
  feature: "anchor.find",
  does: "write",
  agent: "never",
  name: { zh: "去掉原文", en: "Drop a passage" },
  what: {
    zh: "撤销同一步里新建的原文时由核心调用；原文的记录仍留在日志里。",
    en: "Called by core when undo takes back a passage created in the same act; the record stays in the log.",
  },
  input: shape({ anchor: anchorKey }),
  output: shape({ anchor: anchorKey }),
  writes: [writes(passages, { delete: true })],
  refuses: { ...notSelected, private: privateNote },
  says: ({ anchor }, language) => language === "zh" ? `去掉原文 ${anchor}` : `Drop passage ${anchor}`,
  example: { input: { anchor: "anchor:k7m2q9xd4p" } },
});

const notSeen: Name = { zh: "这台设备没有看到这处修改", en: "This device didn't see that edit" };

const batch = shape({ anchors: list(anchorKey, 20_000) });
const exampleBatch = { input: { anchors: ["anchor:k7m2q9xd4p" as AnchorKey] } };

export const setSeen = operation({
  id: "anchor.set-seen",
  feature: "anchor.restart",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "记住这台设备找到的位置", en: "Remember places found on this device" },
  what: { zh: "由 Orbit 自动调用，只留在这台设备上。", en: "Called automatically by Orbit; stays on this device." },
  input: batch,
  writes: [writes(seen, { create: true, fields: ["step", "checked", "basis", "span", "is", "ended"] })],
  refuses: { "not-seen": notSeen },
  example: exampleBatch,
});

export const scrubSeen = operation({
  id: "anchor.scrub-seen",
  feature: "anchor.restart",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除原文的本地位置", en: "Remove positions of erased passages from this device" },
  what: { zh: "由 Orbit 在彻底抹除原文记录时清理这台设备上记住的位置。", en: "Removes the places this device remembered when Orbit erases a passage for good." },
  input: shape({ anchors: list(anchorKey, 20_000) }),
  output: shape({ removed: whole(0, 20_000) }),
  writes: [writes(seen, { delete: true })],
  refuses: { "not-allowed": { zh: "只有 Orbit 程序本身可以清理本地原文位置。", en: "Only Orbit itself removes remembered passage places." } },
});

export const setStep = operation({
  id: "anchor.set-step",
  feature: "anchor.share-step",
  does: "write",
  agent: "may",
  name: { zh: "共享看到的移动", en: "Share where a passage went" },
  what: {
    zh: "由 Orbit 自动调用：仅当这台设备观察到文字修改且其他设备无法自行定位时写入。",
    en: "Called by Orbit itself, only when this device saw the edits and others couldn't find the place by themselves.",
  },
  input: batch,
  writes: [writes(passages, { fields: ["step"] })],
  refuses: { "not-seen": notSeen, private: privateNote },
  says: (_, language) => (language === "zh" ? "更新原文的位置" : "Update where the passage stands"),
  example: exampleBatch,
});

export interface Shown {
  readonly standing: Standing | { readonly is: "looking" };
  readonly target: Target | null;
  readonly choices: readonly Choice[];
  readonly at: Spot | null;
  readonly span: Span | null;
  readonly version: Version | null;
  readonly was: PassageWas | null;
  readonly now: PassageNow;
}

export const followAnchor = operation({
  ...followWords, id: "anchor.follow-move", feature: "anchor.share-step",
  name: { zh: "随原文移动锚点", en: "Move anchors with their passage" },
  writes: [writes(passages, { fields: ["file", "step"] })],
});

export interface AnchorTransit {
  readonly prior: string;
  apply(tx: Tx): void;
}

export interface Anchors {
  follow?(route: Transit, rows: readonly PassageRow[], prior?: string): AnchorTransit | null;
  read(at: Place, since: Version, span?: Selection["span"]): Promise<{ readonly file: FileKey; readonly read: Evidence }>;
  watch(file: FileKey, show: (all: ReadonlyMap<AnchorKey, Shown>) => void): () => void;
  see(file: FileKey, rawText: string, edits?: readonly EditStep[]): { readonly version: Version; readonly text: string };
  versionOf(rawText: string): Version;
  locate(file: FileKey, version: Version, read: Evidence): Promise<{ readonly span: Span | null; readonly changed: boolean } | null>;
  /** The answer of `anchor.get-passage`, for whoever reads what points there. It holds what this reader may see. */
  report(anchors: readonly AnchorKey[], eye: Eye): Promise<readonly PassageReport[]>;
}

export const anchors = point<Record<string, never>, Anchors>({
  id: "anchor.anchors",
  feature: "anchor.find",
  name: { zh: "所指原文服务", en: "Passage anchors" },
  eager: true,
});

export interface VersionsWanted {
  readonly file: FileKey;
  readonly from: Version;
  readonly to: Version;
  readonly most: number;
}

export type VersionsGiven =
  | {
      readonly is: "versions";
      readonly texts: readonly {
        readonly version: Version;
        readonly at: Moment | null;
        readonly text: string;
        readonly more: boolean;
      }[];
    }
  | { readonly is: "no-source" | "not-here-yet" | "unreadable" };

export interface VersionsNeed {
  getVersions(wanted: readonly VersionsWanted[], signal: AbortSignal): Promise<readonly VersionsGiven[]>;
  /** Tells when versions have come that it didn't have before, so that what was `not-here-yet` is asked again. */
  onArrival?(tell: () => void): () => void;
}

export const versionHistory = point<Record<string, never>, VersionsNeed>({
  id: "anchor.version-history",
  feature: "anchor.follow-versions",
  name: { zh: "原文修改记录来源", en: "Edit history source for passages" },
  eager: true,
});

export const oldPassagesWriter = oldWriter(passages, "anchor.legacy-records");

export const anchorModule = contract({
  id: "anchor",
  name: { zh: "锚点", en: "Anchors" },
  what: {
    zh: "正文修改后重新找到评论所指的原文。",
    en: "Finds the passage of a comment again after the text has changed.",
  },
  collections: [passages, seen],
  reads: [registeredFiles],
  operations: {
    createAnchor, followAnchor, getPassage,
    importTeamPassages: oldPassagesWriter.team, importSoloPassages: oldPassagesWriter.solo,
    moveAnchor, removeAnchor, scrubSeen, setSeen, setStep,
  },
  events: [moved],
  points: [anchors, versionHistory],
  gives: [
    give(anchors, {
      id: "anchor.anchors",
      feature: "anchor.find",
      data: {},
    }),
    give(eraseCopies, { id: "anchor.erase-copies", feature: "store.erase-copies", data: { collections: [seen.id], label: { en: "Remembered passage places", zh: "记住的原文位置" } } }),
    give(oldKinds, { id: "anchor.old-passages", feature: oldPassagesWriter.team.feature, data: { feature: oldPassagesWriter.team.feature } }),
  ],
  labels: {
    changed: { zh: "原文已改", en: "Passage changed" },
    "around-changed": { zh: "原文未变，所在段落改过", en: "Same words, but the paragraph around them changed" },
    rewritten: { zh: "这些文字已不在，所在段落还在", en: "These words are gone, their paragraph is still here" },
    alike: { zh: "有 {n} 处可能是原文", en: "The passage may be in {n} places" },
    "alike-one": { zh: "有 1 处可能是原文", en: "The passage may be in 1 place" },
    "two-choices": { zh: "选了两处不同的原文", en: "Two different passages were chosen" },
    gone: { zh: "未找到原文", en: "Passage not found" },
    "not-found-so-far": { zh: "目前还未重新找到这段原文", en: "Not found again so far" },
    looking: { zh: "正在核对修改记录", en: "Checking the edit history" },
    deleted: { zh: "笔记已删除", en: "The note was deleted" },
    "on-its-way": { zh: "笔记还没到这台设备", en: "The note isn't on this device yet" },
    unknown: { zh: "找不到这篇笔记", en: "The note can't be found" },
    last: { zh: "{time} 还在", en: "Still there {time}" },
    "no-history": { zh: "没有可核对的修改记录", en: "There is no edit history to check" },
    chosen: { zh: "{person} 重新选择了原文", en: "{person} chose the passage again" },
    original: { zh: "最初的原文", en: "Original passage" },
    compare: { zh: "查看变化", en: "Show changes" },
    choose: { zh: "重新选择原文", en: "Choose the passage again" },
    "this-one": { zh: "就是这处", en: "It's this one" },
    back: { zh: "恢复最初的原文", en: "Go back to the original" },
    near: { zh: "查看原来的位置", en: "Show where it was" },
    "while-writing": { zh: "你写评论时，原文改过。", en: "The passage changed while you were writing." },
  },
  skill: {
    zh: "评论或任务所指的原文用 anchor.get-passage 读取。was 是评论者当时读到的，now 是现在的文字；around 为 changed 时先看整段再下结论。只有给出 target 时才能直接用 docmodel.patch 修改原文；没有 target 时先用 docmodel.get 读这篇笔记，按你读到的文字修改。unsure、rewritten 和 gone 时在回复里说明你认为是哪一处，不要直接改。",
    en: "Read the passage of a comment or task with anchor.get-passage. was is what the commenter read, now is what stands there; when around says changed, read the whole paragraph before you conclude anything. Change the passage with docmodel.patch only when target is given; without it read the note with docmodel.get first and write to what you have read. When it is unsure, rewritten or gone, say in your reply which place you think it is and don't change it.",
  },
});

/** The words of a passage as they were chosen; of a long one its beginning and its end. */
export const quoteOf = ({ end, ...one }: Pick<Evidence, "words" | "end"> | Pick<PassageWas, "text" | "end">): string => {
  const start = "words" in one ? one.words : one.text;
  return end ? `${start} … ${end}` : start;
};

/** What is said of a passage today: nothing while it stands as it was read, and never more than is certain. */
export function saysOf(now: PassageNow): Name | null {
  const { labels } = anchorModule;
  switch (now.is) {
    case "here": return now.words === "changed" ? labels.changed : now.around === "changed" ? labels["around-changed"] : null;
    case "rewritten": return labels.rewritten;
    case "unsure": {
      if (now.why !== "alike") return labels["two-choices"];
      if (now.among.length === 1) return labels["alike-one"];
      const count = (text: string): string => text.replace("{n}", String(now.among.length));
      return { zh: count(labels.alike.zh), en: count(labels.alike.en) };
    }
    case "gone": return labels["not-found-so-far"];
    case "deleted": case "on-its-way": case "unknown": return labels[now.is];
  }
}
