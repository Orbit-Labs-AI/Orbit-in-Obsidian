import test from "node:test";
import assert from "node:assert/strict";
import { proveShippedJavaScript } from "../build/ascii.mjs";

test("when acorn cannot be loaded the shipped proof still runs an independent parser, V8, beside the tokens", () => {
  const proof = proveShippedJavaScript("const a = 1;\n", "const a = 1;\n", { acorn: null });
  assert.equal(proof.ok, true);
  assert.deepEqual(proof.checks, ["tokens", "v8"]);
});

test("an output that V8 cannot compile inside the bundle's module wrapper is refused with V8's reason", () => {
  const proof = proveShippedJavaScript("const a = 1;\n", "const a = 1;\nconst a = 2;\n", { acorn: null });
  assert.equal(proof.ok, false);
  assert.ok(proof.problems.some(problem => /^V8 rejects the output: .*a/.test(problem)), proof.problems.join("; "));
});

test("a module that V8 already refuses as written is reported as unprovable, never as proven", () => {
  const proof = proveShippedJavaScript("const = 1;\n", "const = 1;\n", { acorn: null });
  assert.equal(proof.ok, false);
  assert.ok(proof.problems.some(problem => problem.startsWith("V8 rejects the module as written too")), proof.problems.join("; "));
});
