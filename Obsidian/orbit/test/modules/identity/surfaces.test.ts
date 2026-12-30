import { strict as assert } from "node:assert";
import { test } from "node:test";
import { settingsParts, statusItems } from "../../../src/kernel/index.ts";
import type { Line } from "../../../src/kernel/index.ts";
import { waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { foundTeam, foundTeamDialog } from "../../../src/contracts/guard-team.ts";
import { page, trustDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { drawWorkspace } from "../../../src/modules/identity/overview.ts";
import { meet, Seat } from "./seats.ts";
import { pressedId, pressesOf } from "../../kit/lines.ts";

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
    assert.deepEqual(said(), [["row"], ["section"], ["Mac", "This device", "这台设备"], ["AlphainO", "Agent on this device", "这台设备上的 Agent"]]);
    assert.deepEqual(lines().flatMap(pressesOf).map(pressedId), [page.id], "one way leads to the page, and nothing else is offered");
    await mac.press(updateAgent, { agent: "alphaino", name: "Harbour" });
    assert.deepEqual(said()[3], ["Harbour", "Agent on this device", "这台设备上的 Agent"]);
  });
}

test("Settings say whom the vault is for: alone with the way to a team workspace on a computer, in a team with its name", { tags: ["identity.overview", "ui.solo-copy-guard"] }, async t => {
  const mac = await Seat.at("Mac"), stop = new AbortController();
  t.after(async () => {
    stop.abort();
    assert.deepEqual(mac.orbit.problems, []);
    await mac.orbit.close();
  });
  const [alone, ...more] = (await partOf(mac, "identity.workspace", stop.signal))();
  assert.ok(alone?.kind === "state" && !more.length);
  assert.deepEqual([alone.name.zh, alone.name.en], ["个人空间", "Personal workspace"]);
  assert.equal(alone.says?.zh, "只有你和你的 Agent 使用这个仓库。要和别人一起用，可以把它变成团队空间。");
  assert.equal(alone.says?.en, "Only you and your agents use this vault. To use it together with others, turn it into a team workspace.");
  assert.deepEqual(pressesOf(alone).map(pressedId), [foundTeamDialog.id]);
  assert.deepEqual(pressesOf(alone)[0]?.name, foundTeam.name);
  let team: readonly Line[] = [];
  drawWorkspace({ workspace: { kind: "team", name: "Coastal birds" }, deviceKind: "computer" }, lines => { team = lines; });
  assert.ok(team[0]?.kind === "state" && team[0].says?.zh.startsWith("“Coastal birds”是团队空间") && team[0].says.en.startsWith("“Coastal birds” is a team workspace"));
  assert.deepEqual(team[0].name, { zh: "团队空间：Coastal birds", en: "Team workspace: Coastal birds" });
  assert.deepEqual(pressesOf(team[0]), []);
});

test("on a phone the workspace row has no act and says to set it up on a computer", { tags: ["identity.overview"] }, () => {
  let lines: readonly Line[] = [];
  drawWorkspace({ workspace: { kind: "solo", name: "Vault" }, deviceKind: "phone" }, value => { lines = value; });
  const [alone] = lines;
  assert.ok(alone?.kind === "state");
  assert.equal(alone.name.en, "Personal workspace");
  assert.equal(alone.says?.en, "Only you and your agents use this vault. To use it together with others, turn it into a team workspace. Set it up on a computer.");
  assert.equal(alone.says?.zh, "只有你和你的 Agent 使用这个仓库。要和别人一起用，可以把它变成团队空间。请在电脑上建立。");
  assert.deepEqual(pressesOf(alone), []);
});

const waitingOf = (seat: Seat, signal: AbortSignal) => new Promise<WaitingSource>(resolve => {
  let found = false;
  const stay = seat.orbit.stay(seat.orbit.me, signal);
  stay.items(waiting, items => {
    const item = items.find(one => one.id === "identity.waiting");
    if (!item || found) return;
    found = true;
    void Promise.resolve(item.code ?? item.load()).then(source => resolve(source));
  });
});

test("waiting devices appear in Inbox with one-press It’s mine / Not mine instead of duplicating into status bar or Settings", { tags: ["identity.devices", "identity.trust", "identity.status", "identity.me"] }, async t => {
  const mac = await Seat.at("Mac", { language: "en" });
  const pad = await Seat.at("iPad", { form: "tablet", language: "en" });
  const phone = await Seat.at("iPhone", { form: "phone", language: "en" });
  t.after(async () => {
    assert.deepEqual(mac.orbit.problems, []);
    assert.deepEqual(pad.orbit.problems, []);
    assert.deepEqual(phone.orbit.problems, []);
    await mac.orbit.close();
    await pad.orbit.close();
    await phone.orbit.close();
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
  const inbox = await waitingOf(mac, stopController.signal);

  assert.equal(seenStatus.at(-1)?.words, "", "status bar hidden when alone");
  assert.deepEqual((await inbox.read(stay)).entries, []);

  await meet(mac, pad, phone);
  assert.equal(seenStatus.at(-1)?.words, "", "waiting devices do not duplicate into status bar");
  assert.equal(overview().some(line => line.kind === "todo"), false, "waiting devices do not duplicate into Settings overview");

  const listed = (await inbox.read(stay)).entries;
  assert.equal(listed.length, 2);
  const padEntry = listed.find(one => one.item === `device:${pad.host.key}`)!;
  const phoneEntry = listed.find(one => one.item === `device:${phone.host.key}`)!;
  assert.equal(padEntry.title, "Is iPad yours?");
  assert.equal(padEntry.private, true);
  assert.equal(padEntry.from, null);

  const padSteps = inbox.steps!({ ...padEntry, source: "identity.waiting", read: false, until: null }, stay);
  assert.deepEqual(padSteps.map(s => s.name.en), ["It’s mine", "Not mine"]);
  const mineAct = padSteps[0]!.act({ words: "", along: [] });
  await mac.orbit.me.call(mineAct.by, mineAct.input, { press: mac.orbit.press() });
  await mac.rest();
  assert.equal(await mac.is(pad), "mine");

  const phoneSteps = inbox.steps!({ ...phoneEntry, source: "identity.waiting", read: false, until: null }, stay);
  const notMineAct = phoneSteps[1]!.act({ words: "", along: [] });
  await mac.orbit.me.call(notMineAct.by, notMineAct.input, { press: mac.orbit.press() });
  await mac.rest();
  assert.equal(await mac.is(phone), "not-mine");

  assert.deepEqual((await inbox.read(stay)).entries, [], "answered devices leave Inbox");
});
