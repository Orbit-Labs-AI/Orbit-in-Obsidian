import {
  collection, flag, key, list, maybe, one, operation, orNull, service, shape, text, whole, writes,
} from "../kernel/index.ts";
import type { Of } from "../kernel/index.ts";

export const vaultPath = text(1_000, { zh: "仓库内的相对路径，空白表示仓库根目录", en: "Path inside the vault; empty means its top" });
export const fileSection = one({ human: { zh: "人工分区", en: "Human section" }, agent: { zh: "Agent 分区", en: "Agent section" } }, { zh: "目标分区", en: "Target file section" });
const MOST = 10_000;

export const moveStep = shape({
  does: one({
    move: { zh: "移动", en: "Move a file or folder" },
    make: { zh: "新建缺少的文件夹", en: "Make a folder that is missing" },
    clear: { zh: "移除变空的文件夹", en: "Remove a folder that has become empty" },
  }),
  from: maybe(vaultPath),
  to: maybe(vaultPath),
  folder: flag(),
  proof: text(80, { zh: "移动前这里是什么，用来在中断后认出它", en: "What lay there before, so that it is recognized after an interruption" }),
});
export type MoveStep = Of<typeof moveStep>;

export const keptLink = shape({
  n: whole(-100_000, 100_000, { zh: "笔记中的第几个链接：Markdown 链接从 0 数起，双链从 -1 往下数", en: "Which link of the note: Markdown links count from 0 up, wiki links from -1 down" }),
  raw: text(2_000, { zh: "链接目标的原文", en: "The target as it is written" }),
  leads: vaultPath,
});
export type KeptLink = Of<typeof keptLink>;
export const noteLinks = shape({ note: vaultPath, links: list(keptLink, MOST) });
export type NoteLinks = Of<typeof noteLinks>;
export const changedLinks = shape({
  note: vaultPath,
  links: list(shape({ n: whole(-100_000, 100_000), before: text(2_000), after: text(2_000) }), MOST),
});
export type ChangedLinks = Of<typeof changedLinks>;
const lostLink = shape({ note: vaultPath, raw: text(2_000), leads: vaultPath });
export type LostLink = Of<typeof lostLink>;

export const moves = collection({
  id: "split.moves", feature: "split.section-history", place: "device", most: 2_000,
  name: { zh: "这台设备上的文件移动", en: "Files moved on this device" },
  key: { move: key("split-move") },
  fields: {
    what: one({
      moved: { zh: "移动", en: "Moved here" },
      undone: { zh: "撤销移动", en: "Undid a move" },
      renamed: { zh: "在 Obsidian 中改名或移动", en: "Renamed or moved in Obsidian" },
      arrived: { zh: "从其他设备传来的移动", en: "Moved on another device" },
    }),
    state: one({
      running: { zh: "正在移动", en: "Under way" },
      stopped: { zh: "中断，等待选择", en: "Interrupted, waiting for a choice" },
      done: { zh: "完成", en: "Done" },
    }),
    into: vaultPath,
    steps: list(moveStep, MOST),
    rest: list(moveStep, MOST),
    links: list(changedLinks, MOST),
    lost: list(lostLink, MOST),
    section: maybe(shape({ to: fileSection, choice: text(200) })),
    undoes: maybe(key("split-move")),
  },
});

export const movedLinks = collection({
  id: "split.moved-links", feature: "split.drag-drop", place: "device", most: MOST,
  name: { zh: "移动前记住的链接", en: "Links remembered before a move" },
  key: { links: key("split-links") },
  fields: { move: maybe(key("split-move")), notes: list(noteLinks, 500) },
});

export interface MoveHost {
  save(paths: readonly string[]): Promise<void>;
  rename(from: string, to: string): Promise<boolean>;
  make(folder: string): Promise<boolean>;
  clear(emptyFolder: string): Promise<boolean>;
  copy(from: string, to: string): Promise<boolean>;
}
export interface LinkChange { readonly n: number; readonly before: string; readonly after: string }
export interface LinkHost {
  readonly updatesByItself: boolean;
  linkers(paths: readonly string[]): readonly string[];
  linksIn(note: string): Promise<readonly KeptLink[]>;
  leads(note: string, target: string): string | null;
  rewrite(note: string, changes: readonly LinkChange[]): Promise<readonly LinkChange[]>;
}
export const moveHost = service<MoveHost>("split.move-host", {
  zh: "这台设备上现在无法移动文件。",
  en: "Files can't be moved on this device now.",
});

export const linkHost = service<LinkHost>("split.link-host", {
  zh: "这台设备上现在无法检查链接。",
  en: "Links can't be checked on this device now.",
});

export interface LinkKeeper {
  remember(notes: readonly string[]): Promise<readonly NoteLinks[]>;
  settle(kept: readonly NoteLinks[], isNow: (path: string) => string, whose: "moved" | "all"): Promise<SettledLinks>;
  restore(changed: readonly ChangedLinks[], isNow: (path: string) => string): Promise<SettledLinks>;
}
export interface SettledLinks { readonly changed: readonly ChangedLinks[]; readonly lost: readonly LostLink[] }

const paths = list(vaultPath, MOST, { zh: "要处理的文件和文件夹", en: "The files and folders" });
const into = text(1_000, { zh: "放进哪个文件夹，空白表示仓库根目录", en: "Into which folder; empty means the top of the vault" });
const why = {
  exists: { zh: "那里已有同名文件夹。", en: "A folder of that name is already there." },
  inside: { zh: "文件夹不能移进自己。", en: "A folder can't go into itself." },
  missing: { zh: "它已不在原处。", en: "It is no longer where it was." },
  replaced: { zh: "原处现在是另一个文件，没有动它。", en: "Another file stands there now; it was left alone." },
  changed: { zh: "它之后又被移动过，所以留在现在的位置。", en: "It has been moved again since, so it stays where it is." },
  busy: { zh: "其他程序正在使用它。", en: "Another program is using it." },
  refused: { zh: "你没有移动它的权限。", en: "You may not move it." },
  stopped: { zh: "移到它之前就停止了。", en: "The move stopped before it." },
} as const;
export type LeftBecause = keyof typeof why;
const left = list(shape({ path: vaultPath, why: one(why) }), MOST);
const placed = list(shape({ from: vaultPath, to: vaultPath }), MOST);
const pathWords = (count: number, folder: string, language: "zh" | "en") => language === "zh"
  ? { items: `${count} 项`, folder: folder || "仓库根目录" }
  : { items: `${count} ${count === 1 ? "item" : "items"}`, folder: folder || "the top of the vault" };

export const refusals = {
  "rights-unknown": { zh: "还不知道你能修改哪些文件夹，请稍候再试。", en: "Orbit doesn't know yet which folders you may change. Try again in a moment." },
  "not-allowed-here": { zh: "其中有你无权移动的文件，所以全部留在原处。", en: "Something in it may not be moved by you, so everything stays where it is." },
  "nothing-to-move": { zh: "没有可以移动的文件。", en: "There is nothing to move." },
  "links-undecided": { zh: "其他笔记中有指向这些文件的链接，而 Obsidian 设为不自动更新链接。请先选择是否一起更新。", en: "Other notes link to these files, and Obsidian is set not to update links by itself. Choose first whether to update them too." },
  "another-waits": { zh: "正在检查上次中断的移动，请稍候再试。", en: "An interrupted move is still being checked. Try again in a moment." },
} as const;

export const moveProgress = shape({
  doing: one({ checking: { zh: "正在检查", en: "Checking" }, moving: { zh: "正在移动", en: "Moving" }, links: { zh: "正在检查链接", en: "Checking links" } }),
  done: whole(0, MOST), of: whole(0, MOST), path: maybe(vaultPath),
});

const dryRun = flag({ zh: "只说明会发生什么，不做更改", en: "Only say what would happen, change nothing" });
const outcome = shape({
  move: orNull(key("split-move")),
  moved: placed, left,
  lost: list(lostLink, MOST, { zh: "没能修复的链接", en: "Links that couldn't be repaired" }),
});
export type MoveOutcome = Of<typeof outcome>;

export const moveFiles = operation({
  id: "split.move", feature: "split.drag-drop", does: "reach", agent: "asks",
  name: { zh: "移动文件或文件夹", en: "Move files or folders" },
  what: {
    zh: "把文件和文件夹移进一个文件夹，指向它们和它们里面的链接保持有效。有一项不能移动时，全部留在原处。同名文件会加上编号，从不覆盖。",
    en: "Moves files and folders into a folder and keeps the links to them and in them working. If one of them may not be moved, all stay. A file of a name that is taken gets a number; nothing is ever replaced.",
  },
  input: shape({
    paths, into, section: maybe(fileSection),
    links: maybe(one({
      update: { zh: "一起更新其他笔记中的链接", en: "Update the links in other notes too" },
      leave: { zh: "不改其他笔记", en: "Leave other notes as they are" },
    }, { zh: "如何处理其他笔记中的链接；不填则按 Obsidian 的设置", en: "What to do about links in other notes; left out, Obsidian's own setting decides" })),
  }),
  output: outcome, progress: moveProgress, refuses: refusals,
  says: ({ paths, into }, language) => {
    const { items, folder } = pathWords(paths.length, into, language);
    return language === "zh" ? `把 ${items}移到“${folder}”` : `Move ${items} to "${folder}"`;
  },
  example: { input: { paths: ["Notes/Plan.md", "Notes/Pictures"], into: "Projects/Harbour" } },
});

export const copyFiles = operation({
  id: "split.copy", feature: "split.paste-and-import", does: "reach", agent: "asks",
  name: { zh: "复制文件或文件夹", en: "Copy files or folders" },
  what: {
    zh: "把文件和文件夹复制进一个文件夹。同名时加上编号，从不覆盖；有一项不能复制时，一项也不复制。",
    en: "Copies files and folders into a folder. A name that is taken gets a number, nothing is replaced, and if one of them may not be copied none is.",
  },
  input: shape({ paths, into }),
  output: shape({ copied: placed, left }), progress: moveProgress, refuses: refusals,
  says: ({ paths, into }, language) => {
    const { items, folder } = pathWords(paths.length, into, language);
    return language === "zh" ? `把 ${items}复制到“${folder}”` : `Copy ${items} to "${folder}"`;
  },
  example: { input: { paths: ["Notes/Plan.md"], into: "Archive drafts" } },
});

export const continueMove = operation({
  id: "split.continue-move", feature: "split.drag-drop", does: "reach", agent: "asks",
  name: { zh: "处理中断的移动", en: "Finish an interrupted move" },
  what: {
    zh: "移动中断后，继续移动其余文件、把已移动的移回，或保持现状。Orbit 自己不会做这个选择。",
    en: "After an interrupted move, moves the rest, moves back what was moved, or leaves everything as it is. Orbit never chooses by itself.",
  },
  input: shape({
    move: key("split-move"),
    how: one({ rest: { zh: "移动其余文件", en: "Move the rest" }, back: { zh: "移回", en: "Move back" }, leave: { zh: "保持现状", en: "Leave it" } }),
  }),
  output: outcome, progress: moveProgress, refuses: refusals,
  says: ({ how }, language) => ({
    rest: { zh: "移动其余文件", en: "Move the rest of an interrupted move" },
    back: { zh: "把中断的移动移回", en: "Move back an interrupted move" },
    leave: { zh: "保留中断的移动", en: "Leave an interrupted move as it is" },
  })[how][language],
});

export const undoMove = operation({
  id: "split.undo-move", feature: "split.section-history", does: "reach", agent: "asks",
  name: { zh: "撤销一次移动", en: "Undo a move" },
  what: {
    zh: "把一次移动的文件移回原来的文件夹，链接恢复原文，分区也一起恢复。之后又被移动的文件留在现在的位置，并逐一说明。",
    en: "Puts the files of one move back into the folders they came from, with their links as they were written and their section. What has been moved again since stays where it is and is named.",
  },
  input: shape({ move: key("split-move"), dryRun: maybe(dryRun) }),
  output: outcome, progress: moveProgress, refuses: refusals,
  says: (_, language) => language === "zh" ? "撤销一次移动" : "Undo a move",
});

export const undoLast = operation({
  id: "split.undo-last", feature: "split.section-history", does: "reach", agent: "asks",
  name: { zh: "撤销文件列表中的上一步", en: "Undo the last step in the file list" },
  what: {
    zh: "撤销你在这台设备的文件列表中最近做的一步，无论是移动文件、更换分区、标记还是修改本机规则。给出历史中的一条时，从最近的一步开始，一直撤销到这一条为止。",
    en: "Takes back what you did last in the file list on this device: a move, a change of section, a mark or a rule of this device. With an entry of the history, everything from the last step back to that entry, newest first.",
  },
  input: shape({ to: maybe(text(200, { zh: "历史中的一条，来自 split.list-history", en: "An entry of the history, from split.list-history" })), dryRun: maybe(dryRun) }),
  output: shape({
    undid: list(shape({
      entry: text(200),
      what: one({ move: { zh: "移动", en: "A move" }, section: { zh: "分区或标记", en: "A section or a mark" }, rule: { zh: "本机规则", en: "A rule of this device" } }),
    }), 200),
    moved: placed, left, lost: list(lostLink, MOST),
  }),
  progress: moveProgress,
  refuses: { ...refusals, "nothing-to-undo": { zh: "这台设备上没有可以撤销的步骤。", en: "There is nothing to undo on this device." } },
  says: ({ to }, language) => to
    ? language === "zh" ? "撤销文件列表中从某一步起的所有操作" : "Undo everything in the file list since one step"
    : language === "zh" ? "撤销文件列表中的上一步" : "Undo the last step in the file list",
});

export const keepMove = operation({
  id: "split.keep-move", feature: "split.drag-drop", does: "write", silent: true, agent: "asks",
  name: { zh: "记下一次移动", en: "Record a move" },
  what: {
    zh: "在这台设备上记下一次移动的计划、移动前的链接和结果，中断后才能认出并撤销。",
    en: "Keeps the plan of a move, the links as they were before it and the outcome on this device, so that it can be recognized after an interruption and undone.",
  },
  input: shape({
    move: maybe(key("split-move")),
    plan: maybe(shape({ what: one(["moved", "undone", "renamed", "arrived"]), into: vaultPath, rest: list(moveStep, MOST), undoes: maybe(key("split-move")) })),
    links: maybe(list(noteLinks, MOST)),
    result: maybe(shape({
      state: one(["running", "stopped", "done"]), steps: list(moveStep, MOST), rest: list(moveStep, MOST),
      links: list(changedLinks, MOST), lost: list(lostLink, MOST), section: maybe(shape({ to: fileSection, choice: text(200) })),
    })),
  }),
  output: shape({ move: key("split-move") }),
  writes: [
    writes(moves, { create: true, fields: ["state", "steps", "rest", "links", "lost", "section"] }),
    writes(movedLinks, { create: true, delete: true }),
  ],
});

export const takeOver = operation({
  id: "split.take-over", feature: "split.section-history", does: "reach", agent: "never", resumes: true,
  name: { zh: "接管旧版的分栏状态", en: "Take over what the old Split View kept" },
  what: {
    zh: "读取旧版在这台设备上留下的分栏文件夹、范围、栏高、命名快照、历史和中断的移动。只读取，不删除，可以重复运行。",
    en: "Reads the folders of the panes, scopes, heights, named snapshots, history and an interrupted move that the old Split View left on this device. It deletes nothing and may run again.",
  },
  input: shape({}),
  output: shape({
    taken: list(one(["panes", "state", "snapshots", "history", "interrupted"]), 5),
    left: list(shape({ what: text(200), why: text(400) }), 100),
  }),
  says: (_, language) => language === "zh" ? "接管旧版的分栏状态" : "Take over what the old Split View kept",
});
