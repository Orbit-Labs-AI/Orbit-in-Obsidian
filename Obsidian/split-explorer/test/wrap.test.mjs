import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { wrapMethod } = loadPlugin(["wrapMethod"]);

class View {
  name() {
    return "view";
  }
}

test("a wrapper sees the original and its uninstaller restores it", () => {
  const proto = View.prototype;
  const original = proto.name;
  const unwrap = wrapMethod(proto, "name", (previous) => function () {
    return `wrapped ${previous.call(this)}`;
  });
  assert.equal(new View().name(), "wrapped view");
  unwrap();
  assert.equal(proto.name, original);
  assert.equal(new View().name(), "view");
});

test("a method inherited from the prototype is restored by deleting the own copy", () => {
  const instance = new View();
  const unwrap = wrapMethod(instance, "name", (previous) => function () {
    return previous.call(this).toUpperCase();
  });
  assert.equal(instance.name(), "VIEW");
  unwrap();
  assert.equal(Object.hasOwn(instance, "name"), false);
  assert.equal(instance.name(), "view");
});

test("uninstalling under someone else's wrapper keeps theirs and passes through ours", () => {
  const instance = new View();
  const unwrapOurs = wrapMethod(instance, "name", (previous) => function () {
    return `ours ${previous.call(this)}`;
  });
  const theirs = instance.name;
  instance.name = function () {
    return `theirs ${theirs.call(this)}`;
  };
  unwrapOurs();
  assert.equal(instance.name(), "theirs view");
});
