"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createSandbox } = require("../../orbit-testkit/loader.cjs");
const { cases } = require("./properties-golden.json");

test("the canonical front matter writer matches the golden cases shared with TeamHub", () => {
  const properties = createSandbox({}).source("orbit-collab-core/properties.js");
  assert.ok(cases.length >= 20);
  for (const { name, options, input, output, report } of cases) {
    const { text, changed, kind, changes, missing, kept, refused } = properties.plan(input, options);
    assert.equal(text, output, name);
    assert.deepEqual({ changed, kind, changes, missing, kept, refused }, report, name);
    assert.equal(properties.plan(text, options).changed, false, name + ": a second pass changes nothing");
    if (!report.refused && changed) assert.ok(output.endsWith(input.slice(properties.span(input)?.to ?? 0)), name + ": the body is untouched");
  }
});
