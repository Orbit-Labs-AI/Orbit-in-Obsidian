#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { runCli } from '../orbit-core/node/agent.mjs';

export * from '../orbit-core/node/agent.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli('personal');
}
