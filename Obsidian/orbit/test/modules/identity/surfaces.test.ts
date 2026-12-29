import { strict as assert } from "node:assert";
import { test } from "node:test";
import { settingsParts, statusItems } from "../../../src/kernel/index.ts";
import type { Line } from "../../../src/kernel/index.ts";
import { trustDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { drawWorkspace } from "../../../src/modules/identity/overview.ts";
import { meet, Seat } from "./seats.ts";

const partOf = (seat: Seat, id: string, signal: AbortSignal) => new Promise<() => readonly Line[]>(resolve => {
  let last: readonly Line[] | null = null;
  const stay = seat.orbit.stay(seat.orbit.me, signal);
  stay.items(settingsParts, items => {
    const item = items.find(one => one.id === id);
    if (!item || last) return;
    last = [];
    void Promise.resolve(item.code ?? item.load()).then(draw => {
      draw(stay, lines => { last = [...lines]; });
      resolve(() => last!);
    });
  });
});

for (const unsigned of [true, false]) {
  test(`Settings say to a person alone ${unsigned ? "without" : "with"} a key only this device and his agent`, async t => {
    const mac = await Seat.at("Mac", { language: "en", unsigned });
    const stop = new AbortController();
    t.after(async () => {
      stop.abort();
      assert.deepEqual(mac.orbit.problems, []);
      await mac.orbit.close();
    });
    const lines = await partOf(mac, "identity.overview", stop.signal);
    const said = () => lines().map(line => line.kind === "item" ? [line.name.en, line.beside?.en, line.beside?.zh] : [line.kind]);
    assert.deepEqual(said(), [["Mac", "This device", "这台设备"], ["AlphainO", undefined, undefined], ["act"]]);
    await mac.press(updateAgent, { agent: "alphaino", name: "Harbour" });
    assert.deepEqual(said()[1], ["Harbour", undefined, undefined]);
  });
}

test("Settings say whom the vault is for: alone without a word about others, in a team with its name", { tags: ["identity.overview", "ui.solo-copy-guard"] }, async t => {
  const mac = await Seat.at("Mac"), stop = new AbortController();
  t.after(async () => {
    stop.abort();
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });
  const [alone, ...more] = (await partOf(mac, "identity.workspace", stop.signal))();
  assert.ok(alone?.kind === "item" && !more.length);
  assert.deepEqual([alone.name.zh, alone.name.en, alone.beside?.zh.split("，Orbit")[0]], ["工作空间", "Workspace", "这个仓库是个人空间，供你和你的 Agent 使用"]);
  assert.doesNotMatch(JSON.stringify(alone), /成员|团队|维护者|别人|其他人|\b(members?|teams?|maintainers?|others|people)\b/i);
  let team: readonly Line[] = [];
  drawWorkspace({ workspace: { kind: "team", name: "Coastal birds" } }, lines => { team = lines; });
  assert.ok(team[0]?.kind === "item" && team[0].beside?.zh.startsWith("“Coastal birds”是团队空间") && team[0].beside.en.startsWith("“Coastal birds” is a team workspace"));
});

test("open status bar item and settings overview update live when a second device appears and is confirmed", { tags: ["identity.devices", "identity.trust"] }, async t => {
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

  const overview = await partOf(mac, "identity.overview", stopController.signal);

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
