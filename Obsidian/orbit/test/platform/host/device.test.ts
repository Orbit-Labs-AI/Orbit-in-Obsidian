import { strict as assert } from "node:assert";
import { test } from "node:test";
import { device, hash, random, person } from "../../../src/platform/host/device.ts";
import { choose, type Location } from "../../../src/platform/host/location.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { type Local } from "../../../src/platform/host/local.ts";

test("the vault's local author survives restarts and name changes, never coming from another vault", async () => {
  const here = projection();
  const first = await person(here, "  乔 ", "zh");
  assert.equal(first.name, "乔");
  assert.equal((await person(here, "Other", "en")).id, first.id);
  assert.equal((await person(here, "Other", "en")).name, "Other");
  const other = await person(projection(), "", "en");
  assert.equal(other.name, "Me");
  assert.notEqual(first.id, other.id);
  assert.equal((await person(projection(), undefined, "zh")).name, "我");
});

test("only a move can keep a desktop device and its drafts; a copy cannot", async () => {
  const previous: Location = { folder: "/old", image: "first", retired: [] };
  const moved = await choose([previous], "/new", async () => false);
  assert.equal(moved.image, previous.image);
  const copy = await choose([previous], "/new", async () => true);
  assert.notEqual(copy.image, previous.image);
  const twoMissing = await choose([previous, copy], "/third", async () => false);
  assert.ok(![previous.image, copy.image].includes(twoMissing.image));
});

test("after a phone move the old folder cannot borrow its identity back", async () => {
  const previous: Location = { folder: "one", image: "first", retired: [] };
  const moved = await choose([previous], "two");
  assert.equal(moved.image, previous.image);
  const copy = await choose([moved], "one");
  assert.notEqual(copy.image, previous.image);
  assert.equal((await choose([moved, copy], "two")).image, previous.image);
});

test("device keys survive structured clone, stay private and sign only the named purpose", async () => {
  const data = new Map<string, unknown>();
  const local: Local = {
    async read(keys) { return new Map(keys.map(key => [key, structuredClone(data.get(key))])); },
    async keys() { return [...data.keys()]; },
    async write(values) { for (const [key, value] of values) data.set(key, structuredClone(value)); },
  };
  const first = await device(local), again = await device(local);
  assert.equal(first.id, again.id);
  assert.equal(first.key, again.key);
  assert.match(first.id, /^[a-z0-9-]{1,40}$/);
  assert.ok(first.key);
  const signed = await again.sign("invitation", "乔");
  const key = await crypto.subtle.importKey("raw", Buffer.from(first.key, "base64url"), "Ed25519", false, ["verify"]);
  const verify = (what: string) => crypto.subtle.verify("Ed25519", key, Buffer.from(signed.signature, "base64url"), Buffer.from(what));
  assert.ok(await verify("orbit/invitation/1\n乔"));
  assert.ok(!await verify("orbit/act/1\n乔"));
  await assert.rejects(again.sign("bad\npurpose", "乔"));
  await again.renew("person");
  assert.notEqual(again.id, first.id);
  assert.notEqual(again.key, first.key);
  assert.equal((await device(local)).id, again.id);
  assert.match(random(12), /^[a-z0-9]{12}$/);
  assert.equal(await hash("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
