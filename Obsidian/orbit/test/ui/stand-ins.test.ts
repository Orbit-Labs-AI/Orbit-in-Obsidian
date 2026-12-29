import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../src/kernel/index.ts";
import { StandInRegistry } from "../../src/ui/stand-ins.ts";

test("StandInRegistry refuses words, picks the first provider, notifies on again/end, and isolates faults", { tags: ["card.show"] }, () => {
  const errors: unknown[] = [];
  const reg = new StandInRegistry(error => errors.push(error));
  assert.equal(reg.hasAny, false);

  assert.throws(
    () => reg.register({ where: "words", of: () => null }),
    (err: unknown) => err instanceof Refusal && err.reason === "unsupported",
  );

  let ticks = 0;
  const stopWatch = reg.watch(() => { ticks += 1; });

  const broken = reg.register({ where: "line", of: () => { throw new Error("boom"); } });
  const first = reg.register({ where: "line", of: link => link.to.endsWith("/a") ? { key: "a", draw: () => () => null } : null });
  const second = reg.register({ where: "line", of: () => ({ key: "b", draw: () => () => null }) });
  assert.equal(reg.hasAny, true);
  assert.equal(ticks, 3);

  const linkA = { to: "https://example.com/a", isNote: false, title: "card", label: null };
  const linkB = { to: "https://example.com/b", isNote: false, title: "card", label: null };
  assert.equal(reg.resolve(linkA, { path: "N.md", in: "editor" })?.key, "a");
  assert.equal(errors.length, 1);
  assert.equal(reg.resolve(linkB, { path: "N.md", in: "editor" })?.key, "b");

  first.again();
  assert.equal(ticks, 4);
  first.end();
  first.end();
  first.again();
  assert.equal(ticks, 5);
  assert.equal(reg.resolve(linkA, { path: "N.md", in: "editor" })?.key, "b");

  broken.end();
  second.end();
  assert.equal(reg.hasAny, false);
  stopWatch();
});
