import { describe, it } from "node:test";
import assert from "node:assert/strict";
import util from "node:util";

import { COMPARED_LINES_LIMIT, firstDifference, guardComparisons, isTooLargeToPrint, oneLine } from "../comparisons.mjs";
import { PRINTED_LENGTH_LIMIT, describeElement, printsAs } from "../print.mjs";

const messageOf = work => {
  try {
    work();
  } catch (error) {
    return error;
  }
  return null;
};

function linkedDocument(size) {
  class Node {
    constructor(name, parent) {
      Object.assign(this, { nodeType: 1, localName: name, parentNode: parent, childNodes: [], ownerDocument: null });
    }
  }
  const body = new Node("body", null);
  for (let index = 0; index < size; index += 1) {
    const child = new Node("div", body);
    child.className = `row-${index}`;
    child.ownerDocument = body;
    child.siblings = body.childNodes;
    body.childNodes.push(child);
  }
  return body;
}

describe("comparisons that cannot print a whole document", () => {
  it("two different elements of a large linked document fail at once with one short message", () => {
    const [first, second] = linkedDocument(400).childNodes;
    for (const compare of [() => assert.equal(first, second), () => assert.deepEqual([first], [second]), () => assert.strictEqual(first, second, "the row that holds the focus")]) {
      const error = messageOf(compare);
      assert.ok(error instanceof assert.AssertionError);
      assert.ok(error.message.length < 1200, `${error.message.length} characters`);
      assert.match(error.message, /too large to print/);
      assert.equal(typeof error.actual, "string");
    }
    assert.match(messageOf(() => assert.strictEqual(first, second, "the row that holds the focus")).message, /^the row that holds the focus\n/);
  });

  it("a comparison that must differ and does not is short too", () => {
    const [first] = linkedDocument(400).childNodes;
    assert.ok(messageOf(() => assert.notEqual(first, first)).message.length < 1200);
    assert.ok(messageOf(() => assert.notDeepEqual(first, first)).message.length < 1200);
  });

  it("names the first difference of two large values and where it is", () => {
    const rows = Array.from({ length: 6000 }, (_, index) => ({ id: index, title: `Task ${index}` }));
    const changed = rows.map(row => ({ ...row }));
    changed[4321].title = "Another";
    assert.match(messageOf(() => assert.deepEqual(changed, rows)).message, /first difference at \[4321\]\.title: "Another" instead of "Task 4321"/);
    assert.match(messageOf(() => assert.deepEqual(rows.slice(1), rows)).message, /length \(5999 instead of 6000\), first at \[0\]/);
  });

  it("names the first line in which two long texts differ, without computing their whole difference", () => {
    const lines = Array.from({ length: COMPARED_LINES_LIMIT }, (_, index) => `line ${index}`);
    const other = [...lines];
    other[1500] = "changed";
    assert.match(messageOf(() => assert.equal(other.join("\n"), lines.join("\n"))).message, /the text, line 1501: "changed" instead of "line 1500"/);
  });

  it("passes and fails exactly as Node's own checks do, and leaves the message of small values as it is", () => {
    const small = [[1, 1], [1, 2], ["a", "a"], [Number.NaN, Number.NaN], [0, -0], [null, undefined], [[1, { a: 2 }], [1, { a: 2 }]], [{ a: 1 }, { a: "1" }], [new Map([[1, 2]]), new Map([[1, 3]])], [new Date(1), new Date(1)]];
    const plain = {};
    for (const [actual, expected] of small) {
      for (const [name, holds] of [["equal", Object.is(actual, expected)], ["notEqual", !Object.is(actual, expected)], ["deepEqual", util.isDeepStrictEqual(actual, expected)], ["notDeepEqual", !util.isDeepStrictEqual(actual, expected)]]) {
        assert.ok((messageOf(() => assert[name](actual, expected)) === null) === holds, `${name}(${oneLine(actual)}, ${oneLine(expected)})`);
      }
    }
    assert.equal(guardComparisons(), false, "the guard is installed once");
    const error = messageOf(() => assert.equal(1, 2));
    assert.deepEqual([error.actual, error.expected, error.operator, error.code], [1, 2, "strictEqual", "ERR_ASSERTION"]);
    assert.match(error.message, /1 !== 2/);
    assert.match(messageOf(() => assert.deepEqual(plain, { a: 1 })).message, /a: 1/);
    assert.throws(() => assert.equal(1), { code: "ERR_MISSING_ARGS" });
    assert.throws(() => assert.equal(1, 2, new TypeError("mine")), TypeError);
  });

  it("points at the line of the test, not at the guard", () => {
    const stack = messageOf(() => assert.equal(1, 2)).stack.split("\n").filter(line => line.trim().startsWith("at "));
    assert.match(stack[0], /comparisons\.test\.mjs/);
  });

  it("measures what printing would cost, not what the value weighs: shared parts count each time, circles once", () => {
    let shared = { leaf: 1 };
    for (let depth = 0; depth < 14; depth += 1) shared = { left: shared, right: shared };
    assert.equal(isTooLargeToPrint(shared), true);
    const circle = { name: "circle" };
    circle.self = circle;
    assert.equal(isTooLargeToPrint(circle), false);
    assert.equal(isTooLargeToPrint(Buffer.alloc(100_000)), true);
    assert.equal(firstDifference(circle, circle), null);
  });
});

describe("stand-ins that print themselves in one line", () => {
  it("an element shows its tag, ID, classes and first text, whatever hangs below it", () => {
    const body = linkedDocument(300);
    const [row] = body.childNodes;
    row.childNodes.push({ nodeType: 3, data: "Ship the release to every member" });
    printsAs(Object.getPrototypeOf(row), describeElement);
    assert.equal(util.inspect(row), "<div.row-0 \"Ship the release to ever...\">");
    assert.equal(util.inspect(body), "<body>");
    assert.equal(util.inspect([row], { depth: 0 }).split("\n").length, 1);
  });

  it("stays one short line when the text is long, has line breaks or cannot be made", () => {
    const long = printsAs({}, () => `first\n${"x".repeat(500)}`);
    assert.ok(util.inspect(long).length <= PRINTED_LENGTH_LIMIT && !util.inspect(long).includes("\n"));
    assert.match(util.inspect(printsAs({}, () => { throw new Error("no name"); })), /cannot describe itself: no name/);
    assert.equal(util.inspect(printsAs({}, "vault of bob")), "vault of bob");
  });

  it("adds nothing that a comparison or a loop over the stand-in could see", () => {
    const plain = printsAs({ a: 1 }, "x");
    assert.deepEqual(Object.keys(plain), ["a"]);
    assert.deepEqual(plain, { a: 1 });
  });
});
