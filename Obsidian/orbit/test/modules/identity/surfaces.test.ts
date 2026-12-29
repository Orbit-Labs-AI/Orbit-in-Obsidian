import { strict as assert } from "node:assert";
import { test } from "node:test";
import { settingsParts, statusItems } from "../../../src/kernel/index.ts";
import type { Line } from "../../../src/kernel/index.ts";
import { trustDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { meet, Seat } from "./seats.ts";

const overviewOf = (seat: Seat, signal: AbortSignal) => new Promise<() => readonly Line[]>(resolve => {
  let last: readonly Line[] | null = null;
  const stay = seat.orbit.stay(seat.orbit.me, signal);
  stay.items(settingsParts, items => {
    const item = items.find(one => one.id === "identity.overview");
    if (!item || last) return;
    last = [];
    void Promise.resolve(item.code ?? item.load()).then(draw => {
      draw(stay, lines => { last = [...lines]; });
      resolve(() => last!);
    });
  });
});

for (const unsigned of [true, false]) {
  test(`Settings say to a person alone ${unsigned ? "without" : "with"} a key only this device and his agent`, { tags: ["identity.overview"] }, async t => {
    const mac = await Seat.at("Mac", { language: "en", unsigned });
    const stop = new AbortController();
    t.after(async () => {
      stop.abort();
      assert.deepEqual(mac.orbit.problems, []);
      await mac.orbit.close();
    });
    const lines = await overviewOf(mac, stop.signal);
    const said = () => lines().map(line => line.kind === "item" ? [line.name.en, line.beside?.en, line.beside?.zh] : [line.kind]);
    assert.deepEqual(said(), [["Mac", "This device", "这台设备"], ["AlphainO", undefined, undefined], ["act"]]);
    await mac.press(updateAgent, { agent: "alphaino", name: "Harbour" });
    assert.deepEqual(said()[1], ["Harbour", undefined, undefined]);
  });
}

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

  const overview = await overviewOf(mac, stopController.signal);

  assert.equal(seenStatus.at(-1)?.words, "", "status bar hidden when alone");
  await meet(mac, pad);
  assert.equal(seenStatus.at(-1)?.words, "Is iPad yours?", "open status bar sees second device appear");
  assert.equal(seenStatus.at(-1)?.tone, "attention");
  const asked = overview()[0]!;
  assert.equal(asked.kind === "todo" && asked.says.en, "Is iPad yours?", "the overview asks in the words of the status bar");

  await mac.press(trustDevice, { key: pad.host.key! });
  assert.equal(seenStatus.at(-1)?.words, "", "status bar clears once confirmed");
  assert.equal(overview().some(line => line.kind === "todo"), false);
});
