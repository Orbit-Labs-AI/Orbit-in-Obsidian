import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import { collection, contract, implement, key, operation, Orbit, shape, text, writes, type Screen } from "../../../src/kernel/index.ts";
import { drawIdentityPage } from "../../../src/modules/identity/view.ts";
import { trustDevice, listDevices } from "../../../src/contracts/identity.ts";
import { Life, type Host } from "../../../src/ui/index.ts";
import type { Win } from "../../../src/ui/life.ts";
import type { Ground } from "../../../src/ui/component.ts";
import { fakeKeep, fakeFrame } from "../../ui/fakes.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { meet, Seat } from "./seats.ts";

const localNotes = collection({
  id: "proof.notes",
  feature: "identity.devices",
  key: { id: key("note") },
  fields: { title: text(80) },
  shownAs: "title",
});
const saveNote = operation({
  id: "proof.save",
  feature: "identity.devices",
  does: "write",
  agent: "may",
  name: { zh: "保存", en: "Save" },
  what: { zh: "保存", en: "Save" },
  says: ({ title }) => title,
  input: shape({ title: text(80) }),
  output: key("note"),
  writes: [writes(localNotes, { create: true })],
});
const localMod = {
  of: contract({ id: "proof", name: { zh: "证明", en: "Proof" }, collections: [localNotes], operations: { saveNote } }),
  load: async () => ({ default: implement(localMod.of, () => ({ operations: { saveNote: (tx, { title }) => tx.create(localNotes, { title }, { private: true }) } })) }),
};

let ownerSeed = 11;
async function openOwnerOrbit(disk: Disk, local: Disk, person: string, team: boolean) {
  const pick = random(++ownerSeed);
  const orbit = await Orbit.open(
    {
      disk,
      local,
      clock: new Time(),
      random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
      hash: async s => hash(s),
      device: { id: "desk" },
      privacy: { tell() {} },
    },
    [localMod],
    { person, language: "en", workspace: { kind: team ? "team" : "solo", name: "Harbour" } },
  );
  await orbit.caughtUp();
  await orbit.part("proof").start();
  return orbit;
}

function mountIdentityDom(
  t: { after(fn: () => void): void },
  seat: Seat,
  nowMs: number,
  wrapStay?: (base: ReturnType<Orbit["stay"]>) => ReturnType<Orbit["stay"]>,
) {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win & typeof globalThis;
  const doc = win.document;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = { get: (name: string) => registry.get(name), define: (name: string, ctor: unknown) => { registry.set(name, ctor); } };
  }
  if (!mutable["matchMedia"]) mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  if (!mutable["requestAnimationFrame"]) mutable["requestAnimationFrame"] = (fn: (t: number) => void) => { fn(0); return 1; };
  if (!mutable["cancelAnimationFrame"]) mutable["cancelAnimationFrame"] = () => {};

  const errors: unknown[] = [];
  const clock = { now: () => nowMs, after: (_ms: number, _fn: () => void) => () => {} };
  const around = { win: signal(win as unknown as Win), clock, report: (e: unknown) => { errors.push(e); } };
  const life = new Life(around);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language: signal<"zh" | "en">("en"),
    clock,
    keep: fakeKeep(),
    icon: () => null,
    keys: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: e => { errors.push(e); },
  };
  const ground: Ground = { ...around, host, view: life };
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const ac = new AbortController();
  t.after(() => {
    ac.abort();
    life.end();
    dom.dispose?.();
  });

  const baseStay = seat.orbit.stay(seat.orbit.me, ac.signal);
  const stay = wrapStay ? wrapStay(baseStay) : baseStay;
  const screen: Screen & { readonly host: Host } = {
    el: container,
    signal: ac.signal,
    input: null,
    host,
    title() {},
    close() {},
    pressed: () => seat.orbit.press(),
  };
  drawIdentityPage(() => null, () => null)(screen, stay);
  return { win, doc, container, errors };
}

test("devices list and rename this device via UI, keep local work under its owner, let first named sign-in inherit unclaimed work, and isolate a damaged profile", { tags: ["identity.devices"] }, async t => {
  const mac = await Seat.at("Mac", { language: "en" });
  const pad = await Seat.at("iPad", { form: "tablet", language: "en" });
  t.after(async () => {
    await mac.orbit.close();
    await pad.orbit.close();
  });

  await meet(mac, pad);
  const { win, doc, container, errors } = mountIdentityDom(t, mac, Date.now());
  for (let i = 0; i < 25; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
    if (container.textContent?.includes("iPad") && container.textContent?.includes("This device")) break;
  }
  const pageText = container.textContent ?? "";
  assert.ok(pageText.includes("Mac") && pageText.includes("iPad"), "identity page lists both devices");
  assert.ok(!pageText.includes("Owner"), "solo device list shows no owner column");

  const thisRow = [...container.querySelectorAll<HTMLElement>(".orbit-setting-item")]
    .find(el => el.textContent?.includes("Mac") && el.textContent?.includes("This device"));
  assert.ok(thisRow, "current device row rendered");
  const renameBtn = thisRow.querySelector<HTMLButtonElement>("button");
  assert.ok(renameBtn, "rename button offered on this device");
  renameBtn.click();
  await new Promise(resolve => setTimeout(resolve, 20));

  const input = doc.body.querySelector<HTMLInputElement>(".orbit-layer input");
  assert.ok(input, "rename popover opens with text input");
  input.value = "Harbour Mac";
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
  input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  for (let i = 0; i < 25; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 15));
    if (container.textContent?.includes("Harbour Mac")) break;
  }

  const rows = await mac.devices();
  assert.equal(rows.find(r => r.is === "this")?.name, "Harbour Mac");
  assert.ok(rows.some(r => r.name === "iPad" && r.is === "waiting"));
  assert.deepEqual(errors, []);

  const sharedDisk = new Disk();
  const sharedLocal = new Disk();
  const solo = await openOwnerOrbit(sharedDisk, sharedLocal, "me", false);
  const unclaimed = (await solo.me.call(saveNote, { title: "Unclaimed harbour note" })).out;
  await solo.host.local.write("draft/solo", "kept draft");
  await solo.close();

  const alice = await openOwnerOrbit(sharedDisk, sharedLocal, "alice", true);
  assert.equal(alice.me.get(localNotes, unclaimed)?.title, "Unclaimed harbour note", "first named sign-in inherits unclaimed work");
  assert.equal(await alice.host.local.read("draft/solo"), "kept draft");
  const aliceOwn = (await alice.me.call(saveNote, { title: "Alice private note" })).out;
  await alice.close();

  const bob = await openOwnerOrbit(sharedDisk, sharedLocal, "bob", true);
  assert.equal(bob.me.get(localNotes, unclaimed), undefined, "second person does not inherit first owner's local work");
  assert.equal(bob.me.get(localNotes, aliceOwn), undefined);
  assert.equal(await bob.host.local.read("draft/solo"), undefined);
  await bob.close();

  sharedLocal.data.set("owner.json", "{broken");
  sharedLocal.data.delete("kernel/head.json");
  const carol = await openOwnerOrbit(sharedDisk, sharedLocal, "carol", true);
  assert.equal(await carol.host.local.read("draft/solo"), undefined, "damaged profile with unrecoverable owner stays separate");
  await carol.close();
  assert.equal(sharedLocal.data.get("draft/solo"), "kept draft", "damaged root data stays untouched");
});

test("identity page offers cleanup only for trusted devices silent for 180+ days, never for this device or unreadable records, without auto-revoking or losing permanent account keys", { tags: ["identity.silent-devices"] }, async t => {
  const mac = await Seat.at("Mac", { language: "en" });
  const oldPad = await Seat.at("Old iPad", { form: "tablet", language: "en" });
  const freshPhone = await Seat.at("Fresh Phone", { form: "phone", language: "en" });
  t.after(async () => {
    await mac.orbit.close();
    await oldPad.orbit.close();
    await freshPhone.orbit.close();
  });

  await meet(mac, oldPad, freshPhone);
  await mac.press(trustDevice, { key: oldPad.host.key! });
  await mac.press(trustDevice, { key: freshPhone.host.key! });

  const oldDevices = await mac.devices();
  const oldPadRow = oldDevices.find(r => r.source === oldPad.host.key)!;
  const freshPhoneRow = oldDevices.find(r => r.source === freshPhone.host.key)!;
  assert.ok(oldPadRow.lastSeen && freshPhoneRow.lastSeen);
  const oldSeenMs = Date.parse(oldPadRow.lastSeen);

  const nowAfter200Days = oldSeenMs + 200 * 86_400_000;
  const recentSeenIso = new Date(nowAfter200Days - 30 * 86_400_000).toISOString();
  const unreadablePath = [...mac.disk.data.keys()].find(p => p.includes("log/"));
  assert.ok(unreadablePath);
  mac.disk.data.set("Orbit-Ob/log/corrupt-device/000001.jsonl", "{not valid json\n");
  mac.disk.notify();
  await mac.rest();

  const { doc, container, errors } = mountIdentityDom(t, mac, nowAfter200Days, baseStay =>
    Object.create(baseStay, {
      call: {
        value: async (op: unknown, input: unknown, opts?: unknown) => {
          const res = await baseStay.call(op as never, input as never, opts as never);
          if (op === listDevices) {
            const patched = (res.out as readonly { source: string; lastSeen: string | null }[]).map(row =>
              row.source === freshPhone.host.key ? { ...row, lastSeen: recentSeenIso } : row,
            );
            return { ...res, out: patched };
          }
          return res;
        },
      },
    }),
  );

  for (let i = 0; i < 25; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
    if (container.textContent?.includes("Old iPad")) break;
  }

  const beforeText = container.textContent ?? "";
  assert.ok(beforeText.includes("Old iPad"), "page rendered trusted devices");
  assert.equal(await mac.is(oldPad), "mine", "silent device is never revoked automatically");
  assert.equal(mac.identity.here().key, mac.host.key, "permanent account key is kept");

  const advToggle = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Advanced"));
  assert.ok(advToggle, "Advanced section present for silent device cleanup");
  advToggle.click();
  await new Promise(resolve => setTimeout(resolve, 20));

  const advText = container.textContent ?? "";
  const silentOccurrences = advText.split("Silent for more than 180 days").length - 1;
  assert.equal(silentOccurrences, 1, "exactly one device (Old iPad) is offered for 180-day cleanup");
  assert.ok(!advText.includes("corrupt-device"), "unreadable records are never offered for cleanup");
  assert.equal(mac.identity.here().key, mac.host.key, "current device keeps its permanent key");

  const silentRow = [...container.querySelectorAll<HTMLElement>(".orbit-setting-item")]
    .find(el => el.textContent?.includes("Old iPad") && el.textContent?.includes("Silent for more than 180 days"));
  assert.ok(silentRow, "Old iPad appears as the silent cleanup row, not Mac or Fresh Phone");
  const removeBtn = [...silentRow.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Remove");
  assert.ok(removeBtn, "Remove button offered on silent device");
  removeBtn.click();
  await new Promise(resolve => setTimeout(resolve, 20));

  const confirmBtn = [...doc.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Remove device");
  assert.ok(confirmBtn, "confirmation dialog asks before removing silent device");
  confirmBtn.click();
  for (let i = 0; i < 25; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 15));
    if ((await mac.is(oldPad)) === "gone") break;
  }

  assert.equal(await mac.is(oldPad), "gone", "confirming cleanup removes the silent device");
  assert.equal(await mac.is(freshPhone), "mine", "recent device stays trusted");
  assert.equal(mac.identity.here().key, mac.host.key, "permanent account key stays unchanged after cleanup");
  assert.deepEqual(errors, []);
});
