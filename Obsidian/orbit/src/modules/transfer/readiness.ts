import type { Name } from "../../kernel/index.ts";
import type { TargetSchemaCapabilities } from "../../contracts/transfer.ts";

export interface RequiredSchemaField {
  readonly id: string;
  readonly capability: keyof TargetSchemaCapabilities;
  readonly entity: "task" | "project";
  readonly name: Name;
}

export const REQUIRED_TAKEOVER_FIELDS: readonly RequiredSchemaField[] = [
  { id: "task.passages", capability: "taskPassages", entity: "task", name: { zh: "任务关联原文片段", en: "Task linked passages" } },
  { id: "task.repetition", capability: "taskRepetition", entity: "task", name: { zh: "任务重复周期", en: "Task repetition" } },
  { id: "project.folders", capability: "projectFolders", entity: "project", name: { zh: "项目绑定文件夹", en: "Project bound folders" } },
  { id: "project.repositories", capability: "projectRepositories", entity: "project", name: { zh: "项目关联 GitHub 仓库", en: "Project GitHub repositories" } },
  { id: "project.branches", capability: "projectBranches", entity: "project", name: { zh: "项目关联分支", en: "Project branches" } },
];

export const CURRENT_NOON_CAPABILITIES: TargetSchemaCapabilities = {
  taskPassages: false,
  taskRepetition: false,
  projectFolders: false,
  projectRepositories: false,
  projectBranches: false,
};

export interface CarrierReadinessInput {
  readonly required: boolean;
  readonly available: boolean;
  readonly legacyCarrier: "orbit-sync" | "obsidian-git" | "both" | "none";
}

export interface TakeoverReadiness {
  readonly offered: boolean;
  readonly carrierOk: boolean;
  readonly legacyCarrier: "orbit-sync" | "obsidian-git" | "both" | "none";
  readonly missing: readonly RequiredSchemaField[];
  readonly missingIds: readonly string[];
  readonly storeCanComplete: boolean;
  readonly summary: Name;
}

export function evaluateReadiness(
  capabilities: TargetSchemaCapabilities = CURRENT_NOON_CAPABILITIES,
  carrier: CarrierReadinessInput = { required: false, available: true, legacyCarrier: "none" },
): TakeoverReadiness {
  const missing = REQUIRED_TAKEOVER_FIELDS.filter(field => !capabilities[field.capability]);
  const missingIds = missing.map(field => field.id);
  const carrierOk = !carrier.required || carrier.available;
  const storeCanComplete = missing.length === 0;
  const offered = carrierOk && storeCanComplete;
  let summary: Name;
  if (!carrierOk) {
    summary = {
      zh: "此仓库当前由旧版 Orbit Sync 或 Obsidian Git 负责同步，新版 Orbit 的同步通道尚未运行，接管保持关闭。",
      en: "This vault is synced by legacy Orbit Sync or Obsidian Git, and no Orbit sync carrier is running yet; takeover stays closed.",
    };
  } else if (!storeCanComplete) {
    summary = {
      zh: `以下字段尚未进入新版结构，当前仅提供接管预览，不会把旧存储标为已完成：${missing.map(field => field.name.zh).join("、")}。`,
      en: `These fields are not in the new schema yet; takeover stays in preview and will not mark the old store done: ${missing.map(field => field.name.en).join(", ")}.`,
    };
  } else {
    summary = {
      zh: "同步通道与旧版任务、项目字段均已就绪，可执行完整接管。",
      en: "Sync carrier and all legacy task and project fields are ready for full takeover.",
    };
  }
  return { offered, carrierOk, legacyCarrier: carrier.legacyCarrier, missing, missingIds, storeCanComplete, summary };
}
