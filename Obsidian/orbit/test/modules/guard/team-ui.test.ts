import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { dialogs, settingsParts, updateSettings, type Draw, type Line, type Lines, type Of, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { beginTeam, beginTeamDialog, copyInvite, foundTeamDialog, handOverDialog, protectedPathsDialog, signersDialog, signerStatusOp, teamGuardStatus, teamProtectionPart, updateProtectedPaths } from "../../../src/contracts/guard-team.ts";
import { gitCarries, syncChanged, syncModule, syncNow, syncStatus } from "../../../src/contracts/sync.ts";
import { modules } from "../../../src/modules/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { pressedId, pressesOf } from "../../kit/lines.ts";

type Status = Of<typeof teamGuardStatus.output>;
const status: Status = { verified: true, administrator: "alice", maintains: true, maintainers: ["alice", "bob"], diverged: false, fallbackActive: false,
    protection: { paths: ["Tools/"], allow: [], topLevel: true, gitHook: false, unproven: false }, signerState: "pinned", signingUnavailable: false,
    heldConfigCount: 0, heldConfig: [], hookStatus: "off", lastPrivateSort: null };

async function open(t: TestContext, kind: "team" | "solo" = "team", device: "computer" | "phone" = "computer") {
  const world = new World(28);
  const seat = new class extends Device {
    override setup(): Setup {
      return { ...super.setup(), workspace: { kind, name: "Studio" }, environment: { device, carrier: "git", role: "maintainer" } };
    }
  }(world, modules.filter(m => m.of.id === "guard"), "alice");
  const orbit = await seat.open();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await seat.close(); });
  await world.finish(orbit.part("guard").start());
  const stay = orbit.stay(orbit.me, stop.signal);
  const parts = new Map<string, Lines>(), windows = new Map<string, Draw>();
  stay.items(settingsParts, items => { for (const i of items) if (i.code) parts.set(i.id, i.code); });
  stay.items(dialogs, items => { for (const i of items) if (i.code) windows.set(i.id, i.code); });
  await world.finish(orbit.still());
  return { stay, parts, windows, orbit, world };
}

test("only teams get protection in Team settings, only solo computers get the founding dialog and only Git computers get the signer dialog", { tags: ["guard.protected-paths", "guard.maintainer-signatures", "guard.found-team"] }, async t => {
  const solo = await open(t, "solo");
  assert.deepEqual([...solo.parts.keys(), ...solo.windows.keys()], [foundTeamDialog.id]);
  const soloPhone = await open(t, "solo", "phone");
  assert.deepEqual([...soloPhone.parts.keys(), ...soloPhone.windows.keys()], []);
  const phone = await open(t, "team", "phone");
  assert.equal(phone.parts.has(teamProtectionPart.id), true);
  assert.equal(phone.windows.has(signersDialog.id), false);
  const desk = await open(t);
  assert.equal(desk.windows.has(signersDialog.id), true);
  assert.equal(desk.windows.has(handOverDialog.id), true);
});

test("only the verified super administrator sees the handover, and an unknown role cannot edit paths", { tags: ["guard.hand-over-maintainers", "guard.unverified-device", "guard.protected-paths"] }, async t => {
  const { stay, parts } = await open(t);
  const draw = parts.get(teamProtectionPart.id);
  assert.ok(draw, "guard contributes the protection lines to the settings renderer");
  let lines: readonly Line[] = [];
  let send!: (s: Status) => void;
  const end = draw({ ...stay, setting: ((of: { id: string }) => of.id === gitCarries.id ? true : stay.setting(of as never)) as Stay["setting"],
    answer(_op, _input, receive) { send = s => receive(s as never, stay); return () => {}; } }, value => { lines = value; });
  const actions = () => lines.flatMap(pressesOf).map(pressedId);
  send(status);
  assert.ok(actions().includes(handOverDialog.id));
  send({ ...status, administrator: "bob" });
  assert.ok(!actions().includes(handOverDialog.id));
  assert.ok(actions().some(id => id !== signersDialog.id));
  send({ ...status, verified: null, maintains: null });
  assert.ok(lines.some(line => line.kind === "todo"));
  assert.deepEqual(actions().filter(id => id !== signersDialog.id), []);
  send({ ...status, verified: null, administrator: null, maintains: null, maintainers: [], canBegin: true });
  assert.deepEqual(actions().filter(id => id !== signersDialog.id), [beginTeamDialog.id]);
  end?.();
});

test("Team settings lead the founder: switch on Git sync first, wait for it, then invite by name", { tags: ["guard.found-team", "guard.hand-over-maintainers"] }, async t => {
  const { stay, parts } = await open(t);
  const draw = parts.get(teamProtectionPart.id)!;
  const empty: Status = { verified: null, administrator: null, maintains: null, maintainers: [], diverged: false, fallbackActive: false,
    protection: { paths: [], allow: [], topLevel: false, gitHook: false, unproven: false }, signerState: "missing", signingUnavailable: true,
    heldConfigCount: 0, heldConfig: [], hookStatus: "off", lastPrivateSort: null, canBegin: true };
  const run = (snapshot: Status, extra: Partial<Stay> = {}, sync?: unknown) => {
    let lines: readonly Line[] = [];
    const end = draw({ ...stay, setting: ((of: { id: string }) => of.id === gitCarries.id ? true : stay.setting(of as never)) as Stay["setting"], ...extra,
      answer(op, _input, receive) {
        receive((op.id === teamGuardStatus.id ? snapshot : op.id === syncStatus.id ? sync : op.id === signerStatusOp.id ? [] : []) as never, stay);
        return () => {};
      } }, value => { lines = value; });
    return { lines, end };
  };
  const off = run(empty, { setting: ((of: { id: string }) => of.id === gitCarries.id ? false : stay.setting(of as never)) as Stay["setting"] });
  const gitOffLine = off.lines[0]!;
  assert.equal(gitOffLine.kind, "state");
  assert.equal(gitOffLine.kind === "state" && gitOffLine.tone, "warn");
  assert.equal(gitOffLine.kind === "state" && gitOffLine.name.en, "Switch on Git sync first");
  assert.deepEqual(pressesOf(gitOffLine).map(pressedId), [updateSettings.id]);
  assert.deepEqual(pressesOf(gitOffLine)[0]?.input, { for: "device", set: { [gitCarries.id]: true } });
  assert.equal(pressesOf(gitOffLine)[0]?.name?.en, "Turn on Git sync");
  off.end?.();

  const working = { phase: "working", by: ["git"], apart: false, waiting: 1, since: null, says: { zh: "正在发送修改。", en: "Sending changes." }, held: 0, owns: null };
  const waiting = run(empty, { isOn: module => module === syncModule ? true : stay.isOn(module) }, working);
  const waitingLine = waiting.lines[0]!;
  assert.equal(waitingLine.kind === "state" && waitingLine.tone, "busy");
  assert.equal(waitingLine.kind === "state" && waitingLine.name.en, "Waiting for Git sync to finish");
  assert.equal(waitingLine.kind === "state" && waitingLine.says?.en, "Sending changes.");
  assert.deepEqual(pressesOf(waitingLine).map(pressedId), [syncNow.id]);
  waiting.end?.();

  const settled = run(empty, { isOn: module => module === syncModule ? true : stay.isOn(module) }, { ...working, phase: "settled", says: null, waiting: 0 });
  const readyLine = settled.lines[0]!;
  assert.equal(readyLine.kind === "state" && readyLine.name.en, "One step left: confirm that you are the first super administrator.");
  assert.deepEqual(pressesOf(readyLine).map(pressedId), [beginTeamDialog.id]);
  assert.equal(pressesOf(readyLine)[0]?.name?.en, "Confirm and start");
  settled.end?.();

  const known: Partial<Stay> = { nameOf: id => id === "alice" ? "Alice" : id === "bob" ? "Bob" : id };
  const team = run({ ...status, canBegin: false }, known);
  const maintainers = team.lines.find(line => line.kind === "row" && line.id === "maintainers");
  assert.ok(maintainers?.kind === "row");
  assert.match(maintainers.what.en, /You, Bob/);
  assert.doesNotMatch(maintainers.what.en, /alice|bob/);
  const invite = team.lines.find(line => line.kind === "row" && line.id === "invite");
  assert.ok(invite?.kind === "row");
  assert.equal(invite.name.en, "Invite members");
  assert.match(invite.what.en, /The other person clones it, opens it in Obsidian and chooses “Somebody new”; then confirm their device with “Check devices” in Settings > Identity and devices\./);
  assert.deepEqual(pressesOf(invite).map(pressedId), [copyInvite.id]);
  const devices = team.lines.find(line => line.kind === "row" && line.id === "check-devices");
  assert.ok(devices?.kind === "row");
  assert.equal(devices.name.en, "Check devices");
  assert.deepEqual(pressesOf(devices).map(pressedId), ["config.open"]);
  assert.deepEqual(pressesOf(devices)[0]?.input, { page: "identity" });
  team.end?.();

  const two = run({ ...empty, canBegin: false, founders: ["alice", "bob"] }, known);
  const founders = two.lines.find(line => line.kind === "item" && line.id === "founders");
  assert.ok(founders?.kind === "item");
  assert.equal(founders.name.en, "You, Bob each started setup. Neither is in charge yet.");
  assert.deepEqual(founders.acts?.map(pressedId), [beginTeam.id]);
  assert.deepEqual(founders.acts?.[0]?.input, { folder: "", yieldTo: "bob" });
  assert.equal(founders.acts?.[0]?.name?.en, "Leave administration to Bob");
  two.end?.();
});

test("paths use a personal press, handover denies peers, and signing keys come only from the offered list", { tags: ["guard.top-level-folders", "guard.maintainer-signatures", "guard.hand-over-maintainers"] }, async t => {
  const { stay, windows, world, orbit } = await open(t);
  const dom = domHost(), doc = dom.win.document;
  t.after(() => dom.dispose());
  const fingerprint = "SHA256:" + "a".repeat(43);
  const writes: unknown[] = [];
  const screen = async (id: string, snapshot = status) => {
    const el = doc.createElement("div");
    doc.body.appendChild(el);
    const draw = windows.get(id);
    assert.ok(draw);
    const frame = { el, host: dom.host, signal: stay.signal, input: {}, title() {}, close() {}, pressed: (event: unknown) => event ? orbit.press() : undefined };
    const local: Stay = {
      ...stay,
      answer(op, _input, receive) {
        receive((op.id === teamGuardStatus.id ? snapshot : op.id === signerStatusOp.id ? {
          state: "ambiguous", pinned: null, signing: { unavailable: false }, untrustedKeys: [],
          candidates: [{ commit: "a".repeat(40), author: "alice", fingerprints: [fingerprint] }],
        } : []) as never, stay);
        return () => {};
      },
      call(op, input, options) {
        if (op.id === teamGuardStatus.id) return Promise.resolve({ out: snapshot }) as never;
        writes.push([op.id, input, !!options?.press]);
        return Promise.resolve({ out: { ...snapshot.protection, ...input } }) as never;
      },
    };
    await draw(frame, local);
    await world.run();
    dom.flushFrames();
    return el;
  };
  const member = await screen(handOverDialog.id, { ...status, administrator: "bob" });
  assert.match(member.textContent ?? "", /Only the verified super administrator/);
  assert.ok(!member.querySelector("button"));
  const admin = await screen(handOverDialog.id);
  assert.match(admin.textContent ?? "", /Update maintainers/);
  const withErases = await screen(handOverDialog.id, { ...status, hasAcceptedErases: true });
  const removeAlice = [...withErases.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("role") !== "combobox" && b.textContent?.includes("You"));
  assert.ok(removeAlice);
  removeAlice.click();
  await world.run();
  dom.flushFrames();
  const combos = [...withErases.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')];
  assert.ok(combos.length >= 2);
  combos[1]!.click();
  await world.run();
  dom.flushFrames();
  const bobOpt = [...doc.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent?.includes("Somebody not known yet"));
  assert.ok(bobOpt);
  bobOpt.click();
  await world.run();
  dom.flushFrames();
  assert.match(withErases.textContent ?? "", /keeps you as a maintainer until they remove you/);
  const keys = await screen(signersDialog.id);
  assert.ok(keys.textContent?.includes(fingerprint), keys.textContent ?? "");
  assert.ok(!keys.querySelector("input"));
  const paths = await screen(protectedPathsDialog.id);
  assert.ok(paths.textContent?.includes("Tools/"), paths.textContent ?? "");
  paths.querySelector<HTMLElement>('[role="switch"]')!.click();
  await world.run();
  assert.deepEqual(writes, [[updateProtectedPaths.id, { topLevel: false }, true]]);
  assert.deepEqual(dom.errors.map(String), []);
});

test("a Team page waiting for Git sync switches to the last step when sync settles", { tags: ["guard.found-team"] }, async t => {
  const { stay, parts } = await open(t);
  const draw = parts.get(teamProtectionPart.id)!;
  const empty: Status = { verified: null, administrator: null, maintains: null, maintainers: [], diverged: false, fallbackActive: false,
    protection: { paths: [], allow: [], topLevel: false, gitHook: false, unproven: false }, signerState: "missing", signingUnavailable: true,
    heldConfigCount: 0, heldConfig: [], hookStatus: "off", lastPrivateSort: null, canBegin: true };
  const working = { phase: "working", by: ["git"], apart: false, waiting: 1, since: null, says: { zh: "正在发送修改。", en: "Sending changes." }, held: 0, owns: null };
  let lines: readonly Line[] = [], sync: unknown = working, onSyncChanged: (() => void) | undefined;
  const end = draw({ ...stay, setting: ((of: { id: string }) => of.id === gitCarries.id ? true : stay.setting(of as never)) as Stay["setting"],
    isOn: module => module === syncModule ? true : stay.isOn(module),
    on(signal, run) { if (signal === syncChanged) onSyncChanged = () => (run as () => void)(); },
    answer(op, _input, receive) {
      receive((op.id === teamGuardStatus.id ? empty : op.id === syncStatus.id ? sync : op.id === signerStatusOp.id ? [] : []) as never, stay);
      return () => {};
    } }, value => { lines = value; });
  assert.equal(lines[0]!.kind === "state" && lines[0]!.name.en, "Waiting for Git sync to finish");
  assert.ok(onSyncChanged, "the Team lines listen to syncChanged");
  sync = { ...working, phase: "settled", says: null, waiting: 0 };
  onSyncChanged!();
  assert.equal(lines[0]!.kind === "state" && lines[0]!.name.en, "One step left: confirm that you are the first super administrator.");
  end?.();
});
