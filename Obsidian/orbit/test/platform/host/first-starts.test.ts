import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { owner, type Owner } from "../../../src/platform/host/owner.ts";
import { collection } from "../../../src/kernel/store/record.ts";
import { text } from "../../../src/kernel/store/schema.ts";
import { open as openStore } from "../../kernel/store/adapter.ts";
import { turn } from "../../kernel/store/disk.ts";
import { register } from "../../../src/platform/host/location.ts";
import { projection } from "../../../src/platform/host/storage.ts";

test("a phone that has only read or drafted keeps its device and drafts at the next start", { tags: ["store.device-id", "store.drafts"] }, async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (devices: string[]) => register(registry, { folder: "app-id" }, devices, signal);
  const first = await open(["a-colleague"]);
  await first.remember("this-phone");
  const next = await open(["a-colleague"]);
  assert.equal(next.image, first.image);
  assert.equal(next.offer, undefined);
});

function profile(t: TestContext, blocked: boolean) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const record = { folder: "test-vault", image: "held-image" };
  let closed = 0;
  const db = {
    close() { closed++; },
    transaction() {
      const records = { getAll: () => {
        const answer = { result: [[record]], onsuccess() {} };
        queueMicrotask(() => answer.onsuccess());
        return answer;
      } };
      const tx = { objectStore: () => records, oncomplete() {} };
      queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
      return tx;
    },
  };
  const request = { result: db, onsuccess() {}, onblocked() {} };
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() {
    queueMicrotask(() => blocked ? request.onblocked() : request.onsuccess());
    return request;
  } } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  });
  return { closed: () => closed, open: () => request.onsuccess() };
}

for (const blocked of [true, false]) test((blocked ? "a blocked local database" : "a suspended window holding the image") + " cannot keep startup waiting or acquire a late writer", { tags: ["store.device-id", "store.drafts"] }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const db = profile(t, blocked), stop = new AbortController(), notices: string[] = [];
  const place = { folder: "test-vault", files: {
    keeps: "app" as const, async list() { return []; }, async read() { return undefined; },
    async write() { assert.fail(); }, async remove() { assert.fail(); },
  } };
  const check = async () => {
    let opened: Owner | undefined;
    const starting = owner(place, stop.signal, words => notices.push(words.en)).then(value => { opened = value; });
    try {
      await turn();
      assert.equal(!!opened, false);
      t.mock.timers.tick(3_000);
      await turn();
      assert.ok(opened, "still waiting after three seconds");
      assert.equal(opened.writable(), false);
      await assert.rejects(opened.local.write(new Map([["kernel/device.drafts", "not saved"]])));
      assert.match(notices.join(" "), /read.only/i);
      if (blocked) db.open();
      assert.equal(db.closed(), 1);
    } finally {
      stop.abort();
      await starting.catch(error => assert.equal(error.name, "AbortError"));
      await opened?.close();
    }
  };
  if (blocked) await check();
  else await navigator.locks.request("orbit:image:held-image", check);
  await turn();
  const locks = await navigator.locks.query();
  assert.deepEqual([...locks.pending ?? [], ...locks.held ?? []].filter(lock => lock.name === "orbit:image:held-image"), []);
});

test("a bounded device cache evicts its oldest row and can be repopulated after losing the local image without sharing it", { tags: ["store.device-caches"] }, async () => {
  const cache = collection({ id: "notes.cache", feature: "notes.preview", key: { id: text(80) }, fields: { title: text(80) }, place: "device", most: 2 });
  const fill = async (device: Awaited<ReturnType<typeof openStore>>) => {
    await device.store.load(cache);
    for (const task of device.tasks()) {
      const change = device.store.table(cache).change(task.id, { title: task.title }, true);
      await device.store.commit({ by: { person: device.person }, op: "notes.preview", via: "window", do: [change] });
    }
    return [...device.store.lookUp.all(cache)].map(row => row.title);
  };
  const first = await openStore(5);
  for (const title of ["one", "two", "three"]) await first.create(title);
  const logs = first.files();
  assert.deepEqual(await fill(first), ["two", "three"]);
  assert.deepEqual(first.files(), logs);
  const next = await openStore(6, { disk: first.disk.fork() });
  await next.store.load(cache);
  assert.equal([...next.store.lookUp.all(cache)].length, 0);
  assert.deepEqual(await fill(next), ["two", "three"]);
  assert.deepEqual(next.files(), logs);
});
