import { command, contract, implement, operation, shape } from "../../../src/kernel/index.ts";
import { cardModule } from "../../../src/contracts/card.ts";
import { config } from "../../../src/contracts/config.ts";
import { exportModule } from "../../../src/contracts/export.ts";
import { gitParts } from "../../../src/contracts/git-backup.ts";
import { syncModule } from "../../../src/contracts/sync.ts";
import { telemetryModule } from "../../../src/contracts/telemetry.ts";
import { uiModule } from "../../../src/contracts/ui.ts";
import register from "../../../scripts/settings/register.jsonl";
import { cards, holds, signs, teamModules } from "./registered.ts";

export const modules = [{ of: config, load: () => import("../../../src/modules/config/main.ts") }, ...cards(register, cardModule.settings ?? []), holds(register, "ui", "UI", uiModule.settings ?? []), holds(register, "sync", "Sync", syncModule.settings ?? []), holds(register, "git", "Git", gitParts.settings), holds(register, "telemetry", "Usage", telemetryModule.settings ?? [])];
export const withWays = [...modules, signs(6)];

const renew = operation({ id: "renew.cards", feature: "renew.cards", name: { zh: "更新链接卡片", en: "Renew the link cards" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
const renewer = contract({ id: "renew", name: { zh: "更新", en: "Renewal" }, what: renew.what, operations: { renew }, gives: [command(renew, { needs: "note" })] });
const ping = operation({ id: "memory.ping", feature: "memory.ping", name: { zh: "测试", en: "Test" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
const protectedOne = contract({ id: "memory", name: { zh: "记忆", en: "Memory" }, what: { zh: "测试", en: "Test" }, operations: { ping }, gives: [command(ping)] });
export const current = [...modules, holds(register, "export", "Export", exportModule.settings ?? []), holds(register, "split", "Files"), holds(register, "activity", "Activity"),
  ...teamModules,
  { of: renewer, load: async () => ({ default: implement(renewer, () => ({ operations: { renew: () => {} } })) }) },
  { of: protectedOne, load: async () => ({ default: implement(protectedOne, () => ({ operations: { ping: () => {} } })) }) },
];
