import { runAgentBridge } from "./src/platform/desktop/cli.ts";

if (process.argv.includes("--help")) {
  console.log(`Usage: node agent.mjs --vault <name> --path <absolute-vault-root> --input <request.json> [--mode auto|collab|personal]
       node agent.mjs --vault <name> --path <absolute-vault-root> --became <ticket>

The JSON object names operation, input and optional key, expect and dry. The maximum is 1 MiB.
All modes use the same Orbit plugin. Check Obsidian for a question.
If the outcome is unknown, look up the ticket instead of sending the request again.`);
} else {
  const reply = await runAgentBridge({ argv: process.argv.slice(2) });
  if (reply.ok) console.log(JSON.stringify(reply.result, null, 2));
  else {
    console.error(JSON.stringify(reply));
    process.exitCode = 1;
  }
}
