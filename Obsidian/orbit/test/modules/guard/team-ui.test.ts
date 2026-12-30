import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { dialogs, offer, Refusal, settingsParts, updateSettings, type Draw, type Line, type Lines, type Of, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { approvePluginBuild, approvedBuilds, beginTeam, beginTeamDialog, copyInvite, foundTeamDialog, handOverDialog, protectedPathsDialog, signersDialog, signerStatusOp, teamGuardStatus, teamProtectionPart, updateProtectedPaths } from "../../../src/contracts/guard-team.ts";
import { keptVersions, type KeptVersions, type Version } from "../../../src/contracts/guard.ts";
import { openIdentity } from "../../../src/contracts/identity.ts";
import { gitCarries, syncChanged, syncModule, syncNow, syncStatus } from "../../../src/contracts/sync.ts";
import { modules } from "../../../src/modules/index.ts";
import { localDay, stampText } from "../../../src/shared/day.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { pressedId, pressesOf } from "../../kit/lines.ts";

type Status = Of<typeof teamGuardStatus.output>;
const status: Status = { verified: true, administrator: "alice", maintains: true, maintainers: ["alice", "bob"], diverged: false, fallbackActive: false,
    protection: { paths: ["Tools/"], allow: [], topLevel: true, gitHook: false, unproven: false }, signerState: "pinned", signingUnavailable: false,
    heldConfigCount: 0, heldConfig: [], hookStatus: "off", lastPrivateSort: null };

async function open(t: TestContext, kind: "team" | "solo" = "team", device: "computer" | "phone" = "computer", versions?: KeptVersions) {
  const world = new World(28);
  const seat = new class extends Device {
    override setup(): Setup {
      return { ...super.setup(), ...versions && { services: [offer(keptVersions, versions)] }, workspace: { kind, name: "Studio" }, environment: { device, carrier: "git", role: "maintainer" } };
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
  assert.deepEqual([...solo.parts.keys(), ...solo.windows.keys()].sort(), [foundTeamDialog.id, "guard.copy-browser", "guard.kept-files"].sort());
  const soloPhone = await open(t, "solo", "phone");
  assert.deepEqual([...soloPhone.parts.keys(), ...soloPhone.windows.keys()].sort(), ["guard.copy-browser", "guard.kept-files"]);
  const phone = await open(t, "team", "phone");
  assert.equal(phone.parts.has(teamProtectionPart.id), true);
  assert.ok(phone.parts.has("guard.kept-files") && phone.windows.has("guard.copy-browser"));
  assert.equal(phone.windows.has(signersDialog.id), false);
  const desk = await open(t);
  assert.equal(desk.windows.has(signersDialog.id), true);
  assert.equal(desk.windows.has(handOverDialog.id), true);
});

test("Maintenance opens local copies and only a confirmed preview restores the selected version", { tags: ["guard.kept-versions"] }, async t => {
  const text = "First line\n<img src='untrusted'>\n{x} **raw**", bytes = new TextEncoder().encode(text);
  const copies = Array.from({ length: 101 }, (_, i): Version => ({
    id: "copy-" + i, path: i === 100 ? "Private/Old note.md" : "Notes/Log-" + i + ".md", bytes: bytes.length,
    at: new Date(Date.UTC(2026, 1, 5, 10, 0, -i)).toISOString(), reason: "merge",
  }));
  const offsets: number[] = [], restored: string[] = [], seen: string[] = [];
  const { stay, parts, windows, orbit, world } = await open(t, "solo", "phone", {
    async keep() { assert.fail("the browser must not write to the copy store"); },
    async list(offset) {
      offsets.push(offset);
      return { versions: copies.slice(offset, offset + 100), count: copies.length, used: bytes.length * copies.length, limit: 100000 };
    },
    async show(id, offset) {
      seen.push(id);
      if (id === "copy-1") throw new Refusal("missing", "not for display: temporary storage path");
      const info = copies.find(copy => copy.id === id)!;
      if (id === "copy-0") return { info, offset, text: null, base64: Buffer.alloc(bytes.length).toString("base64") };
      return { info, offset, text, base64: Buffer.from(bytes).toString("base64") };
    },
    async restore(id) { restored.push(id); return copies.find(copy => copy.id === id)!; },
  });
  const row = parts.get("guard.kept-files");
  assert.ok(row, "Maintenance must offer kept copies without the original notice");
  let lines: readonly Line[] = [];
  row(stay, rows => { lines = rows; });
  const [target] = lines.flatMap(pressesOf).map(pressedId);
  assert.equal(target, "guard.copy-browser");
  const draw = windows.get(target);
  assert.ok(draw);
  const dom = domHost(), doc = dom.win.document;
  t.after(() => dom.dispose());
  const el = doc.createElement("div");
  doc.body.appendChild(el);
  let closed = false;
  const frame = { el, host: dom.host, signal: stay.signal, input: {}, title() {}, close() { closed = true; }, pressed: (event: unknown) => event ? orbit.press() : undefined };
  await draw(frame, stay);
  const settle = async () => { await world.run(); dom.flushFrames(); };
  const click = async (name: string, within: ParentNode = el) => {
    const button = [...within.querySelectorAll("button")].find(b => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
    assert.ok(button, name + " missing from " + el.textContent?.slice(0, 260));
    button.click();
    await settle();
  };
  await settle();
  assert.deepEqual(offsets, []);
  await click("Show copies");
  assert.ok(el.textContent?.includes(stampText(copies[0]!.at, "en", localDay(stay.now()))));
  assert.deepEqual(seen, []);
  const select = async (path: string) => {
    const file = [...el.querySelectorAll<HTMLElement>('[role="row"]')].find(item => item.textContent?.includes(path));
    assert.ok(file, el.textContent?.slice(0, 180));
    file.click();
    await settle();
  };
  await select("Log-0.md");
  assert.match(el.textContent ?? "", /No plain-text preview/);
  assert.ok(!el.querySelector("pre"));
  await click("Back to copies");
  await select("Log-1.md");
  assert.match(el.textContent ?? "", /no longer on this device/);
  assert.doesNotMatch(el.textContent ?? "", /temporary storage path/);
  await click("Older copies");
  assert.deepEqual(offsets, [0, 100]);
  const field = el.querySelector("input");
  assert.ok(field);
  field.value = "Old note";
  field.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
  await settle();
  await select("Old note.md");
  assert.deepEqual(seen, ["copy-0", "copy-1", "copy-100"]);
  assert.ok(el.querySelector("pre")?.textContent?.includes(text));
  assert.ok(!el.querySelector("img"));
  await click("Back to copies");
  assert.equal(el.querySelector("input")?.value, "Old note");
  assert.deepEqual(offsets, [0, 100]);
  await select("Old note.md");
  await click("Restore");
  const confirm = doc.querySelector('[role="alertdialog"]');
  assert.ok(confirm?.textContent?.includes("Private/Old note.md"));
  assert.deepEqual(restored, []);
  await click("Restore file", confirm!);
  assert.deepEqual(restored, ["copy-100"]);
  assert.equal(closed, true);
  assert.deepEqual(dom.errors.map(String), []);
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

  const founderDevice = { source: "alice-key", invitedBy: "林青" };
  const pending = run({ ...empty, canBegin: false, waitingForRoster: "team", founderDevice });
  const action = pending.lines[0]!;
  assert.ok(action.kind === "state");
  assert.deepEqual(action.name, { en: "Confirm a device first", zh: "先确认一台设备" });
  assert.match(action.says!.en, /Nothing is sent yet.*another device.*“林青”\. Confirm that device first/);
  assert.match(action.says!.zh, /暂不发送.*另一台设备.*自称“林青”.*确认那台设备/);
  assert.deepEqual(pressesOf(action).map(pressedId), [openIdentity.id]);
  assert.deepEqual(pressesOf(action)[0]?.input, founderDevice);
  assert.equal(pressesOf(action)[0]?.name?.zh, "核对设备");
  pending.end?.();

  const earlier = run({ ...empty, canBegin: false, earlierMaintainers: ["alice", "carol"] });
  const refused = earlier.lines[0]!;
  assert.ok(refused.kind === "todo");
  assert.match(refused.says.en, /alice, carol.*new Git repository/);
  assert.match(refused.says.zh, /alice、carol.*新的 Git 仓库/);
  assert.deepEqual(pressesOf(refused), []);
  earlier.end?.();

  for (const waitingForRoster of ["team", "takeover"] as const) {
    const pending = run({ ...empty, canBegin: false, waitingForRoster });
    const notice = pending.lines[0]!;
    assert.ok(notice.kind === "todo");
    assert.match(notice.says.en, waitingForRoster === "team" ? /waiting for the team.*list/i : /earlier team/i);
    assert.match(notice.says.zh, waitingForRoster === "team" ? /等待.*名单/ : /旧版团队/);
    assert.deepEqual(pressesOf(notice), []);
    pending.end?.();
  }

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

test("a verified maintainer reviews the exact team plugin build before approving or removing it", { tags: ["guard.unapproved-plugins"] }, async t => {
  const { stay, parts, windows, orbit, world } = await open(t);
  const dom = domHost(), doc = dom.win.document;
  t.after(() => dom.dispose());
  const id = "guard.plugin-build-dialog", pluginId = "harbour-log";
  const assets = { "main.js": "a".repeat(64), "manifest.json": "b".repeat(64), "styles.css": "c".repeat(64) };
  const writes: unknown[] = [];
  let snapshot = status;
  let current: string | undefined;
  const local: Stay = {
    ...stay,
    setting: ((of: { id: string }) => of.id === gitCarries.id ? true : stay.setting(of as never)) as Stay["setting"],
    answer(_op, _input, receive) { receive(snapshot as never, stay); return () => {}; },
    get(of, key) {
      if (of.id === approvedBuilds.id) return (key === "plugin:" + pluginId && current ? { pluginId, assets, $: { revision: current } } : undefined) as never;
      return stay.get(of, key);
    },
    call(op, input, options) {
      if (op.id === teamGuardStatus.id) return Promise.resolve({ out: snapshot }) as never;
      writes.push([op.id, input, !!options?.press, options?.expect]);
      return Promise.resolve({ out: { pluginId, approved: !current } }) as never;
    },
  };
  const offered = (s: Status) => {
    snapshot = s;
    let lines: readonly Line[] = [];
    const stop = parts.get(teamProtectionPart.id)!(local, next => { lines = next; });
    stop?.();
    return lines.flatMap(pressesOf).map(pressedId).includes(id);
  };
  assert.equal(offered({ ...status, maintains: false }), false);
  assert.equal(offered({ ...status, verified: null }), false);
  assert.ok(offered({ ...status, administrator: "bob" }), "the verified maintainer has a Team settings entry");
  const draw = windows.get(id);
  assert.ok(draw);
  const settle = async () => { await world.run(); dom.flushFrames(); };
  const click = async (label: string) => {
    const button = [...doc.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith(label));
    assert.ok(button, label + ": " + doc.body.textContent);
    button.click();
    await settle();
  };
  for (const remove of [false, true]) {
    current = remove ? "approved-revision" : undefined;
    const el = doc.createElement("div");
    doc.body.append(el);
    await draw({ el, host: dom.host, signal: stay.signal, input: {}, title() {}, close: () => el.remove(),
      pressed: event => event ? orbit.press() : undefined }, local);
    await settle();
    const enter = async (at: number, value: string) => {
      const field = el.querySelectorAll("input")[at]!;
      field.value = value;
      field.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
      await settle();
    };
    await enter(0, pluginId);
    if (!remove) {
      await enter(1, "invalid");
      await click("Review approval");
      assert.ok(!doc.querySelector('[role="alertdialog"]'), "an invalid digest cannot be approved");
      let at = 1;
      for (const digest of Object.values(assets)) await enter(at++, digest);
    }
    const review = remove ? "Review removal" : "Review approval";
    await click(review);
    const text = doc.querySelector('[role="alertdialog"]')?.textContent ?? "";
    assert.ok(text.includes(pluginId), text);
    for (const [file, digest] of Object.entries(assets)) assert.ok(text.includes(file) && text.includes(digest), text);
    await click("Cancel");
    assert.equal(writes.length, Number(remove), "preview and cancellation do not write");
    await click(review);
    await click(remove ? "Remove approval" : "Approve build");
    assert.deepEqual(writes.at(-1), [approvePluginBuild.id, remove ? { pluginId, remove: true } : { pluginId, assets }, true, current]);
  }
  assert.equal(writes.length, 2);
  assert.deepEqual(dom.errors.map(String), []);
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
