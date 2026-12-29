import { takeLock } from "../../../../src/platform/desktop/git-carrier/lock.ts";
import { clock } from "../git-carrier/two.ts";

const release = await takeLock(process.argv[2], clock(), AbortSignal.timeout(5000), ".orbit-owner");
if (!release) throw new Error("The first window did not acquire the vault");
