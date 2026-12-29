import { currentCases } from "./legacy-cases.ts"
import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

// M1 audit of the four skipped legacy tests (restored runs fail; reasons with sources):
// - "A binary file ...": binary copies and LFS pointers belong to the carrier (src/shared/merge/README.md:48; src/modules/sync/conflict/join.ts:81-132; src/platform/pages/conflict-files.ts:35).
// - "A side that deleted the file ...": file deletion belongs to the carrier (src/shared/merge/README.md:48; join.ts:128-136; test/modules/sync/conflict/review.test.ts:60-64).
// - "the name of a conflict copy ...": copy names belong to the carrier (src/platform/pages/conflict-files.ts:35; src/modules/sync/conflict/legacy.ts:16; test/platform/pages/conflict-files.test.ts:59).
// - "leaving a quoted fence ...": the shared parser keeps a quoted lazy continuation in code (src/shared/merge/README.md:48; test/shared/merge/choices.test.ts:17 replaced it; clash instead of clean merge).
// The discarded block after 'describe("devices that change one task note' targets legacy orbit-sync Tasks.md merging (mergeTaskNotes has no callers in src; dev.24 tasks live in Orbit-Ob/log/, review W2-22).
const suite = new URL("../../../../orbit-sync/test/", import.meta.url)
const bridge = new URL("./legacy.ts", import.meta.url).href
const hook = registerHooks({
  load(url, context, next) {
    if (!url.startsWith(suite.href) || !url.includes(".test.")) return next(url, context)
    let source = currentCases(url.slice(suite.href.length).split(".")[0]!, readFileSync(fileURLToPath(url), "utf8"))
    source = source.replace(/const (\{ .+? \}) = createSandbox\(\{\}\)\.source\(.+?\);/, 'import $1 from "' + bridge + '";')
      .replace('const { copyPath, isCopyOf, mergeFile } = require("../src/merge");', 'import { mergeFile } from "' + bridge + '";')
      .replace('const { test } = require("node:test");', 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url); const { test } = require("node:test");')
      .replace(/const (\{ (?:mergeFile|rejoinMovedTasks) \}) = require\("\.\.\/src\/.+?"\);/g, 'import $1 from "' + bridge + '";')
      .replace(/test\("(A binary file|A side that deleted the file|the name of a conflict copy|leaving a quoted fence)/g, 'test.skip("$1')
      .split('describe("devices that change one task note')[0]!
    return { format: "module", shortCircuit: true, source: source + '\nimport { available, lists } from "' + bridge + '";' }
  }
})
try {
  for (const name of ["text-merge", "text-kept", "text-numbers", "text-spacing", "guards-merge", "task-notes", "task-conflicts", "moved-tasks"]) {
    if (!process.env.MERGE_SUITE || process.env.MERGE_SUITE === name) {
      await import(new URL(name + ".test." + (name === "guards-merge" ? "cjs" : "mjs"), suite).href)
    }
  }
} finally {
  hook.deregister()
}
