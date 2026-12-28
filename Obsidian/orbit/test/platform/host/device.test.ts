import { strict as assert } from "node:assert";
import { test } from "node:test";
import { device, hash, random, person } from "../../../src/platform/host/device.ts";
import { register } from "../../../src/platform/host/location.ts";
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

test("desktop moves on one volume keep the image; a new path and inode require confirmation", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string, number: string) => register(registry, { folder, number }, ["dev"], signal);
  const first = await open("old", "vol:1");
  await first.remember("dev");
  assert.equal((await open("renamed", "vol:1")).image, first.image);
  assert.equal((await open("renamed", "vol:2")).image, first.image);
  const copy = await open("copy", "vol:3");
  assert.notEqual(copy.image, first.image);
  assert.equal(copy.offer?.from, "renamed");
  assert.equal((await open("copy", "vol:3")).offer, undefined);
  assert.equal((await open("renamed", "vol:2")).image, first.image);
});

test("after a confirmed phone move the old folder opens as a new device and is told where its drafts went", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string) => register(registry, { folder }, ["dev"], signal);
  const first = await open("one");
  await first.remember("dev");
  const copy = await open("two");
  assert.notEqual(copy.image, first.image);
  assert.ok(await copy.offer?.accept());
  assert.equal((await open("two")).image, first.image);
  const back = await open("one");
  assert.notEqual(back.image, first.image);
  assert.equal(back.movedTo, "two");
  assert.equal(back.offer, undefined);
  assert.equal((await open("one")).movedTo, undefined);
});

test("a second vault cannot take over a running device or use a stale confirmation", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string) => register(registry, { folder }, ["dev"], signal);
  const first = await open("one");
  await first.remember("dev");
  const second = await open("two"), third = await open("three");
  await navigator.locks.request("orbit:image:" + first.image, async () => { assert.equal(await second.offer?.accept(), false); });
  assert.equal(await third.offer?.accept(), true);
  assert.equal(await second.offer?.accept(), false);
});

test("the profile learns the new device before reopening after a copied writer", async () => {
  const local = projection(), reported: string[] = [];
  const first = await device(local, async (id, why) => {
    assert.equal((await device(local)).id, id);
    reported.push(why + ":" + id);
  });
  const previous = first.id;
  await first.renew("copied");
  assert.notEqual(first.id, previous);
  assert.deepEqual(reported, ["copied:" + first.id]);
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
