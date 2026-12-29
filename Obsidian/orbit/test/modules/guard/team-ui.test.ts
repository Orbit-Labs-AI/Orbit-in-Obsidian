import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { dialogs, settingsParts, type Draw, type Line, type Lines, type Of, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { beginTeamDialog, handOverDialog, protectedPathsDialog, signersDialog, signerStatusOp, teamGuardStatus, teamProtectionPart, updateProtectedPaths } from "../../../src/contracts/guard-team.ts";
import { modules } from "../../../src/modules/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";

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

test("only teams get protection in Team settings and only Git computers get the signer dialog", { tags: ["guard.protected-paths", "guard.maintainer-signatures"] }, async t => {
  const solo = await open(t, "solo");
  assert.deepEqual([...solo.parts.keys(), ...solo.windows.keys()], []);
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
  const end = draw({ ...stay, answer(_op, _input, receive) { send = s => receive(s as never, stay); return () => {}; } }, value => { lines = value; });
  const actions = () => lines.flatMap(line => line.kind === "item" ? line.acts ?? [] : []).map(act => "opens" in act ? act.opens.id : act.by.id);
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
  const removeAlice = [...withErases.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("role") !== "combobox" && b.textContent?.includes("alice"));
  assert.ok(removeAlice);
  removeAlice.click();
  await world.run();
  dom.flushFrames();
  const combos = [...withErases.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')];
  assert.ok(combos.length >= 2);
  combos[1]!.click();
  await world.run();
  dom.flushFrames();
  const bobOpt = [...doc.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent?.includes("bob"));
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
