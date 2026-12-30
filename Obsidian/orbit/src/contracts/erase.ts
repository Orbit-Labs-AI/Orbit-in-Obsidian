import {
  Refusal, collection, flag, key, list, maybe, moment, one, operation, orNull, point, service, shape, signal, text, way, whole, writes,
  type AnyCollection, type Context, type Speaker, type Act, type ActId, type By, type Json, type Key, type Language, type Look, type Moment, type Name, type Of, type Rec, type Revision, type Service, type Watch, type Words,
} from "../kernel/index.ts";
import type { KeptVersions } from "./guard.ts";
import { maintainers } from "./maintainers.ts";

export const eraseLimits = {
  maxTargets: 500,
  maxDelayMs: 30 * 86_400_000,
  defaultGraceMs: 3_600_000,
  maxLabel: 200,
  maxPending: 200,
} as const;

export const eraseScopes = ["private", "shared"] as const;
export type EraseScope = typeof eraseScopes[number];

export const eraseSharedCollections = ["task.tasks", "comment.comments", "comment.threads", "anchor.passages", "mention.links"] as const;
export const canEraseShared = (of: string): boolean => (eraseSharedCollections as readonly string[]).includes(of);

export const erasePlatforms = {
  "store.erase-private": "all",
  "store.erase-shared": "all",
  "store.erase-copies": "all",
  "store.erase-dialog": "all",
  "store.erase-status": "all",
} as const;

/** On-disk wire extension for an Act (v: 1) that erases one or more records for good. */
export interface EraseRecordTarget {
  readonly in: string;
  readonly id: string;
}

/** Optional top-level fields carried on an erase act or a redacted act in v: 1 JSONL logs. */
export interface EraseActFields {
  readonly erase?: readonly EraseRecordTarget[];
  readonly redacted?: {
    readonly by: readonly ActId[];
    readonly sum: string;
    readonly job?: string;
  };
}

/** Optional per-change redaction marker on a rewritten Change in v: 1 JSONL logs. */
export interface RedactionMark {
  readonly sum: string;
  readonly by: ActId;
}

export interface RedactedChangeFields {
  readonly redacted?: RedactionMark;
}

/**
 * Pure structural description of a valid redaction from an original act to its rewritten form.
 * Shared by Store, Log, and Guard preserved() so authorized redactions pass transfer checks while tampering fails.
 */
export interface RedactionRule {
  readonly eraseActs: ReadonlySet<ActId>;
  readonly targets: ReadonlySet<string>;
}

/** Extension to src/kernel Store & Log needed by pieces E1, E2, E5 (requested from @coord-core-13). */
export interface KernelErasePort {
  isErased(collection: string, id: string): boolean;
  erasedTargets(): ReadonlySet<string>;
  erase(input: {
    readonly scope: EraseScope;
    readonly targets: readonly EraseRecordTarget[];
    readonly by: By;
    readonly revisions: ReadonlyMap<string, Revision>;
  }, signal?: AbortSignal): Promise<{ readonly act: ActId; readonly rewrittenFiles: number; readonly pendingRemovals: number }>;
  redactOwn(signal?: AbortSignal): Promise<{ readonly rewrittenFiles: number; readonly removedFiles: number; readonly pendingRemovals: number }>;
  validRedaction(original: Act, candidate: Act, rule: RedactionRule): boolean;
}

/** Extension to src/contracts/guard.ts KeptVersions and src/platform/host/versions.ts (piece E3). */
export interface KeptVersionPurge {
  purge(filter: { readonly paths: readonly string[] }): Promise<number>;
}

export type ErasableKeptVersions = KeptVersions & KeptVersionPurge;

export const keptVersionPurge: Service<KeptVersionPurge> = service<KeptVersionPurge>("host.versions-purge", {
  en: "Clearing kept versions is unavailable on this device.",
  zh: "这台设备暂时无法清除已保留的副本。",
}, ["store"]);

/** Extension to PrivateFolder in src/kernel/store/private.ts for removing unreferenced binary attachments (piece E2). */
export interface PrivateAttachmentErase {
  eraseFiles(hashes: readonly string[]): Promise<number>;
}

const targetRef = shape({
  of: text(160, { en: "Collection ID", zh: "记录集编号" }),
  key: text(200, { en: "Record key", zh: "记录编号" }),
});
export type TargetRef = Of<typeof targetRef>;

const reviewedTarget = shape({
  of: text(160, { en: "Collection ID", zh: "记录集编号" }),
  key: text(200, { en: "Record key", zh: "记录编号" }),
  revision: text(4_000, { en: "Exact revision shown in preview", zh: "预览时确认的精确版本" }),
});
export type ReviewedTarget = Of<typeof reviewedTarget>;

const wordsShape = shape({ en: text(600), zh: text(600) });

export const unreachableKinds = ["obsidian-sync", "git-history", "git-unknown", "other-devices", "backups"] as const;
export type UnreachableKind = typeof unreachableKinds[number];

export interface EraseEnvironment {
  readonly scope: EraseScope;
  readonly workspace: "solo" | "team";
  readonly carrier: "git" | "obsidian-sync" | "folder" | "none";
  readonly gitBackup: boolean;
  readonly privateInBackup: boolean;
  readonly privateWasTracked: boolean | "unknown";
  readonly otherDevices: boolean;
  readonly localOnly: boolean;
}

export const unreachableWordings: Readonly<Record<UnreachableKind, Name>> = {
  "obsidian-sync": {
    en: "Orbit cannot delete older copies kept in Obsidian Sync version history.",
    zh: "Orbit 无法删除 Obsidian Sync 版本历史中保留的旧副本。",
  },
  "git-history": {
    en: "Orbit cannot remove older copies already saved in Git history or on GitHub.",
    zh: "Orbit 无法清除已进入 Git 历史或 GitHub 中的旧副本。",
  },
  "git-unknown": {
    en: "Orbit could not check whether Git history or GitHub still holds older copies.",
    zh: "Orbit 无法确认 Git 历史或 GitHub 中是否仍保留旧副本。",
  },
  "other-devices": {
    en: "Other devices keep their own copies until they come back online and sync.",
    zh: "其他设备在重新联网同步之前仍会保留各自的副本。",
  },
  backups: {
    en: "Orbit cannot reach external backups or other copies of this vault folder.",
    zh: "Orbit 无法触及外部备份或这个仓库文件夹的其他副本。",
  },
};

export function unreachableLimits(env: EraseEnvironment): readonly { readonly kind: UnreachableKind; readonly says: Name }[] {
  const out: { readonly kind: UnreachableKind; readonly says: Name }[] = [];
  const leavesDevice = !env.localOnly && (env.scope === "shared" || env.workspace === "solo");
  if (leavesDevice && env.carrier === "obsidian-sync") {
    out.push({ kind: "obsidian-sync", says: unreachableWordings["obsidian-sync"] });
  }
  const reachesGit = env.scope === "shared"
    ? (env.carrier === "git" || env.gitBackup)
    : (env.privateInBackup || env.privateWasTracked === true);
  if (reachesGit) {
    out.push({ kind: "git-history", says: unreachableWordings["git-history"] });
  } else if (env.scope === "private" && env.privateWasTracked === "unknown") {
    out.push({ kind: "git-unknown", says: unreachableWordings["git-unknown"] });
  }
  if (leavesDevice && env.otherDevices && env.carrier !== "none") {
    out.push({ kind: "other-devices", says: unreachableWordings["other-devices"] });
  }
  out.push({ kind: "backups", says: unreachableWordings.backups });
  return out;
}

const unreachableLimit = shape({
  kind: one(unreachableKinds),
  says: wordsShape,
});
export type UnreachableLimit = Of<typeof unreachableLimit>;

const previewItem = shape({
  of: text(160),
  key: text(200),
  label: text(eraseLimits.maxLabel),
  revision: text(4_000),
  dependent: flag(),
});
export type PreviewItem = Of<typeof previewItem>;

export const eraseStayingKinds = ["comments", "subtasks", "linked-tasks", "notes", "items"] as const;
export type EraseStayingKind = typeof eraseStayingKinds[number];

export const eraseStayingReasons = ["rights", "scope", "own"] as const;
export type EraseStayingReason = typeof eraseStayingReasons[number];

const stayingNotice = shape({
  kind: one(eraseStayingKinds),
  why: one(eraseStayingReasons),
  count: whole(1, 1_000_000),
  by: maybe(list(text(120), 50)),
});
export type EraseStayingNotice = Of<typeof stayingNotice>;

export const eraseRefusals = {
  "mixed-scope": {
    en: "Erase private and shared items in separate steps.",
    zh: "私密内容和共享内容需要分两次彻底抹除。",
  },
  stale: {
    en: "Something changed after the preview. Check the list again before erasing for good.",
    zh: "预览之后内容已有修改，请重新核对后再彻底抹除。",
  },
  erased: {
    en: "This item was already erased for good and cannot be restored.",
    zh: "这项内容已彻底抹除，无法恢复。",
  },
  "not-allowed": {
    en: "Only the author or a verified maintainer may erase a shared item for good.",
    zh: "只有作者本人或经核实的维护者可以彻底抹除共享内容。",
  },
  empty: {
    en: "Choose at least one item to erase for good.",
    zh: "请至少选择一项要彻底抹除的内容。",
  },
  "too-many": {
    en: "At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item.",
    zh: "一次最多彻底抹除 500 项内容。请先分批彻底抹除评论，再彻底抹除这项内容。",
  },
  "not-found": {
    en: "That scheduled erasure was already finished or canceled.",
    zh: "这项待执行的彻底抹除已完成或已取消。",
  },
} as const satisfies Record<string, Words>;

export const pendingErases = collection({
  id: "store.pending-erases",
  feature: "store.erase-private",
  name: { en: "Scheduled erasures", zh: "待执行的彻底抹除" },
  place: "device",
  most: eraseLimits.maxPending,
  key: { ticket: key("erase") },
  fields: {
    scope: one(eraseScopes),
    targets: list(reviewedTarget, eraseLimits.maxTargets),
    deleteActs: list(text(100), eraseLimits.maxTargets),
    eraseAt: text(40, { en: "When the words are erased for good unless you undo", zh: "若未撤销，何时彻底抹除这些内容" }),
    onNextStart: flag({ en: "Also erase on the next start of Orbit", zh: "下次启动 Orbit 时即刻抹除" }),
    label: text(eraseLimits.maxLabel),
  },
});
export type PendingEraseKey = Key<"erase">;
export type PendingEraseRow = Rec<typeof pendingErases>;

export const previewErase = operation({
  id: "store.erase-preview",
  feature: "store.erase-dialog",
  does: "read",
  agent: "may",
  name: { en: "Preview erasing for good", zh: "预览彻底抹除" },
  what: {
    en: "Lists every record and dependent item that would be erased for good, its exact revision, and only the unreachable external places that apply.",
    zh: "列出将被彻底抹除的全部记录及其关联内容、精确版本，以及适用于当前环境的外部限制。",
  },
  input: shape({
    targets: list(targetRef, eraseLimits.maxTargets, { en: "Records to inspect", zh: "要检查的记录" }),
  }),
  output: shape({
    scope: one(eraseScopes),
    items: list(previewItem, eraseLimits.maxTargets),
    attachments: whole(0, 100_000),
    localCopies: whole(0, 100_000),
    limits: list(unreachableLimit, 4),
    staying: maybe(list(stayingNotice, 100)),
    stayingTargets: maybe(list(targetRef, 10_000)),
  }),
  refuses: {
    empty: eraseRefusals.empty,
    "mixed-scope": eraseRefusals["mixed-scope"],
    "too-many": eraseRefusals["too-many"],
    "not-allowed": eraseRefusals["not-allowed"],
  },
  example: { input: { targets: [{ of: "memory.entries", key: "memory:k7m2q9xd4p" }] } },
});

export const openErase = operation({
  id: "store.open-erase",
  inNotes: false,
  feature: "store.erase-dialog",
  does: "read",
  agent: "never",
  name: { en: "Open the confirmation to erase for good", zh: "打开彻底抹除确认" },
  what: {
    en: "Shows what will be erased for good and the places Orbit cannot reach, then asks once for a person's press. Nothing is written before the person confirms.",
    zh: "列出将被彻底抹除的内容以及 Orbit 无法触及的位置，再由本人确认一次。本人确认前不会写入任何内容。",
  },
  input: shape({ item: text<Key>(400, { zh: "哪一条记录", en: "Which item" }) }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: {
    "not-allowed": eraseRefusals["not-allowed"],
    empty: eraseRefusals.empty,
    "mixed-scope": eraseRefusals["mixed-scope"],
    "too-many": eraseRefusals["too-many"],
  },
  example: { input: { item: "task:it12bhwxblp5xmmv" }, output: { shown: "here" } },
});

export const eraseNow = operation({
  id: "store.erase",
  inNotes: false,
  feature: "store.erase-shared",
  does: "reach",
  agent: "never",
  name: { en: "Erase for good", zh: "彻底抹除" },
  what: {
    en: "Permanently removes words of the reviewed records from Orbit’s own logs, local images, attachments, drafts, indexes and kept versions. Cannot be undone.",
    zh: "从 Orbit 自身的日志、这台设备的映像、附件、草稿、索引与保留副本中彻底清除已核对记录的文字，且无法撤销。",
  },
  input: shape({
    scope: one(eraseScopes, { en: "Private or shared log", zh: "私密日志或共享日志" }),
    targets: list(reviewedTarget, eraseLimits.maxTargets, { en: "Reviewed records with exact revisions", zh: "带精确版本的已核对记录" }),
    staying: maybe(list(targetRef, 10_000, { en: "Dependent records shown as staying during preview", zh: "预览时已说明保留的关联记录" })),
  }),
  output: shape({
    act: text(100),
    erased: whole(1, eraseLimits.maxTargets),
    rewrittenFiles: whole(0, 1_000_000),
    pendingRemovals: whole(0, 1_000_000),
    scrubbedCopies: whole(0, 1_000_000),
    purgedVersions: whole(0, 1_000_000),
    removedAttachments: whole(0, 1_000_000),
  }),
  refuses: {
    empty: eraseRefusals.empty,
    "mixed-scope": eraseRefusals["mixed-scope"],
    stale: eraseRefusals.stale,
    erased: eraseRefusals.erased,
    "not-allowed": eraseRefusals["not-allowed"],
    "too-many": eraseRefusals["too-many"],
  },
  says: ({ targets }, language) => language === "zh"
    ? "彻底抹除 " + targets.length + " 项内容"
    : "Erase " + (targets.length === 1 ? "1 item" : targets.length + " items") + " for good",
  example: { input: { scope: "private", targets: [{ of: "memory.entries", key: "memory:k7m2q9xd4p", revision: "rev" }] } },
});

export function isWatch(look: Look): look is Look & Watch {
  const watch: Partial<Watch> = look;
  return typeof watch.modules === "function" && typeof watch.items === "function";
}

export function fitsErase(about: Json | undefined, look: Look): boolean {
  if (!about || typeof about !== "object" || Array.isArray(about) || typeof (about as Record<string, unknown>).item !== "string") return false;
  if (look.by.agent || !isWatch(look)) return false;
  const item = (about as { readonly item: string }).item, at = item.indexOf(":");
  if (at <= 0) return false;
  const prefix = item.slice(0, at);
  let collection: AnyCollection | undefined;
  const stopModules = look.modules(all => {
    for (const part of all) for (const of of part.of.collections ?? []) {
      if (of.place === "device") continue;
      if (Object.values(of.key ?? {}).some(field => field.prefix === prefix)) collection = of;
    }
  });
  stopModules();
  if (!collection) return false;
  const row = look.get(collection as never, item as never) as { readonly $?: { readonly private?: boolean; readonly made?: { readonly by?: { readonly person?: string } } } } | undefined;
  if (!row?.$) return false;
  if (row.$.private === true) return look.readPrivate();
  if (!canEraseShared(collection.id)) return false;
  if (row.$.made?.by?.person === look.by.person) return true;
  let maintains = false;
  const stopRoster = look.items(maintainers, ([item]) => { maintains = item?.code?.maintains(look.by.person) === true; });
  stopRoster();
  return maintains;
}

export const eraseMenu = way("menu", openErase, {
  id: "store.erase-menu",
  at: ["item", "alphaino.chat"],
  group: "danger",
  order: -1,
  icon: "trash-2",
  name: { zh: "彻底抹除…", en: "Erase for good…" },
  fits: fitsErase,
});

export const scheduleErase = operation({
  id: "store.schedule-erase",
  inNotes: false,
  feature: "store.erase-private",
  does: "write",
  agent: "never",
  name: { en: "Schedule erase after undo window", zh: "撤销期后彻底抹除" },
  what: {
    en: "Queues reviewed soft-deleted records on this device to be erased for good once the undo window ends, unless undone first.",
    zh: "在这台设备上排期，于撤销期结束后彻底抹除已核对的软删除记录；若期间撤销则自动取消。",
  },
  input: shape({
    scope: one(eraseScopes),
    targets: list(reviewedTarget, eraseLimits.maxTargets),
    deleteActs: list(text(100), eraseLimits.maxTargets),
    delayMs: whole(0, eraseLimits.maxDelayMs),
    onNextStart: maybe(flag()),
    label: text(eraseLimits.maxLabel),
  }),
  output: shape({
    ticket: key("erase"),
    eraseAt: moment(),
  }),
  writes: [writes(pendingErases, { create: true })],
  refuses: {
    empty: eraseRefusals.empty,
    "mixed-scope": eraseRefusals["mixed-scope"],
    stale: eraseRefusals.stale,
    "not-allowed": eraseRefusals["not-allowed"],
  },
  says: ({ label }, language) => language === "zh"
    ? "稍后彻底抹除“" + label + "”"
    : 'Erase "' + label + '" for good after the undo window',
  example: {
    input: {
      scope: "private",
      targets: [{ of: "memory.entries", key: "memory:k7m2q9xd4p", revision: "rev" }],
      deleteActs: ["aaaaaaaaaaaa.1"],
      delayMs: eraseLimits.defaultGraceMs,
      label: "Lin is away until 4 January",
    },
  },
});

export const cancelErase = operation({
  id: "store.cancel-erase",
  feature: "store.erase-private",
  does: "write",
  agent: "asks",
  name: { en: "Cancel scheduled erase", zh: "取消待执行的彻底抹除" },
  what: {
    en: "Cancels a queued erasure before its undo window runs out.",
    zh: "在撤销期结束前取消排期的彻底抹除。",
  },
  input: shape({
    ticket: key("erase", { en: "Scheduled erasure ticket", zh: "排期编号" }),
  }),
  writes: [writes(pendingErases, { delete: true })],
  refuses: { "not-found": eraseRefusals["not-found"] },
  says: (_, language) => language === "zh" ? "取消待执行的彻底抹除" : "Cancel scheduled erase",
  example: { input: { ticket: "erase:k7m2q9xd4p" } },
});

const pendingDevice = shape({
  device: text(80),
  scope: one(eraseScopes),
  files: whole(1, 100_000),
  since: moment(),
});
export type PendingEraseDevice = Of<typeof pendingDevice>;

export const eraseStatus = operation({
  id: "store.erase-status",
  feature: "store.erase-status",
  does: "read",
  agent: "may",
  name: { en: "Check erase status", zh: "查看彻底抹除进度" },
  what: {
    en: "Shows whether old local log files still wait for sync confirmation, which other devices have not yet rewritten their files, any restored old backups, and scheduled erasures.",
    zh: "查看这台设备的旧日志文件是否仍在等待同步确认、哪些其他设备尚未改写自身文件、是否发现了恢复的旧备份，以及待执行的彻底抹除。",
  },
  input: shape({}),
  output: shape({
    erasedRecords: whole(0, 10_000_000),
    pendingOwnRemovals: whole(0, 100_000),
    pendingDevices: list(pendingDevice, 200),
    restoredBackupFiles: whole(0, 100_000),
    scheduled: whole(0, eraseLimits.maxPending),
    says: orNull(wordsShape),
  }),
  example: { input: {} },
});

export interface ErasedNotice {
  readonly act: ActId;
  readonly scope: EraseScope;
  readonly targets: readonly EraseRecordTarget[];
  readonly at: Moment;
}

export const erased = signal<ErasedNotice>({
  id: "store.erased",
  feature: "store.erase-private",
  name: { en: "Records erased for good", zh: "记录已彻底抹除" },
});

export const eraseStatusChanged = signal<null>({
  id: "store.erase-status-changed",
  feature: "store.erase-status",
  name: { en: "Erase status changed", zh: "彻底抹除进度已更新" },
});

/** Contribution point: every module that holds device-local copies, caches, drafts, index entries, vectors or kept projection paths scrubs them here. */
export interface EraseCopyData {
  readonly collections: readonly string[];
  readonly label: Name;
}

export interface EraseCopyScrubber {
  count?(targets: readonly EraseRecordTarget[]): Promise<number> | number;
  scrub(targets: readonly EraseRecordTarget[], signal: AbortSignal): Promise<{ readonly scrubbed: number; readonly projectionPaths?: readonly string[] }>;
}

export function eraseRequestKeys(targets: readonly EraseRecordTarget[]): {
  readonly exact: ReadonlySet<string>;
  readonly derivedRequests: ReadonlySet<string>;
} {
  const exact = new Set<string>();
  const derivedRequests = new Set<string>();
  for (const target of targets) {
    if (!target.id) continue;
    exact.add(target.id);
    if (target.id.startsWith("request:")) derivedRequests.add(target.id);
    else if (target.id.startsWith("turn:")) derivedRequests.add("request:" + target.id.slice("turn:".length));
    else if (target.id.startsWith("reading:")) derivedRequests.add("request:" + target.id.slice("reading:".length));
  }
  return { exact, derivedRequests };
}

export function stepReferences(keys: ReadonlySet<string>, steps: readonly { readonly input: unknown; readonly out?: unknown }[]): boolean {
  const refers = (value: unknown): boolean => typeof value === "string" ? keys.has(value)
    : value !== null && typeof value === "object" && Object.values(value).some(refers);
  return steps.some(step => refers(step.input) || refers(step.out));
}

export function eraseRows<Row>(context: Context, spec: {
  all(): Iterable<Row>;
  current(row: Row): Row | undefined;
  matches(targets: readonly EraseRecordTarget[]): (row: Row) => boolean;
  remove(caller: Speaker, row: Row): PromiseLike<unknown>;
  removed?(row: Row): void;
}): EraseCopyScrubber {
  return {
    count: targets => [...spec.all()].filter(spec.matches(targets)).length,
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const matches = spec.matches(targets);
      let scrubbed = 0;
      for (const initial of [...spec.all()].filter(matches)) {
        for (let attempt = 0; attempt < 3; attempt++) {
          signal.throwIfAborted();
          const row = spec.current(initial);
          if (!row || !matches(row)) break;
          try {
            await context.work.run({ lane: "now", from: context.own }, async caller => {
              signal.throwIfAborted();
              await spec.remove(caller, row);
            });
          } catch (error) {
            if (error instanceof Refusal && error.code === "missing") break;
            if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && attempt < 2) continue;
            throw error;
          }
          scrubbed++;
          if (!context.signal.aborted) spec.removed?.(row);
          break;
        }
      }
      return { scrubbed };
    },
  };
}

export const eraseCopies = point<EraseCopyData, EraseCopyScrubber>({
  id: "store.erase-copies",
  feature: "store.erase-copies",
  eager: true,
  name: { en: "Scrub local copies when records are erased", zh: "彻底抹除时清理这台设备的副本" },
});

/** Contribution point: modules name dependent records that must be erased together (for example a chat's turns and readings, or a memory's resting summaries). */
export interface EraseDependentData {
  readonly of: string;
}

export interface EraseStayingDetail {
  readonly of: string;
  readonly key: string;
  readonly kind: EraseStayingKind;
  readonly by?: string | undefined;
  readonly skipCount?: boolean | undefined;
  readonly keep?: readonly TargetRef[] | undefined;
}

export interface EraseOwnStaying {
  readonly kind: Exclude<EraseStayingKind, "comments">;
  readonly count: number;
}

export interface EraseDependentResolver {
  dependents(keys: readonly string[]): Promise<readonly TargetRef[]> | readonly TargetRef[];
  attachments?(keys: readonly string[]): Promise<readonly string[]> | readonly string[];
  describeStaying?(targets: readonly TargetRef[]): Promise<readonly EraseStayingDetail[]> | readonly EraseStayingDetail[];
  staying?(keys: readonly string[], erasing: ReadonlySet<string>, allowPrivate?: boolean): Promise<readonly EraseOwnStaying[]> | readonly EraseOwnStaying[];
}

export const eraseDependents = point<EraseDependentData, EraseDependentResolver>({
  id: "store.erase-dependents",
  feature: "store.erase-private",
  eager: true,
  name: { en: "Find dependent records to erase together", zh: "查找需一并彻底抹除的关联记录" },
});

/** Pure dialog content for src/ui confirm() so every customer uses one honest confirmation dialog without building a second modal. */
export interface EraseDialogCopy {
  readonly title: Name;
  readonly says: Name;
  readonly items: readonly string[];
  readonly actionLabel: Name;
  readonly tone: "danger";
}

function formatAuthors(names: readonly string[], lang: Language): string {
  if (lang === "zh") return names.join("、");
  if (names.length <= 1) return names[0] ?? "";
  return names.slice(0, -1).join(", ") + " and " + names.at(-1);
}

function formatStayingNotice(entry: EraseStayingNotice): Name {
  const { kind, why, count, by } = entry;
  if (kind === "comments" && why === "rights") {
    const authors = by?.filter(Boolean) ?? [];
    if (authors.length > 0) {
      return {
        en: (count === 1 ? "1 comment" : count + " comments") + " by " + formatAuthors(authors, "en") + " cannot be erased by you and will stay.",
        zh: formatAuthors(authors, "zh") + " 的 " + count + " 条评论你无权彻底抹除，将会保留。",
      };
    }
    return {
      en: (count === 1 ? "1 comment" : count + " comments") + " by others cannot be erased by you and will stay.",
      zh: "他人的 " + count + " 条评论你无权彻底抹除，将会保留。",
    };
  }
  if (kind === "comments" && why === "scope") {
    return {
      en: (count === 1 ? "1 comment" : count + " comments") + " in another privacy scope will stay; erase them separately.",
      zh: "另有 " + count + " 条不同私密范围的评论将会保留，需单独彻底抹除。",
    };
  }
  if (kind === "subtasks") {
    return {
      en: (count === 1 ? "1 subtask" : count + " subtasks") + " will stay.",
      zh: count + " 项子任务将会保留。",
    };
  }
  if (kind === "linked-tasks") {
    return {
      en: (count === 1 ? "1 linked task" : count + " linked tasks") + " will stay.",
      zh: count + " 项关联任务将会保留。",
    };
  }
  if (kind === "notes") {
    return {
      en: (count === 1 ? "1 linked note" : count + " linked notes") + " will stay.",
      zh: count + " 篇关联笔记将会保留。",
    };
  }
  if (why === "rights") {
    return {
      en: (count === 1 ? "1 dependent item" : count + " dependent items") + " cannot be erased by you and will stay.",
      zh: count + " 项关联内容你无权彻底抹除，将会保留。",
    };
  }
  if (why === "scope") {
    return {
      en: (count === 1 ? "1 dependent item" : count + " dependent items") + " in another privacy scope will stay; erase them separately.",
      zh: "另有 " + count + " 项不同私密范围的关联内容将会保留，需单独彻底抹除。",
    };
  }
  return {
    en: (count === 1 ? "1 linked item" : count + " linked items") + " will stay.",
    zh: count + " 项关联内容将会保留。",
  };
}

export function eraseDialogCopy(
  preview: Pick<Of<typeof previewErase.output>, "items" | "limits" | "staying">,
  subject?: { readonly singular: Name; readonly plural: Name },
): EraseDialogCopy {
  const dependentComments = preview.items.filter(item => item.dependent && item.of === "comment.comments");
  const visibleItems = preview.items.filter(item => !(item.dependent && (item.of === "comment.comments" || item.of === "comment.threads" || item.of === "anchor.passages")));
  const count = visibleItems.length;
  const depCount = dependentComments.length;
  const noun = subject ?? {
    singular: { en: "item", zh: "项内容" },
    plural: { en: "items", zh: "项内容" },
  };
  const erasingComment = count > 0 && visibleItems.every(item => item.of === "comment.comments");
  let title: Name;
  if (depCount > 0 && erasingComment) {
    const repliesEn = depCount === 1 ? "1 reply" : depCount + " replies";
    title = count === 1
      ? { en: "Erase this comment and " + repliesEn + " for good?", zh: "彻底抹除这条评论及 " + depCount + " 条回复？" }
      : { en: "Erase " + count + " comments and " + repliesEn + " for good?", zh: "彻底抹除这 " + count + " 条评论及 " + depCount + " 条回复？" };
  } else if (depCount > 0) {
    const commentsEn = depCount === 1 ? "1 comment" : depCount + " comments";
    title = count === 1
      ? { en: "Erase this " + noun.singular.en + " and " + commentsEn + " for good?", zh: "彻底抹除这 1 " + noun.singular.zh + "及 " + depCount + " 条评论？" }
      : { en: "Erase " + count + " " + noun.plural.en + " and " + commentsEn + " for good?", zh: "彻底抹除这 " + count + " " + noun.plural.zh + "及 " + depCount + " 条评论？" };
  } else {
    title = count === 1
      ? { en: "Erase this " + noun.singular.en + " for good?", zh: "彻底抹除这 1 " + noun.singular.zh + "？" }
      : { en: "Erase " + count + " " + noun.plural.en + " for good?", zh: "彻底抹除这 " + count + " " + noun.plural.zh + "？" };
  }
  const base: Name = {
    en: "Unlike Delete, which moves it to the trash and can be undone, erasing removes these words from Orbit’s own files on this device and cannot be undone.",
    zh: "与“删除”不同：删除会把它移到回收站，之后还能恢复；彻底抹除会从这台设备的 Orbit 文件中清除这些文字，且无法撤销。",
  };
  const stayingLines = (preview.staying ?? []).map(formatStayingNotice);
  const join = (lang: Language) => [
    base[lang],
    ...stayingLines.map(line => line[lang]),
    ...preview.limits.map(limit => limit.says[lang]),
  ].join(lang === "zh" ? "" : " ");
  return {
    title,
    says: { en: join("en"), zh: join("zh") },
    items: visibleItems.map(item => item.label),
    actionLabel: { en: "Erase for good", zh: "彻底抹除" },
    tone: "danger",
  };
}
