import { priorities } from "./task.ts";
import { collection, flag, key, list, long, maybe, moment, one, operation, orNull, shape, text, whole, writes } from "../kernel/index.ts";
import type { Key, Name } from "../kernel/index.ts";

export type DecisionDraftKey = Key<"decision-draft">;
export const DECISION_DRAFT_UNDO_MS = 10_000;

const draftKey = key("decision-draft", { zh: "未保存决策草稿的编号", en: "Key of an unsaved decision draft" });
const decisionKey = key("decision");

export const draftSources = {
  current: { zh: "当前编写", en: "Typed here" },
  legacy: { zh: "旧版草稿", en: "From earlier version" },
} as const satisfies Record<string, Name>;

export const decisionDrafts = collection({
  id: "decision.drafts",
  feature: "decision.unsaved",
  name: { zh: "未保存的决策草稿", en: "Unsaved decision drafts" },
  place: "device",
  personOnly: true,
  most: 100,
  key: { key: draftKey },
  shownAs: "question",
  fields: {
    account: text(80, { zh: "写下草稿的账号", en: "Account that wrote the draft" }),
    workspace: text(200, { zh: "所属工作空间", en: "Workspace of the draft" }),
    target: maybe(decisionKey, { zh: "若在编辑已有决策，为其编号", en: "Existing decision key when editing one" }),
    question: text(300, { zh: "未保存的问题文字", en: "Unsaved question text" }),
    options: list(text(200), 20, { zh: "未保存的选项列表", en: "Unsaved option lines" }),
    background: long(10_000, { zh: "未保存的背景说明", en: "Unsaved background text" }),
    reason: long(10_000, { zh: "未保存的理由说明", en: "Unsaved reason text" }),
    ownWords: text(200, { zh: "未保存的自定义答案", en: "Unsaved answer in one's own words" }),
    closes: maybe(moment({ zh: "未保存的截止时间", en: "Unsaved deadline" })),
    priority: one(priorities, { zh: "未保存的优先级", en: "Unsaved priority" }),
    source: one(draftSources, { zh: "草稿来源", en: "Where the draft came from" }),
    legacyKey: maybe(text(200, { zh: "旧版在这台设备上的存储键，用于去重", en: "Legacy device storage key for idempotent import" })),
    updatedAt: maybe(moment({ zh: "最后保存时间", en: "When the draft was last updated" })),
    discardedAt: maybe(moment({ zh: "丢弃时间；10 秒内可撤销找回", en: "When discarded; restorable within 10 seconds" })),
  },
});

const draftSummary = shape({
  draft: draftKey,
  target: orNull(decisionKey),
  question: text(300),
  options: list(text(200), 20),
  background: text(10_000),
  reason: text(10_000),
  ownWords: text(200),
  closes: orNull(moment()),
  priority: one(priorities),
  source: one(draftSources),
  updatedAt: moment(),
  discardedAt: orNull(moment()),
  restorableUntil: orNull(moment()),
});

export const keepDecisionDraft = operation({
  id: "decision.keep-draft",
  feature: "decision.unsaved",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "保留未保存的决策草稿", en: "Keep an unsaved decision draft" },
  what: {
    zh: "把写到一半的决策内容保存在这台设备上并按账号和工作空间隔离，切换语言、窗口、账号或重启后不丢失。",
    en: "Saves half-written decision words on this device scoped by account and workspace so they survive language, window or account switches and restarts.",
  },
  input: shape({
    draft: maybe(draftKey),
    target: maybe(orNull(decisionKey)),
    question: maybe(text(300)),
    options: maybe(list(text(200), 20)),
    background: maybe(text(10_000)),
    reason: maybe(text(10_000)),
    ownWords: maybe(text(200)),
    closes: maybe(orNull(moment())),
    priority: maybe(one(priorities)),
  }),
  output: shape({ draft: draftKey }),
  writes: [writes(decisionDrafts, {
    create: true,
    fields: ["account", "workspace", "target", "question", "options", "background", "reason", "ownWords", "closes", "priority", "source", "legacyKey", "updatedAt", "discardedAt"],
  })],
});

export const listDecisionDrafts = operation({
  id: "decision.list-drafts",
  feature: "decision.unsaved",
  does: "read",
  agent: "never",
  name: { zh: "列出未保存的决策草稿", en: "List unsaved decision drafts" },
  what: {
    zh: "列出当前账号与工作空间在这台设备上保留的未保存决策草稿（含从 dev.23 或 Personal 导入的草稿）。",
    en: "Lists unsaved decision drafts kept on this device for the current account and workspace, including drafts imported from dev.23 or Personal.",
  },
  input: shape({
    includeDiscarded: maybe(flag({ zh: "是否包含 10 秒撤销窗口内刚丢弃的草稿", en: "Whether to include drafts discarded within the 10-second Undo window" })),
  }),
  output: shape({ drafts: list(draftSummary, 100) }),
  example: { input: {} },
});

export const discardDecisionDraft = operation({
  id: "decision.discard-draft",
  feature: "decision.unsaved",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "丢弃未保存的决策草稿", en: "Discard an unsaved decision draft" },
  what: {
    zh: "丢弃一份未保存的决策草稿；10 秒内可通过撤销找回，超时后自动清除。",
    en: "Discards an unsaved decision draft; it can be restored within 10 seconds and is purged afterwards.",
  },
  says: (_input, language) => language === "zh" ? "丢弃这份未保存的决策草稿（10 秒内可撤销）" : "Discard this unsaved decision draft (restorable for 10 seconds)",
  input: shape({ draft: draftKey }),
  output: shape({ draft: draftKey, restorableUntil: moment() }),
  refuses: { missing: { zh: "找不到这份草稿。", en: "This draft cannot be found." } },
  writes: [writes(decisionDrafts, { fields: ["discardedAt"] })],
  example: { input: { draft: "decision-draft:example" } },
});

export const purgeDecisionDraft = operation({
  id: "decision.purge-draft",
  feature: "decision.unsaved",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清除已过期的决策草稿", en: "Purge an expired decision draft" },
  what: {
    zh: "由模块在 10 秒撤销窗口结束后彻底清除已丢弃的决策草稿。",
    en: "By the module itself: permanently removes a discarded decision draft once its 10-second Undo window has expired.",
  },
  input: shape({ draft: draftKey }),
  writes: [writes(decisionDrafts, {
    delete: true,
    fields: ["target", "question", "options", "background", "reason", "ownWords", "closes", "priority"],
  })],
});

export const restoreDecisionDraft = operation({
  id: "decision.restore-draft",
  feature: "decision.unsaved",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "找回已丢弃的决策草稿", en: "Restore a discarded decision draft" },
  what: {
    zh: "在 10 秒撤销窗口内由原账号找回刚刚丢弃的决策草稿。",
    en: "Restores a recently discarded decision draft within the 10-second Undo window for the account that wrote it.",
  },
  input: shape({ draft: draftKey }),
  output: shape({ draft: draftKey, question: text(300) }),
  refuses: {
    missing: { zh: "找不到这份草稿。", en: "This draft cannot be found." },
    "wrong-account": { zh: "请切回写下这份草稿的账号再恢复。", en: "Switch back to the account that wrote this draft to restore it." },
    expired: { zh: "这份草稿的 10 秒撤销时间已过，无法恢复。", en: "The 10-second Undo window for this draft has passed." },
  },
  writes: [writes(decisionDrafts, { fields: ["discardedAt", "updatedAt"] })],
});

export const importLegacyDecisionDrafts = operation({
  id: "decision.import-drafts",
  feature: "decision.unsaved",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "导入旧版决策草稿", en: "Import legacy decision drafts" },
  what: {
    zh: "把 dev.23 团队空间（`orbit-decisions-drafts`）与个人空间（`orbit-ui-draft:choice`）留在这台设备上的未保存决策草稿一次性迁入，不重复导入。",
    en: "Imports unsaved decision drafts left on this device by dev.23 team spaces (`orbit-decisions-drafts`) and personal spaces (`orbit-ui-draft:choice`) without duplicates.",
  },
  input: shape({
    entries: list(shape({
      key: text(200),
      raw: text(50_000),
    }), 50),
  }),
  output: shape({
    imported: list(draftKey, 50),
    skipped: whole(0, 50),
  }),
  writes: [writes(decisionDrafts, {
    create: true,
    fields: ["account", "workspace", "target", "question", "options", "background", "reason", "ownWords", "closes", "priority", "source", "legacyKey", "updatedAt", "discardedAt"],
  })],
});
