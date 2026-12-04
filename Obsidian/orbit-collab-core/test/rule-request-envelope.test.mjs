import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ROUTERS } from "./helpers/bridge-reference.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENVELOPE = Object.freeze(["operation"]);

test("No request declares a parameter with the name of an envelope key, which the router takes out before the request reaches its handler.", () => {
  const problems = [];
  for (const router of ROUTERS) {
    const lists = Object.entries(require(path.join(root, router.module))[router.name]);
    const leading = lists.length > 0 && lists.every(([, list]) => list[0] === "operation");
    for (const [operation, list] of lists) {
      for (const key of leading ? list.slice(1) : list) if (ENVELOPE.includes(key)) problems.push(router.id + ": " + operation + " declares " + key);
    }
  }
  assert.deepEqual(problems, []);
});
