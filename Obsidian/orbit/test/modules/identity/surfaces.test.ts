import { strict as assert } from "node:assert";
import { test } from "node:test";
import { settingsParts, statusItems } from "../../../src/kernel/index.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { meet, Seat } from "./seats.ts";

test("open status bar item and settings overview update live when a second device appears and is confirmed", { tags: ["identity.status", "identity.overview", "identity.devices", "identity.trust"] }, async t => {
  const mac = await Seat.at("Mac", { language: "en" });
  const pad = await Seat.at("iPad", { form: "tablet", language: "en" });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    assert.deepEqual(pad.orbit.problems, []);
    await mac.orbit.close();
    await pad.orbit.close();
  });

  const seenStatus: { readonly words: string; readonly tone?: string }[] = [];
  const seenOverview: (readonly unknown[])[] = [];
  const stopController = new AbortController();
  const stay = mac.orbit.stay(mac.orbit.me, stopController.signal);
  t.after(() => stopController.abort());

  let statusMounted = false;
  await new Promise<void>(resolve => {
    stay.items(statusItems, items => {
      if (statusMounted) return;
      const item = items.find(one => one.id === "identity.status");
      if (!item) return;
      statusMounted = true;
      void (item.code ? Promise.resolve(item.code) : item.load()).then(fn => {
        if (!stopController.signal.aborted && typeof fn === "function") {
          fn(stay, next => { seenStatus.push(next); });
          resolve();
        }
      });
    });
  });

  let overviewMounted = false;
  await new Promise<void>(resolve => {
    stay.items(settingsParts, items => {
      if (overviewMounted) return;
      const item = items.find(one => one.id === "identity.overview");
      if (!item) return;
      overviewMounted = true;
      void (item.code ? Promise.resolve(item.code) : item.load()).then(fn => {
        if (!stopController.signal.aborted && typeof fn === "function") {
          fn(stay, lines => { seenOverview.push([...lines]); });
          resolve();
        }
      });
    });
  });

  assert.equal(seenStatus.at(-1)?.words, "", "status bar hidden when alone");
  await meet(mac, pad);
  assert.equal(seenStatus.at(-1)?.words, "Is iPad yours?", "open status bar sees second device appear");
  assert.equal(seenStatus.at(-1)?.tone, "attention");
  assert.ok(seenOverview.at(-1)?.some(line => (line as { id?: string }).id === "identity.waiting"));

  await mac.press(trustDevice, { key: pad.host.key! });
  assert.equal(seenStatus.at(-1)?.words, "", "status bar clears once confirmed");
});
