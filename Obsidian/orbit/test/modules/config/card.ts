import { config } from "../../../src/contracts/config.ts";
import register from "../../../scripts/settings/register.jsonl";
import { cards, holds } from "./registered.ts";

export const modules = [{ of: config, load: () => import("../../../src/modules/config/main.ts") }, ...cards(register), holds(register, "ui", "UI"), holds(register, "sync", "Sync"), holds(register, "git", "Git"), holds(register, "telemetry", "Usage")];
