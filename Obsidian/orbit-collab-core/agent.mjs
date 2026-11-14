#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  asciiJson,
  isAbsolutePathLine,
  pluginIdForOperation,
  buildEvalCode,
  STAGING_SAFETY_WARNING,
  normalizeFailureReason,
  runAgentBridge,
  runCli,
} from "../orbit-core/node/agent.mjs";

export {
  asciiJson,
  isAbsolutePathLine,
  pluginIdForOperation,
  buildEvalCode,
  STAGING_SAFETY_WARNING,
  normalizeFailureReason,
  runAgentBridge,
  runCli,
};

function isMainEntry() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainEntry()) {
  await runCli("collab");
}
