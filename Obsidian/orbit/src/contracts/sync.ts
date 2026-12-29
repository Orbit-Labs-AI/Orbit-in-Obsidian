import { command, contract, flag, maybe, moment, one, operation, orNull, service, setting, shape, text, whole, type AnyOperation, type Name, type Service } from "../kernel/index.ts";
import { guardReasons, type Guard } from "./guard.ts";

export interface Piece { readonly path: string; readonly bytes: number; readonly sum: string }
export type Arrived = "yes" | "not-yet" | "never";
export type LeftOut = "type-off" | "too-large" | "hidden" | "excluded" | "private" | "full" | "name";

export const phases = ["not-set-up", "settled", "working", "offline", "paused", "stopped", "failed"] as const;
export interface CarrierState {
  readonly phase: (typeof phases)[number];
  readonly waiting: number;
  readonly since: string | null;
  readonly says: Name | null;
  readonly way?: AnyOperation;
}

export interface Carrier {
  readonly kind: "git" | "obsidian-sync" | "folder" | "none";
  readonly most: number;
  start(port: CarrierPort, signal: AbortSignal): Promise<void>;
  carries(path: string, bytes: number): { readonly yes: true } | { readonly yes: false; readonly why: LeftOut; readonly says: Name };
  arrived(piece: Piece): Arrived;
  nudge(): void;
  hold(why: Name, signal: AbortSignal): Promise<void>;
  readonly state: CarrierState;
}

export interface CarrierPort {
  brought(files: readonly { readonly path: string; readonly gone?: true; readonly author?: string }[], whole: boolean): void;
  clashed(path: string, base: Uint8Array | null, ours: Uint8Array, theirs: Uint8Array): void;
  proven(): void;
  state(now: CarrierState): void;
}

export const heldReasons = {
  ...guardReasons,
  "too-large": { zh: "超过 50 MB，无法随仓库同步", en: "It is larger than 50 MB, more than this carrier takes" },
  hidden: { zh: "隐藏文件不同步", en: "Hidden files stay on this device" },
  name: { zh: "磁盘上已有仅大小写或写法不同的同名文件，或系统不支持这个名称", en: "The disk already has this name spelled differently, or can't use the name" },
  emptied: { zh: "文件内容被清空或替换为零，远端仍保留原文", en: "This file is empty or filled with zeros. The server still has the previous contents" },
  restored: { zh: "文件与旧检出版本相同，请确认未从备份还原后再同步", en: "This matches the old checkout. Check whether a backup was restored before sending it" },
  "type-off": { zh: "它由 Git LFS 等工具转换，Orbit 暂不同步", en: "A tool such as Git LFS converts it, which Orbit can't do yet" },
  full: { zh: "空间不足", en: "There is no room for it" },
  later: { zh: "这个版本的 Orbit 还不能把别处的修改写进笔记，对方的版本先保留着", en: "This version of Orbit can't put changes from elsewhere into notes yet; the other version waits" },
  open: { zh: "这个页面正打开着，关闭后会收下对方的修改", en: "The page is open; the other version comes in when it is closed" },
  clash: { zh: "两边都改了这个文件，两个版本都已保留，这里的没有动", en: "Both sides changed it; both versions are kept, and the one here is untouched" },
  old: { zh: "这是旧版 Orbit 的记录，只收取，不发出", en: "It is a record of the old Orbit, which comes in and never goes out" },
  busy: { zh: "文件正被占用，稍后重试", en: "Another program uses the file; Orbit tries again" },
} as const satisfies Record<string, Name>;
export type HeldWhy = keyof typeof heldReasons;

export const places = ["here", "on-its-way", "elsewhere", "held-back"] as const;
export interface FilePlace { readonly at: (typeof places)[number]; readonly why: HeldWhy | null }

export interface Transport {
  readonly state: CarrierState;
  held(): Iterable<readonly [path: string, why: HeldWhy]>;
  place(path: string): FilePlace | null;
  use(...choice: [on: true, guard: Guard] | [on: false, guard: null]): void;
  nudge(): void;
  now(signal: AbortSignal): Promise<void>;
}
export const transport: Service<Transport> = service<Transport>("transport", {
  zh: "手机和平板没有 Git，请用 Obsidian Sync 同步", en: "Phones and tablets have no Git; use Obsidian Sync there",
}, ["sync"]);

export const gitCarries = setting({
  id: "sync.git", feature: "sync.method-choice", type: flag(), normal: false, for: "device", level: "main", agent: "asks", when: { device: "computer" },
  at: "sync/method", order: 10,
  name: { zh: "用 Git 同步仓库", en: "Keep the vault in step through Git" },
  what: { zh: "在这台电脑上，把修改发到仓库的 Git 远端，并收取别处的修改。", en: "On this computer, sends changes to the remote of the vault's Git repository and brings in those of others." },
  words: [
    { zh: "Git 同步 自动提交 推送 拉取 GitHub", en: "git sync commit push pull github" },
    { zh: "另一台电脑看不到我的修改", en: "my other computer doesn't show my changes" },
  ],
  says: {
    on: { zh: "这台电脑{通过 Git} 收发修改。", en: "This computer sends and receives changes {through Git}." },
    off: { zh: "这台电脑{不用 Git} 收发修改。", en: "This computer {doesn't use Git} to send or receive changes." },
  },
});

const says = orNull(shape({ zh: text(500), en: text(500) }));
const path = text(4_000, { zh: "仓库内的文件路径", en: "Path of the file in the vault" });

const nowName = { zh: "立即收发修改", en: "Send and fetch changes now" } as const satisfies Name;
export const syncNow = operation({
  id: "sync.now", feature: "sync.control-commands", does: "reach", agent: "may", uses: [transport], when: { device: "computer" },
  name: nowName,
  what: { zh: "收取别处的修改，发出这里等待的修改，完成后说明结果。", en: "Brings in what others changed, sends what waits here, and says how it ended." },
  input: shape({}),
  output: shape({ phase: one(phases), waiting: whole(0, Number.MAX_SAFE_INTEGER), held: whole(0, Number.MAX_SAFE_INTEGER), says }),
  says: (_, language) => nowName[language],
  example: { input: {} },
});

export const syncStatus = operation({
  id: "sync.status", feature: "sync.delivery-status", does: "read", agent: "may", uses: [transport],
  name: { zh: "查看同步状态", en: "See what is in step" },
  what: { zh: "说明整个仓库或一个文件是仅在这里、正在路上、已在别处，还是因故留下。", en: "Says of the vault or of one file whether it is only here, on its way, elsewhere, or held back and why." },
  input: shape({ file: maybe(path) }),
  output: shape({
    phase: one(phases), waiting: whole(0, Number.MAX_SAFE_INTEGER), since: orNull(moment()), says,
    file: orNull(shape({ at: one(places), says })),
    held: whole(0, Number.MAX_SAFE_INTEGER),
  }),
  refuses: { missing: { zh: "找不到这个文件", en: "There is no such file." } },
  example: { input: { file: "Plan.md" } },
});

export const syncModule = contract({
  id: "sync",
  name: { zh: "同步与备份", en: "Sync and backup" },
  what: { zh: "让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。", en: "Keeps the devices of one vault in step and says truthfully where each file has arrived." },
  settings: [gitCarries],
  operations: { syncNow, syncStatus },
  gives: [command(syncNow, { id: "sync.run", name: { zh: "立即同步", en: "Sync now" }, input: {}, replaces: ["team/orbit-sync/command/sync-now"] })],
});
