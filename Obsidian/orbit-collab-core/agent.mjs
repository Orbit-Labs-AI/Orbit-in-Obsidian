#!/usr/bin/env node
import { isMainModule, runCli } from "../orbit-core/node/agent.mjs";

if (isMainModule(import.meta.url)) {
  await runCli("collab");
}
