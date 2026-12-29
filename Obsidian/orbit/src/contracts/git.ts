import { contract } from "../kernel/index.ts";
import { gitParts } from "./git-backup.ts";

export * from "./git-backup.ts";
export const gitModule = contract({ id: "git", ...gitParts });
