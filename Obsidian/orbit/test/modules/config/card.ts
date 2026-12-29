import { command, contract, implement, operation, shape } from "../../../src/kernel/index.ts";
import { config } from "../../../src/contracts/config.ts";
import register from "../../../scripts/settings/register.jsonl";
import { cards, holds, signs, teamModules } from "./registered.ts";

export const modules = [{ of: config, load: () => import("../../../src/modules/config/main.ts") }, ...cards(register), holds(register, "ui", "UI"), holds(register, "sync", "Sync"), holds(register, "git", "Git"), holds(register, "telemetry", "Usage")];
export const oneWay = [...modules, signs(1)], sixWays = [...modules, signs(6)];

const renew = operation({ id: "renew.cards", feature: "renew.cards", name: { zh: "更新链接卡片", en: "Renew the link cards" }, what: { zh: "测试", en: "Test" }, does: "read", agent: "may", input: shape({}) });
const renewer = contract({ id: "renew", name: { zh: "更新", en: "Renewal" }, what: renew.what, operations: { renew }, gives: [command(renew, { needs: "note" })] });
export const current = [...modules, holds(register, "export", "Export"), holds(register, "split", "Files"), holds(register, "activity", "Activity"),
  ...teamModules,
  { of: renewer, load: async () => ({ default: implement(renewer, () => ({ operations: { renew: () => {} } })) }) },
];
