import assert from "node:assert/strict";
import { test } from "node:test";
import type { Unsent } from "../../../src/ui/frame.ts";
import { sessionHost } from "../../../src/ui/shell/session-host.ts";
import { keepWords } from "../../../src/ui/unsent.ts";
import { domHost } from "../dom-host.ts";

test("words typed in a session are kept by the editor that starts after it", { tags: ["editor.composer"] }, async t => {
  const env = domHost(), wrote: string[] = [];
  t.after(env.dispose);
  let unsent: Unsent | undefined;
  const base = Object.defineProperty({ ...env.host }, "unsent", { get: () => unsent, enumerable: true, configurable: true });
  const host = sessionHost(base, env.host.life.child(), () => "person:ada");
  unsent = { read: () => undefined, write: async (_, words) => { wrote.push(words!.text); } };
  assert.equal(keepWords(host, ["proof", "field"]).write("draft:plain", { values: { value: "Kept" }, since: { value: "" }, sent: {} }), true);
  assert.deepEqual(wrote, ["Kept"]);
  assert.equal(host.home.host, host);
});

test("a session keeps drafts and recent choices for its person alone", { tags: ["editor.composer"] }, t => {
  const env = domHost();
  t.after(env.dispose);
  let person: string | null = null;
  const host = sessionHost(env.host, env.host.life.child(), () => person);
  host.keep.write("draft:a", 1);
  person = "person:ada";
  assert.equal(host.keep.read("draft:a"), null);
  host.keep.write("draft:a", 2);
  host.keep.write("width", 3);
  assert.deepEqual([env.host.keep.read("draft:a"), env.host.keep.read("draft:person%3Aada:a"), env.host.keep.read("width")], [1, 2, 3]);
});
