import { config } from "../../../src/contracts/config.ts";
import register from "../../../scripts/settings/register.jsonl";
import { cards } from "./registered.ts";

export const modules = [{ of: config, load: () => import("../../../src/modules/config/main.ts") }, ...cards(register)];
