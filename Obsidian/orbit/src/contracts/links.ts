import { list, service, shape, text, whole } from "../kernel/index.ts";
import type { Of } from "../kernel/index.ts";

const path = text(1_000, { zh: "仓库内的相对路径", en: "Path inside the vault" });
const written = text(2_000, { zh: "链接目标的原文", en: "The target as it is written" });
const number = whole(-100_000, 100_000, {
  zh: "笔记中的第几个链接：Markdown 链接从 0 数起，双链从 -1 往下数",
  en: "Which link of the note: Markdown links count from 0 up, wiki links from -1 down",
});

export const noteLinks = shape({ note: path, links: list(shape({ n: number, raw: written, leads: path }), 10_000) });
export type NoteLinks = Of<typeof noteLinks>;
export const changedLinks = shape({ note: path, links: list(shape({ n: number, before: written, after: written }), 10_000) });
export type ChangedLinks = Of<typeof changedLinks>;
export const lostLink = shape({ note: path, raw: written, leads: path });
export type LostLink = Of<typeof lostLink>;
export interface SettledLinks { readonly changed: readonly ChangedLinks[]; readonly lost: readonly LostLink[] }

export interface LinkKeeper {
  readonly updatesByItself: boolean;
  linkers(paths: readonly string[]): readonly string[];
  remember(notes: readonly string[]): Promise<readonly NoteLinks[]>;
  settle(kept: readonly NoteLinks[], isNow: (path: string) => string): Promise<SettledLinks>;
  restore(changed: readonly ChangedLinks[], isNow: (path: string) => string): Promise<SettledLinks>;
}
export const linkKeeper = service<LinkKeeper>("host.links", {
  zh: "这台设备上现在无法检查链接。",
  en: "Links can't be checked on this device now.",
});
