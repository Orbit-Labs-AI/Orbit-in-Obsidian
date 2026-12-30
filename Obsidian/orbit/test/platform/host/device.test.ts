import { strict as assert } from "node:assert";
import { test } from "node:test";
import { device, hash, random, person, logKeys } from "../../../src/platform/host/device.ts";
import { changePerson, currentOf, loadRoster, profileFor } from "../../../src/platform/host/people.ts";
import { register } from "../../../src/platform/host/location.ts";
import { createSecrets } from "../../../src/platform/services/secrets.ts";
import { memoryProfile } from "./profile.ts";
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

test("Windows, Mac, iPhone and iPad storage paths keep the author, key and secret across a restart; clearing secrets leaves the key intact", { tags: ["store.device-id", "identity.devices", "config.no-secrets"] }, async () => {
  for (const place of [
    { folder: "C:\\Users\\Me\\Notes", number: "1:2:3" },
    { folder: "/Users/me/Notes", number: "4:5:6" },
    { folder: "iphone-vault" },
    { folder: "ipad-vault" },
  ]) {
    const profile = memoryProfile(), signal = new AbortController().signal;
    const secure = new Map<string, string>();
    const secrets = () => createSecrets({
      getSecret: id => secure.get(id) ?? null,
      setSecret: (id, value) => secure.set(id, value),
    });
    const open = async (devices: string[]) => register(profile("folders"), place, devices, signal, async () => "saved");
    const start = await open([]);
    const first = await changePerson(profile(start.image), { kind: "fresh" });
    await start.remember(first.device.id);
    await start.written("log/" + first.device.id + "/entry.jsonl", "saved");
    const name = "account/" + first.device.id;
    await secrets().set(name, "local test value");
    const reopened = await open([first.device.id]);
    const local = profile(reopened.image), me = await loadRoster(local);
    assert.equal(me?.roster.present, first.roster.present);
    assert.equal(me?.roster.list.length, 1);
    const again = await device(local);
    assert.equal(again.id, first.device.id);
    assert.equal(again.key, first.device.key);
    assert.ok(again.key);
    assert.equal((await again.sign("identity", "restart")).key, first.device.key);
    assert.equal(await secrets().get("account/" + again.id), "local test value");
    secure.clear();
    assert.equal(await secrets().get(name), undefined);
    assert.equal((await device(local)).key, again.key);
  }
});

test("desktop moves on one volume keep the image; a new path and inode require confirmation", { tags: ["store.device-id"] }, async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string, number: string) => register(registry, { folder, number }, ["dev"], signal);
  const first = await open("old", "vol:1");
  await first.remember("dev");
  assert.equal((await open("renamed", "vol:1")).image, first.image);
  const replacement = await open("renamed", "vol:2");
  assert.notEqual(replacement.image, first.image);
  assert.equal(replacement.offer?.from, "renamed");
  const copy = await open("copy", "vol:3");
  assert.notEqual(copy.image, first.image);
  assert.equal(copy.offer?.from, "renamed");
  assert.equal((await open("copy", "vol:3")).offer?.from, "renamed");
  assert.equal((await open("renamed", "vol:2")).image, replacement.image);
});

test("reusing a device and inode with a newer birth time prompts while legacy dev:ino entries keep working", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string, number: string) => register(registry, { folder, number }, ["dev"], signal);
  const legacy = await open("/vault", "2049:100");
  await legacy.remember("dev");
  const upgraded = await open("/vault", "2049:100:1000");
  assert.equal(upgraded.image, legacy.image);
  assert.equal(upgraded.offer, undefined);
  const restored = await open("/vault", "2049:100:2000");
  assert.notEqual(restored.image, legacy.image);
  assert.equal(restored.offer?.samePath, true);
  assert.equal(restored.offer?.from, "/vault");
  assert.equal(await restored.offer!.accept(), true);
  const accepted = await open("/vault", "2049:100:2000");
  assert.equal(accepted.image, legacy.image);
  assert.equal(accepted.offer, undefined);
  const declined = await open("/vault", "2049:100:3000");
  assert.equal(declined.offer?.samePath, true);
  await declined.offer!.decline();
  assert.equal((await open("/vault", "2049:100:3000")).image, declined.image);
  assert.equal((await open("/vault", "2049:100:3000")).offer, undefined);
  const legacyOther = await register(registry, { folder: "/other", number: "2049:200" }, [], signal);
  const exactOther = await register(registry, { folder: "/other-new", number: "2049:200:5000" }, [], signal);
  assert.equal(exactOther.image, legacyOther.image);
  const another = await open("/vault", "2049:100");
  assert.notEqual(another.image, legacy.image);
  assert.notEqual(another.image, declined.image);
  const seeded = projection();
  await seeded.write(new Map([["locations", [
    { folder: "/legacy", number: "2049:300", image: "legacy-img", device: "dev" },
    { folder: "/exact", number: "2049:300:9000", image: "exact-img", device: "dev" },
  ]]]));
  assert.equal((await register(seeded, { folder: "/exact", number: "2049:300:9000" }, ["dev"], signal)).image, "exact-img");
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

test("a move from computer to phone releases the original inode as well as its path", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const old = { folder: "/vault", number: "vol:1" };
  const first = await register(registry, old, [], signal);
  await first.remember("dev");
  const phone = await register(registry, { folder: "appId" }, ["dev"], signal);
  assert.ok(await phone.offer?.accept());
  const back = await register(registry, old, ["dev"], signal);
  assert.notEqual(back.image, first.image);
  assert.equal(back.movedTo, "appId");
});

test("a desktop path without a usable file number only reuses the image with a matching log", async () => {
  const registry = projection(), signal = new AbortController().signal, spot = { folder: "/vault", number: "" };
  const first = await register(registry, spot, [], signal);
  await first.remember("dev");
  await first.written("log/dev/group.jsonl", "our act");
  const known = await register(registry, spot, ["dev"], signal, async () => "our act");
  assert.equal(known.image, first.image);
  const other = await register(registry, spot, ["dev"], signal, async () => "different act");
  assert.notEqual(other.image, first.image);
  assert.equal(other.offer?.from, spot.folder);
  assert.notEqual((await register(registry, spot, [], signal)).image, first.image);
});

test("a new session can answer a pending move but an empty phone vault is never asked", async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (folder: string, devices: string[]) => register(registry, { folder }, devices, signal);
  const first = await open("phone", []);
  await first.remember("old");
  assert.equal((await open("phone", [])).offer, undefined);
  const copy = await open("copy", ["old"]);
  assert.equal(copy.offer?.from, "phone");
  await copy.remember("copy-id");
  const again = await open("copy", ["old"]);
  assert.equal(again.offer?.from, "phone");
  await again.offer!.decline();
  assert.equal((await open("copy", ["old"])).offer, undefined);
});

test("a pending restore warns in both languages about drafts written since the move", { tags: ["identity.devices"] }, async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (number: string) => register(registry, { folder: "/vault", number }, ["original", "recent"], signal);
  await (await open("vol:1")).remember("original");
  const pending = await open("vol:2");
  await pending.remember("recent");
  const again = await open("vol:2");
  assert.equal(again.image, pending.image);
  assert.equal(again.offer?.device, "original");
  assert.match(again.offer!.question.en, /drafts and device settings.*since.*unavailable/i);
  assert.match(again.offer!.question.zh, /草稿和设备设置.*无法/);
});

test("a new vault can itself be restored without reviving the earlier declined device", { tags: ["identity.devices"] }, async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (number: string) => register(registry, { folder: "/vault", number }, ["first", "second"], signal);
  await (await open("vol:1")).remember("first");
  const next = await open("vol:2");
  await next.remember("second");
  await next.offer!.decline();
  assert.equal((await open("vol:2")).offer, undefined);
  const restored = await open("vol:3");
  assert.equal(restored.offer?.device, "second");
  assert.equal(await restored.offer!.accept(), true);
  assert.equal((await open("vol:3")).image, next.image);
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

test("the profile learns the new device before reopening after a copied writer", { tags: ["store.device-id"] }, async () => {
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

for (const why of ["copied", "removed", "person"] as const) {
  test(`no old signature escapes during or after renewal (${why}); the new key, device and author commit together`, { tags: ["identity.trust"] }, async () => {
    const here = projection(), before = await person(here, "", "en");
    await here.write(new Map([["draft/note", "unfinished"]]));
    const writes: string[][] = [];
    const host = await device({
      ...here,
      async write(put) { writes.push([...put.keys()].sort()); await here.write(put); },
    });
    const { id, key } = host;
    const signer = logKeys(host, before.id)!;
    const started = host.sign("identity", "before");
    const renewing = host.renew(why);
    await Promise.all([
      assert.rejects(started),
      assert.rejects(signer.sign("orbit/log/1\nline")),
      assert.rejects(host.sign("delivery", "during")),
      assert.rejects(host.renew("removed")),
      renewing,
    ]);
    await assert.rejects(signer.sign("orbit/log/1\nline"));
    const after = await device(here);
    assert.notEqual(after.id, id);
    assert.notEqual(after.key, key);
    assert.equal((await after.sign("identity", "after")).key, after.key);
    assert.equal((await person(here, "", "en")).id === before.id, why !== "person");
    assert.deepEqual(writes, [["device"], why === "person" ? ["device", "person"] : ["device"]]);
    assert.equal((await here.read(["draft/note"])).get("draft/note"), "unfinished");
  });
}

test("only an explicit same-author renewal links to exactly one prior public key, including after a restart", { tags: ["identity.trust"] }, async () => {
  const here = projection();
  let current = await device(here);
  assert.equal(current.previous, undefined);
  for (const why of ["removed", "removed", "copied", "removed", "person", "removed", "team"] as const) {
    const expected = why === "removed" ? current.key : undefined;
    await current.renew(why);
    assert.equal(current.previous, expected);
    current = await device(here);
    assert.equal(current.previous, expected);
  }
});

test("a crash on either side of a change of author keeps each profile's keys and drafts separate, including on return", { tags: ["identity.devices", "identity.trust"] }, async () => {
  const area = memoryProfile(), root = area("vault");
  const init = await changePerson(root, { kind: "fresh" });
  const firstId = init.roster.present;
  const view = async () => {
    const roster = (await loadRoster(root))!.roster;
    const current = currentOf(roster);
    const account = await profileFor(root, roster);
    const local = account.prefix ? area("vault/" + account.prefix.slice(0, -1)) : root;
    return { id: current.id, account, local, roster };
  };
  const a = await view(), first = await device(a.local);
  await a.local.write(new Map([["draft", "A"]]));
  for (const words of ["A", "B"]) {
    const { local, id } = await view(), old = await device(local);
    await local.write(new Map([["draft", words]]));
    for (const exit of ["before", "after"]) {
      const cut: Local = {
        ...root,
        async write(put, remove) {
          if (exit === "after") await root.write(put, remove);
          throw new Error("exit");
        },
      };
      const changing = await device(local, undefined, { root: cut });
      await assert.rejects(changing.renew("person"), /exit/);
      const fresh = await view(), record = await fresh.local.read(["device", "draft"]);
      assert.ok(record.has("device"), "the selected profile already has its key before it reopens");
      const current = await device(fresh.local);
      assert.equal(current.key === old.key, exit === "before");
      assert.equal(current.previous, undefined);
      assert.equal(fresh.id === id, exit === "before");
      assert.equal(record.get("draft"), exit === "before" ? words : undefined);
      const retired = (await local.read(["device"])).get("device") as { id?: string; key?: string; privateKey?: unknown; retired?: boolean } | undefined;
      if (exit === "after") {
        assert.equal(retired?.retired, true);
        assert.equal(retired?.key, old.key);
        assert.equal(retired?.privateKey, undefined);
      } else {
        assert.equal(retired?.retired, undefined);
      }
    }
  }
  await changePerson(root, { kind: "existing", id: firstId });
  const back = await view(), replacement = await device(back.local);
  assert.equal((await back.local.read(["draft"])).get("draft"), "A");
  assert.notEqual(replacement.key, first.key);
  assert.equal(replacement.previous, undefined);
  assert.ok(replacement.former?.some(f => f.key === first.key && f.id === first.id));
  assert.ok(replacement.former!.every(f => f.held === undefined), "after a change of person a key counts for the name only");
  assert.equal((await replacement.sign("identity", "back")).key, replacement.key);
  await changePerson(root, { kind: "signIn", name: "alice" });
  const claimed = await view();
  assert.equal((await claimed.local.read(["draft"])).get("draft"), "A");
  await changePerson(root, { kind: "signIn", name: "someone-else" });
  const stranger = await view();
  assert.equal((await stranger.local.read(["draft"])).has("draft"), false);
});

test("a copied device cannot resume signing or silently lose signing support after a failed rotation", { tags: ["identity.trust"] }, async () => {
  const here = projection();
  let full = false;
  const host = await device({
    ...here,
    async write(put) {
      if (full && (put.get("device") as { key: string | null }).key) throw new DOMException("cannot store this key", "DataCloneError");
      await here.write(put);
    },
  });
  const old = host.key;
  full = true;
  await assert.rejects(host.renew("copied"), { name: "DataCloneError" });
  await assert.rejects(host.sign("delivery", "old address"));
  assert.equal((await device(here)).key, old);
  full = false;
  await host.renew("copied");
  assert.notEqual((await host.sign("delivery", "new address")).key, old);
});

test("a failed person renewal leaves the old device, key and person; losing the callback leaves all three new", { tags: ["identity.trust"] }, async () => {
  const here = projection(), before = await person(here, "", "en");
  const original = await device(here);
  const failed = await device({ ...here, async write() { throw new Error("disk"); } });
  await assert.rejects(failed.renew("person"), /disk/);
  assert.equal((await device(here)).id, original.id);
  assert.equal((await device(here)).key, original.key);
  assert.equal((await person(here, "", "en")).id, before.id);
  const closing = await device(here, async () => { throw new Error("exit"); });
  await assert.rejects(closing.renew("person"), /exit/);
  assert.notEqual((await device(here)).id, original.id);
  assert.notEqual((await device(here)).key, original.key);
  assert.notEqual((await person(here, "", "en")).id, before.id);
});

test("device keys survive structured clone, stay private and sign only the named purpose", { tags: ["store.device-id"] }, async () => {
  const data = new Map<string, unknown>();
  const local: Local = {
    async read(keys) { return new Map(keys.map(key => [key, structuredClone(data.get(key))])); },
    async keys() { return [...data.keys()]; },
    async write(values) { for (const [key, value] of values) data.set(key, structuredClone(value)); },
  };
  const first = await device(local), again = await device(local);
  const privateKey = (data.get("device") as { privateKey: CryptoKey }).privateKey;
  assert.equal(privateKey.extractable, false);
  await assert.rejects(crypto.subtle.exportKey("pkcs8", privateKey), { name: "InvalidAccessError" });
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
