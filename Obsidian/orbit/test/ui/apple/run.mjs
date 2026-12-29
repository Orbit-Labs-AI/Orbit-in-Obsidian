import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { serve } from "../kit/serve.ts";
import { matrix, verify } from "./matrix.ts";

const run = promisify(execFile);
const dir = import.meta.dirname;
const output = resolve(process.argv[2]);
const pages = {
  parts: "/test/ui/gallery/index.html?bare",
  board: "/test/modules/board/page/index.html?data=solo",
  detail: "/test/modules/detail/page/index.html?lang=en",
  config: "/test/ui/gallery/index.html?bare&config",
  decision: "/test/modules/decision/page/index.html?lang=en&team",
  identity: "/test/modules/identity/page/index.html?lang=zh",
  export: "/test/modules/export/page/index.html?lang=en&phone",
  document: "/test/modules/document/page/index.html?lang=zh",
  graph: "/test/modules/graph/page/index.html?data=ugly&team",
  views: "/test/modules/board/page/index.html?data=solo&lang=en&view=" + encodeURIComponent(JSON.stringify({ layout: "list" })),
};
const started = Date.now();
const commit = process.env.ORBIT_COMMIT ?? (await run("git", ["rev-parse", "HEAD"], { cwd: dir })).stdout.trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw Error("Expected the full fixture checkout SHA");
const scratch = await mkdtemp(join(tmpdir(), "orbit-webkit-"));
const binary = join(scratch, "WebView");
const server = await serve();
try {
  await mkdir(output, { recursive: true });
  await run("swiftc", ["-parse-as-library", join(dir, "WebView.swift"), "-o", binary], { timeout: 60000 });
  const summary = [];
  const result = await run(binary, [server.url, output, JSON.stringify(matrix), JSON.stringify(pages)], { timeout: 175000 - (Date.now() - started) });
  if (result.stderr) console.error(result.stderr.slice(-1000));
  for (const page of Object.keys(pages)) for (const row of matrix) {
    const name = [page, row.width, row.theme].join("-");
    const record = JSON.parse(await readFile(join(output, name + ".json"), "utf8"));
    try {
      verify(row, record);
    } catch (error) {
      console.error(name, error.message.slice(0, 250));
      process.exitCode = 1;
    }
    summary.push({ name, ...record });
  }
  const seconds = (Date.now() - started) / 1000;
  await writeFile(join(output, "summary.json"), JSON.stringify({ schema: 1, platform: "macos-webkit", fixtures: commit, state: process.exitCode ? "failed" : "passed", seconds, summary }, null, 2));
  console.log(summary.length, "WebKit pictures in", seconds, "seconds");
} finally {
  server.close();
  await rm(scratch, { recursive: true });
}
