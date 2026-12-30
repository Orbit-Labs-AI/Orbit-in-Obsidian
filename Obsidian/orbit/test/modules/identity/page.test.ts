import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import {
  confirmDevice, getIdentity, linkRecords, listAgents, listDevices, removeDevice, renewDevice, trustDevice, unlinkRecords, update, updateAgent,
} from "../../../src/contracts/identity.ts";
import { pageSays, type PageSays } from "../../../src/modules/identity/page.ts";
import type { Words } from "../../../src/ui/index.ts";
import { mayStart, meet, Seat } from "./seats.ts";

const agent = "alphaino";
const FORMS = { iPad: "tablet", iPhone: "phone" } as const;

async function seats(t: TestContext, ...names: string[]): Promise<Seat[]> {
  const all = await Promise.all(names.map(name => Seat.at(name, FORMS[name as keyof typeof FORMS] ?? "computer")));
  t.after(async () => {
    for (const seat of all) {
      assert.deepEqual(seat.orbit.problems, [], seat.name);
      await seat.orbit.close();
    }
  });
  await meet(...all);
  return all;
}
const yes = async (at: Seat, to: Seat) => { await at.press(trustDevice, { key: to.host.key! }); };
async function pair(...all: Seat[]) {
  for (const at of all) for (const to of all) if (at !== to) await yes(at, to);
  await meet(...all);
}
const turn = (at: Seat, answers: boolean) => at.press(updateAgent, { agent, answers });

async function page({ orbit: { me } }: Seat, nameOf?: (id: string) => string | undefined): Promise<PageSays> {
  const [info, rows, places] = await Promise.all([me.call(getIdentity, {}), me.call(listDevices, {}), me.call(listAgents, {})]);
  return pageSays(info.out, rows.out, places.out, nameOf);
}
const line = ({ devices, leaving, removed }: PageSays, name: string) => [...devices, ...leaving, ...removed].find(one => one.row.name === name && one.row.is !== "this")!;
const says = (words: Words | null | undefined, zh: string | RegExp, en: string | RegExp) => {
  assert.ok(words, `nothing is said; expected ${en}`);
  for (const [at, wanted] of [zh, en].entries()) if (typeof wanted === "string") assert.equal(words[at], wanted); else assert.match(words[at]!, wanted);
};
const all = (one: PageSays) => [one.lead, one.diagnostics, ...one.bars.map(bar => bar.text), ...one.agents.map(row => row.beside), ...one.elsewhere.map(row => row.beside), ...[...one.devices, ...one.leaving, ...one.removed, ...one.earlier].flatMap(row => [row.beside, ...row.notes])].filter(words => words !== null);

test("somebody alone reads that he uses the vault, his agent and his device, and nothing about other devices", { tags: ["identity.overview"] }, async t => {
  const [mac] = await seats(t, "Mac") as [Seat];
  const now = await page(mac);
  says(now.lead, "只有你和你的 Agent 使用这个仓库。", "Only you and your agents use this vault.");
  assert.deepEqual([now.bars, now.elsewhere, now.leaving, now.removed, now.earlier], [[], [], [], [], []]);
  assert.deepEqual(now.agents.map(({ name, beside, turn }) => [name, beside, turn]), [["AlphainO", null, null]]);
  assert.deepEqual(now.devices.map(({ row, beside, notes }) => [row.name, beside[1], notes]), [["Mac", "This device", []]]);
  says(now.diagnostics, new RegExp(`^核对码 ${mac.identity.here().code}，1 台设备，1 个 Agent$`), new RegExp(`^Code ${mac.identity.here().code}, 1 device, 1 agent$`));
});

test("confirmed devices of other members stand apart from my devices, each under their owner’s name", { tags: ["identity.devices", "identity.overview"] }, async t => {
  const [qing, bob, carol] = await Promise.all([
    Seat.at("Qing Mac", { team: true }),
    Seat.at("Bob Phone", { team: true, form: "phone" }),
    Seat.at("Carol Pad", { team: true, form: "tablet" }),
  ]);
  t.after(async () => { for (const seat of [qing, bob, carol]) { assert.deepEqual(seat.orbit.problems, [], seat.name); await seat.orbit.close(); } });
  await meet(qing, bob, carol);
  await qing.press(trustDevice, { key: bob.host.key!, person: bob.person });
  await qing.press(trustDevice, { key: carol.host.key!, person: carol.person });
  await meet(qing, bob, carol);
  const names = new Map([[bob.person, "Bob"], [carol.person, "Carol"]]);
  const now = await page(qing, id => names.get(id));
  assert.deepEqual(now.devices.map(({ row }) => [row.name, row.is]), [["Qing Mac", "this"]]);
  assert.deepEqual(now.otherDevices.map(({ row }) => row.name).sort(), ["Bob Phone", "Carol Pad"]);
  for (const { row, beside } of now.otherDevices) {
    const who = row.whose === bob.person ? "Bob" : "Carol";
    says(beside, `“${who}”的设备，已确认，核对码 ${row.code}`, `${who}’s device, confirmed, code ${row.code}`);
  }
});

test("each step that the page names is the one that is missing: a request is refused before it and starts after the last one", { tags: ["identity.trust", "identity.agents", "identity.overview"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  const asked = async () => mayStart(mac, await pad.ask(mac));

  let now = await page(mac);
  says(now.lead, "你在这台设备上使用这个仓库。“iPad”也在用它，是你的吗？", "You use this vault on this device. iPad uses it too. Is it yours?");
  says(line(now, "iPad").notes[0], /“iPad”.*核对码/, /code matches what iPad shows/);
  assert.equal(now.agents[0]!.turn, null, "nobody could ask it yet");

  await yes(mac, pad);
  now = await page(mac);
  says(now.lead, "你在 2 台设备上使用这个仓库。", "You use this vault on 2 devices.");
  const code = mac.identity.here().code!, step = line(now, "iPad").notes;
  assert.equal(step.length, 1);
  says(step[0], /^还差一步：在“iPad”上点一下，它已在那里等你/, /^One step left: press once on iPad, it waits there for you/);
  for (const words of step[0]!) assert.ok(words.includes(code), words);
  says(step[0], /还要在上面按“开始接受”。$/, /also press “Allow requests” above\.$/);
  assert.doesNotMatch(step[0]![1], /Then you can ask/);
  assert.equal(await asked(), "off");

  await turn(mac, true);
  now = await page(mac);
  says(line(now, "iPad").notes[0], /同步后就能从“iPad”请这里的“AlphainO”做事。$/, /Once it has synced, you can ask AlphainO here from iPad\.$/);
  says(now.agents[0]!.beside, "已允许，但还没有别的设备能请它做事", "Allowed, but no other device can ask it yet");

  await yes(pad, mac);
  await meet(mac, pad);
  now = await page(mac);
  assert.equal(await asked(), "start");
  says(now.agents[0]!.beside, "“iPad”可以请它做事", "iPad can ask it");
  says(line(now, "iPad").beside, /^已互相确认，核对码/, /^Confirmed both ways, code/);
  assert.ok(line(now, "iPad").notes.every(note => !/One step left/.test(note[1])));
});

test("agents elsewhere are named only when one of them may be asked; until then the row of its device says what is missing there", { tags: ["identity.agents", "identity.trust"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  const asked = async () => mayStart(pad, await mac.ask(pad));
  await turn(pad, true);
  await meet(mac, pad);
  await yes(mac, pad);
  let now = await page(mac);
  assert.equal(await asked(), "waiting");
  assert.deepEqual(now.elsewhere, [], "iPad does not know this device yet");
  assert.match(line(now, "iPad").notes[0]![1], /^One step left: press once on iPad/);

  await yes(pad, mac);
  await meet(mac, pad);
  now = await page(mac);
  assert.equal(await asked(), "start");
  assert.deepEqual(now.elsewhere.map(({ place }) => [place.name, place.on]), [["AlphainO", "iPad"]]);
  says(now.elsewhere[0]!.beside, "在“iPad”上，可以从这里请它做事", "On iPad, and you can ask it from here");
  assert.deepEqual(line(now, "iPad").notes, []);

  await turn(pad, false);
  await meet(mac, pad);
  now = await page(mac);
  assert.equal(await asked(), "off");
  assert.deepEqual(now.elsewhere, []);
  says(line(now, "iPad").notes[0], "想从这里请“iPad”上的 Agent 做事，要先在那里按“开始接受”。", "To ask the agent on iPad from here, first press “Allow requests” there.");
});

test("an opaque device name stays out of the page without hiding a removal by that device", { tags: ["identity.trust", "identity.remove-device"] }, async t => {
  const id = "a".repeat(32), [mac, pad] = await seats(t, "Mac", id) as [Seat, Seat];
  const waiting = await page(mac);
  await pair(mac, pad);
  await pad.press(removeDevice, { key: mac.host.key! });
  await meet(mac, pad);
  const stopped = await page(mac);
  assert.deepEqual(stopped.bars.map(({ id }) => id), ["stopped"]);
  says(stopped.bars[0]!.text, /另一台设备/, /another device/);
  assert.ok([...all(waiting), ...all(stopped)].every(words => !words.join("").includes(id)));
});

test("a device that was removed elsewhere shows no step and no switch; once kept, the row of the other device says what alone helps there", { tags: ["identity.trust", "identity.remove-device"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await turn(mac, true);
  await pad.press(removeDevice, { key: mac.host.key! });
  await meet(mac, pad);
  let now = await page(mac);
  assert.deepEqual(now.bars.map(({ id }) => id), ["stopped"]);
  says(now.bars[0]!.text, /^这台设备已在“iPad”上移除/, /^This device was removed on iPad/);
  assert.deepEqual(now.devices.flatMap(({ notes }) => notes), []);
  assert.deepEqual(now.agents.map(({ beside, turn }) => [beside?.[1], turn]), [["Paused for other devices", null]]);

  await mac.press(confirmDevice, { seen: [pad.host.key!] });
  now = await page(mac);
  assert.deepEqual(now.bars, []);
  says(line(now, "iPad").beside, /^它已移除这台设备/, /^It has removed this device/);
  says(line(now, "iPad").notes[0], /只能在“高级设置”里重新开始这台设备，再到“iPad”上确认/, /start this device anew under Advanced settings, then confirm it on iPad/);
  assert.equal(await pad.is(mac), "gone");
  await assert.rejects(yes(pad, mac), "iPad can never say yes to this code again");
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  await meet(mac, pad);
  await yes(pad, mac);
  await meet(mac, pad);
  assert.match(line(await page(mac), "iPad").beside[1], /^Confirmed both ways/);
});

test("a removed device has one row, in the open until nobody lets it in any more; below it stand, with both names, only those that still do", { tags: ["identity.remove-device"] }, async t => {
  const [mac, pad, phone, air] = await seats(t, "Mac", "iPad", "iPhone", "Air") as [Seat, Seat, Seat, Seat];
  await pair(mac, pad, phone);
  await yes(mac, air);
  await yes(air, pad);
  await meet(mac, air);
  await mac.press(removeDevice, { key: pad.host.key! });
  let now = await page(mac);
  assert.deepEqual([now.leaving.map(({ row }) => row.name), now.removed], [["iPad"], []], "what isn't done yet never waits behind a fold");
  says(now.leaving[0]!.beside, "已移除，不能恢复", "Removed for good");
  const notes = Object.fromEntries(now.leaving[0]!.notes.map(note => [note[1].split(" ")[0], note]));
  assert.deepEqual(Object.keys(notes).sort(), ["Air", "iPhone"]);
  says(notes.iPhone, "“iPhone”还接受“iPad”，下次同步后停止。着急的话，在“iPhone”上也移除它。", "iPhone still lets iPad in until its next sync. If it is urgent, remove iPad on iPhone too.");
  says(notes.Air, "“Air”还接受“iPad”，因为它没有确认这台设备；在“Air”上点一下移除即可。", "Air still lets iPad in because it hasn’t confirmed this device; press once on Air to remove it.");
  assert.equal(await phone.is(pad), "mine", "it is true of the phone");
  assert.equal(await air.is(pad), "mine");
  await meet(mac, phone, air);
  await air.press(removeDevice, { key: pad.host.key! });
  await meet(mac, phone, air);
  now = await page(mac);
  assert.equal(await phone.is(pad), "stopped");
  assert.deepEqual([now.leaving, now.removed.map(({ row, notes }) => [row.name, notes])], [[], [["iPad", []]]], "nothing is left to do");
});

test("a device that is not confirmed here is no reason to say that all is well with a removal", { tags: ["identity.remove-device"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad);
  await yes(phone, pad);
  await meet(mac, phone);
  await mac.press(removeDevice, { key: pad.host.key! });
  const { notes } = line(await page(mac), "iPad");
  assert.equal(notes.length, 1);
  says(notes[0], "“iPhone”还没有在这里确认，所以不知道它是否还接受“iPad”。", "iPhone isn’t confirmed here, so Orbit can’t tell whether it still lets iPad in.");
});

for (const later of ["removes and switches off", "only renames"] as const) {
  test(`after a restored backup the bar says what the press does, and it does that, when he ${later} after the backup`, { tags: ["identity.trust", "identity.agents", "identity.remove-device"] }, async t => {
    const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
    await pair(mac, pad, phone);
    await turn(mac, true);
    const local = new Map(mac.local.data);
    if (later === "only renames") await mac.press(update, { device: "Studio" });
    else {
      await mac.press(removeDevice, { key: phone.host.key! });
      await turn(mac, false);
    }
    await mac.orbit.close();
    mac.local.data = local;
    await mac.open();

    let now = await page(mac);
    assert.deepEqual(now.bars.map(({ id }) => id), ["restored"]);
    says(now.bars[0]!.text, /确认之前，它不接受其他设备的请求。.*移除过的设备仍是移除状态/, /Until you confirm, it takes no requests from other devices\..*what you had removed stays removed/);
    if (later === "only renames") says(now.bars[0]!.text, /“AlphainO”重新接受其他设备的请求。$/, /AlphainO answers your other devices again\.$/);
    else says(now.bars[0]!.text, /这里的 Agent 保持关闭，直到你重新允许。$/, /the agents here stay off until you allow them again\.$/);
    assert.deepEqual(now.agents.map(({ beside, turn }) => [beside?.[1], turn]), [["Paused for other devices", null]]);
    assert.deepEqual(now.devices.flatMap(({ notes }) => notes), []);
    assert.equal(await mayStart(mac, await pad.ask(mac)), "off");

    await mac.press(confirmDevice, {});
    now = await page(mac);
    assert.deepEqual(now.bars, []);
    assert.equal(await mayStart(mac, await pad.ask(mac)), later === "only renames" ? "start" : "off");
    assert.equal(await mac.is(phone), later === "only renames" ? "mine" : "gone");
  });
}

test("a device that got a new key says so in a sentence of its own and asks once whose the words of before are: a yes joins the name and gives no right", { tags: ["identity.trust", "identity.writer"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await turn(mac, true);
  const former = mac.host.key!, wrote = { by: { person: mac.person }, device: mac.host.id }, request = await mac.ask(pad), local = new Map(mac.local.data);
  await mac.press(removeDevice, { key: pad.host.key! });
  await mac.orbit.close();
  mac.local.data = local;
  await mac.open({ renewOnCopy: true });
  await mac.restart();
  assert.notEqual(mac.host.key, former);

  let now = await page(mac);
  assert.deepEqual(now.bars.map(({ id }) => id), ["new"]);
  assert.equal(now.asks?.source, former);
  says(now.bars[0]!.text,
    "恢复备份、复制仓库或换人使用之后，Orbit 会把这台设备当作新设备：核对码换了，它和你的其他设备要重新互相确认。回答只改变显示的名字。",
    "After a restored backup, a copied vault or a change of person, Orbit counts this device as a new one: its comparison code has changed, and it and your other devices have to confirm each other again. Your answer changes names only.");
  says(now.lead, /^你在这台设备上使用这个仓库。“iPad”也在用它/, /^You use this vault on this device\. iPad uses it too/);
  assert.deepEqual(now.devices.map(({ row }) => row.name), ["iPad", "Mac"], "the device of before is no other device");
  assert.equal(mac.identity.byline(wrote).you, false);

  await mac.press(linkRecords, { source: former });
  now = await page(mac);
  assert.deepEqual([now.bars, now.asks], [[], null], "it asks once");
  assert.equal(mac.identity.byline(wrote).you, true);
  assert.equal(mac.identity.vouches(former, wrote.device, mac.person), false);
  assert.deepEqual(await mac.identity.verify("delivery", request), { ok: false, why: "waiting" });
  assert.deepEqual(now.earlier.map(({ row, linked }) => [row.source, linked]), [[former, true]]);

  await mac.press(unlinkRecords, { source: former });
  now = await page(mac);
  assert.deepEqual([now.bars.length, now.earlier.map(({ linked }) => linked)], [0, [false]], "the answer can be taken back, and nobody asks again");
  assert.equal(mac.identity.byline(wrote).you, false);
});

test("after a backup was put back the page remembers an earlier removal, and on the other devices the former entry offers nothing and says that it can go", { tags: ["identity.trust", "identity.remove-device", "identity.agents"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  await pair(mac, pad, phone);
  await turn(mac, true);
  await meet(mac, pad, phone);
  const local = new Map(mac.local.data), former = mac.host.key!;
  await mac.press(removeDevice, { key: phone.host.key! });
  await meet(mac, pad);
  await mac.orbit.close();
  mac.local.data = local;
  mac.clock.date += 60_000;
  await mac.open({ renewOnCopy: true });
  await mac.restart();
  await meet(mac, pad, phone);

  const here = await page(mac);
  says(line(here, "iPhone").beside, /^你以前移除过它，核对码/, /^You removed it before, code/);
  says(line(here, "iPhone").notes[0], "只有它又回到你手里时，才确认它。", "Confirm it only if it is back in your hands.");
  says(line(here, "iPad").beside, /^等你确认/, /^Waiting for your answer/);

  const { code } = mac.identity.here(), old = (now: PageSays) => now.devices.find(({ row }) => row.source === former)!;
  for (const confirmed of [false, true]) {
    if (confirmed) await yes(pad, mac);
    const there = await page(pad);
    assert.deepEqual(there.elsewhere, [], "nobody answers under the former code");
    assert.equal(old(there).notes.length, 1);
    says(old(there).notes[0], `“Mac”似乎换了新的核对码 ${code}。如果是同一台设备，请移除这一条。`, `Mac seems to have a new code, ${code}. If it is the same device, remove this entry.`);
  }
  await pad.press(removeDevice, { key: former });
  assert.equal((await page(pad)).devices.filter(({ row }) => row.name === "Mac").length, 1);
});

test("somebody who returns to a computer that another person used meanwhile is asked once about his earlier words, and gets nobody's rights back", { tags: ["identity.trust", "identity.writer"] }, async t => {
  const [mac, phone] = await seats(t, "Mac", "iPhone") as [Seat, Seat];
  await pair(mac, phone);
  await turn(mac, true);
  const owner = mac.person, former = mac.host.key!, wrote = { by: { person: owner }, device: mac.host.id }, list = new Map(mac.local.data);
  await mac.host.renew("person");
  await mac.restart();
  assert.notEqual(mac.person, owner);
  assert.equal((await page(mac)).asks, null, "whoever uses it meanwhile isn't asked whether he wrote the words of the first");
  await mac.orbit.close();
  await mac.host.renew("team");
  await mac.secrets.write(new Map([["person", owner]]));
  mac.local.data = list;
  await mac.open();
  let now = await page(mac);
  assert.deepEqual([now.bars.map(({ id }) => id), now.asks?.source], [["new"], former]);
  assert.deepEqual(now.agents.map(({ turn, beside }) => [turn, beside]), [[null, null]], "nobody can be let in before somebody is confirmed");
  await mac.press(linkRecords, { source: former });
  now = await page(mac);
  assert.deepEqual([now.bars, mac.identity.byline(wrote).you], [[], true]);
  assert.equal(await mayStart(mac, await phone.ask(mac)), "waiting");
});

test("a device of before that an earlier build had let in can only be removed, and stands nowhere as a device", { tags: ["identity.trust"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  const former = mac.host.key!;
  await mac.orbit.close();
  await mac.host.renew("copied");
  await mac.open();
  await mac.press(trustDevice, { key: former });
  let now = await page(mac);
  assert.deepEqual([now.bars, now.devices.map(({ row }) => row.name), now.earlier.map(({ linked }) => linked)], [[], ["iPad", "Mac"], [true]]);
  says(now.lead, /^你在这台设备上使用这个仓库。/, /^You use this vault on this device\./);
  await assert.rejects(mac.press(unlinkRecords, { source: former }), { code: "trusted" });
  await mac.press(removeDevice, { key: former });
  now = await page(mac);
  assert.deepEqual(now.earlier, []);
  assert.equal(mac.identity.owner(former)?.standing, "gone");
});

test("started anew by hand, the device of before stands among my devices only while another device still accepts its code", { tags: ["identity.trust", "identity.remove-device"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await mac.press(renewDevice, { before: "me" });
  await mac.restart();
  let now = await page(mac);
  assert.deepEqual(now.bars, []);
  assert.deepEqual([now.leaving.map(({ row }) => row.former), now.removed], [[true], []]);
  says(now.leaving[0]!.beside, "它重新开始之前的核对码", "Its code from before it was started anew");
  says(now.leaving[0]!.notes[0], "“iPad”还接受这个核对码，直到你在“iPad”上确认这台设备。", "iPad still accepts this code until you confirm this device on iPad.");
  await meet(mac, pad);
  assert.equal((await page(mac)).leaving.length, 1, "a sync alone changes nothing");
  await yes(pad, mac);
  await meet(mac, pad);
  now = await page(mac);
  assert.deepEqual([now.leaving, now.removed], [[], []]);
  assert.match(line(now, "iPad").beside[1], /^Confirmed both ways/);
});

test("if Orbit can't check what had been removed, the bar says that the list is empty and does not speak of a backup", { tags: ["identity.trust"] }, async t => {
  const [mac, pad] = await seats(t, "Mac", "iPad") as [Seat, Seat];
  await pair(mac, pad);
  await mac.orbit.close();
  await mac.host.renew("copied");
  await mac.open();
  const { orbit: { me } } = mac, info = (await me.call(getIdentity, {})).out, rows = (await me.call(listDevices, {})).out;
  const { bars } = pageSays({ ...info, restoredConflict: true }, rows, []);
  assert.deepEqual(bars.map(({ id }) => id), ["restored", "new"]);
  says(bars[0]!.text, /没能核对以前移除过哪些设备/, /could not check which devices you had removed/);
  assert.doesNotMatch(bars[0]!.text.join(""), /备份|backup/);
});

test("the page has one main act: what a bar asks, else the answer about the first device that waits, else none", { tags: ["identity.overview"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  const asked = await page(mac), first = asked.devices[0]!.row;
  assert.deepEqual([first.is, asked.leads], ["waiting", first.source]);
  await yes(mac, first.name === "iPad" ? pad : phone);
  const other = first.name === "iPad" ? phone : pad;
  assert.equal((await page(mac)).leads, other.host.key);
  await yes(mac, other);
  assert.equal((await page(mac)).leads, null, "nothing waits; allowing requests is his choice and no duty");
  await mac.orbit.close();
  await mac.host.renew("copied");
  await mac.open();
  const renewed = await page(mac);
  assert.deepEqual([renewed.bars.length, renewed.devices[0]!.row.is, renewed.leads], [1, "waiting", null], "the bar asks first");
});

test("no sentence of the page speaks of keys, signatures, cards or other people, and none is empty", { tags: ["identity.overview", "ui.solo-copy-guard"] }, async t => {
  const [mac, pad, phone] = await seats(t, "Mac", "iPad", "iPhone") as [Seat, Seat, Seat];
  const seen: Words[] = [], look = async () => { seen.push(...all(await page(mac))); };
  await look();
  await yes(mac, pad);
  await look();
  await yes(pad, mac);
  await yes(phone, mac);
  await meet(mac, pad, phone);
  await look();
  await yes(mac, phone);
  await turn(mac, true);
  await mac.press(removeDevice, { key: pad.host.key! });
  await look();
  await phone.press(removeDevice, { key: mac.host.key! });
  await meet(mac, phone);
  await look();
  assert.ok(seen.length > 25);
  for (const [zh, en] of seen) {
    assert.ok(zh.trim() && en.trim());
    assert.doesNotMatch(zh, /密钥|签名|成员|同事|团队|\{|undefined|(?<=[\p{Script=Han}”]) (?=[\p{Script=Han}“”])/u);
    assert.doesNotMatch(en, /\b(?:keys?|sign(?:s|ed|ature)?|cards?|members?|colleagues?|teams?)\b|\{|undefined/i);
  }
});
