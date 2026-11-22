import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { STRINGS } = loadPlugin(["STRINGS"]);

test("every interface text of Orbit Cards has its Chinese and its English version", () => {
  assert.deepEqual(Object.keys(STRINGS.zh).sort(), Object.keys(STRINGS.en).sort());
  for (const key of Object.keys(STRINGS.en)) assert.equal(typeof STRINGS.zh[key], typeof STRINGS.en[key], key);
});
