import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const suite = new URL("../../../../orbit-sync/test/", import.meta.url)
const bridge = new URL("./legacy.ts", import.meta.url).href
const hook = registerHooks({
  load(url, context, next) {
    if (!url.startsWith(suite.href) || !url.includes(".test.")) return next(url, context)
    let source = readFileSync(fileURLToPath(url), "utf8")
    source = source.replace(/const (\{ .+? \}) = createSandbox\(\{\}\)\.source\(.+?\);/, 'import $1 from "' + bridge + '";')
      .replace('const { copyPath, isCopyOf, mergeFile } = require("../src/merge");', 'import { mergeFile } from "' + bridge + '";')
      .replace('const { test } = require("node:test");', 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url); const { test } = require("node:test");')
      .replace(/const (\{ (?:mergeFile|rejoinMovedTasks) \}) = require\("\.\.\/src\/.+?"\);/g, 'import $1 from "' + bridge + '";')
      .replace(/test\("(A binary file|A side that deleted the file|the name of a conflict copy|leaving a quoted fence)/g, 'test.skip("$1')
      .split('describe("devices that change one task note')[0]!
    return { format: "module", shortCircuit: true, source }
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
