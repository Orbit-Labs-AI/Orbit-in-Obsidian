import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const KIT = path.resolve(import.meta.dirname, "..");
const PARTS_WITH_EXAMPLES = 10;
const run = promisify(execFile);
const examplesOf = name => [...readFileSync(path.join(KIT, name), "utf8").matchAll(/^```js\n([\s\S]*?)^```$/gm)].map(match => match[1]);

describe("the examples of the README", () => {
  it("are the same in both languages", () => {
    assert.equal(examplesOf("README.md").length, PARTS_WITH_EXAMPLES);
    assert.deepEqual(examplesOf("README.zh-CN.md"), examplesOf("README.md"));
  });

  for (const [index, example] of examplesOf("README.md").entries()) {
    const title = /^test\("([^"]+)"/m.exec(example)[1];
    it(`pass as they stand: ${title}`, async t => {
      const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-readme-"));
      t.after(() => rmSync(folder, { recursive: true, force: true }));
      const file = path.join(folder, `example-${index + 1}.test.mjs`);
      writeFileSync(file, example.replaceAll("../../orbit-testkit/", `${pathToFileURL(KIT).href}/`));
      const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
      const { stdout } = await run(process.execPath, ["--test", "--test-reporter=tap", file], { env });
      assert.match(stdout, /^# pass 1$/m);
    });
  }
});
