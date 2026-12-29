import { run } from "../../../server/telemetry/pulse.ts";
import { pin } from "./kit.ts";

/** The server as its own process, on a folder that is no disk. */
await run(process.argv.slice(2), line => console.log(line), { pin });
