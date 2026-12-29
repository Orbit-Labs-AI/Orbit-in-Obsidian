import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, implement, maybe, offer, Orbit, shape, switchModule, text, type Contract, type Module, type Setup, type When } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { belongs } from "../../../src/ui/belongs.ts";
import { absence, retry } from "../../../src/ui/shell/absence.ts";
import { restored } from "../../../src/ui/shell/stage.ts";
import { Device, World } from "../../kit/world/world.ts";

const part = (id: string, more: Partial<Contract> = {}): Module => {
  const of = contract({ id, name: { zh: id, en: id }, ...more });
  return { of, load: async () => ({ default: async () => { if (broken.has(id)) throw new Error("told to fail"); return {}; } }) };
};
const broken = new Set<string>();
async function open(modules: readonly Module[], setup: Setup = { workspace: { kind: "solo", name: "" } }) {
  const world = new World(5), mac = new Device(world, modules);
  const orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), environment: { device: "computer" }, services: [offer(screens, {} as Screens)], ...setup }));
  const turn = (module: string, on: boolean) => world.finish(Promise.resolve(orbit.me.call(switchModule, { module, on, for: "device" }, { press: orbit.press() })));
  const why = (module: string, when?: When) => { const found = absence(orbit, module, when); return found && (found.is === "off" ? ["off", found.of.id, found.change] : [found.unmet]); };
  return { world, orbit, turn, why };
}

test("not on this device, not for this workspace and switched off are three reasons, and only the last is the person's to change", async () => {
  const { why, turn } = await open([part("desk", { when: { device: "computer" } }), part("pocket", { when: { device: "phone" } }), part("crew", { when: { workspace: "team" } })]);
  assert.deepEqual(["desk", "pocket", "crew"].map(one => why(one)), [undefined, ["device"], ["workspace"]]);
  for (const one of ["desk", "pocket"]) await turn(one, false);
  assert.deepEqual(["desk", "pocket"].map(one => why(one)), [["off", "desk", true], ["device"]]);
  await turn("desk", true);
  assert.deepEqual([why("desk"), why("desk", { workspace: "team" })], [undefined, ["workspace"]]);
});

test("the lowest module that is off comes first, but none is offered where the one above can never be", async () => {
  const base = part("base"), other = part("other"), top = part("top", { needs: [base.of], when: { module: other.of } }), never = part("never", { needs: [base.of], when: { device: "phone" } });
  const { why, turn } = await open([base, other, top, never]);
  for (const one of ["base", "other", "top"]) await turn(one, false);
  assert.deepEqual([why("top"), why("never")], [["off", "base", true], ["device"]]);
  await turn("base", true);
  assert.deepEqual(why("top"), ["off", "other", true]);
  await turn("other", true);
  assert.deepEqual(why("top"), ["off", "top", true]);
  await turn("top", true);
  assert.equal(why("top"), undefined);
});

test("a module that this build does not hold is no switch", async () => {
  const { why } = await open([part("top", { when: { module: { id: "gone" } } })]);
  assert.deepEqual([why("top"), why("gone")], [["module"], undefined]);
});

test("where the person may not switch it on, the reason stands without a way out", async () => {
  const guard = contract({ id: "guard", guards: true }), base = part("base");
  let locked = false;
  const { why, turn } = await open([base, { of: guard, load: async () => ({ default: implement(guard, () => ({ guard: { may: ({ operation }) => locked && operation.id === switchModule.id ? { yes: false, code: "not-allowed", says: { zh: "不行", en: "No" } } : { yes: true }, sees: () => true } })) }) }]);
  await turn("base", false);
  assert.deepEqual(why("base"), ["off", "base", true]);
  locked = true;
  assert.deepEqual(why("base"), ["off", "base", false]);
});

test("whether something is for this workspace is asked along all that it stands on, and is open until the kernel runs", { tags: ["ui.solo-copy-guard"] }, async () => {
  const crew = part("crew", { when: { workspace: "team" } }), pocket = part("pocket", { when: { device: "phone", module: crew.of } }), top = part("top", { needs: [pocket.of] }), plain = part("plain"), alone = part("alone", { when: { workspace: "solo" } });
  const all = [crew, pocket, top, plain, alone], { orbit, why } = await open(all), of = (id: string) => all.find(one => one.of.id === id)?.of;
  const ask = (now: Orbit | null, module: string, when?: When) => belongs(now?.me.workspace.kind, of, module, when);
  assert.deepEqual(["crew", "pocket", "top", "plain", "alone"].map(one => [ask(null, one), ask(orbit, one)]), [[undefined, false], [undefined, false], [undefined, false], [true, true], [undefined, true]]);
  assert.deepEqual([ask(null, "plain", { module: { id: "top" } }), ask(orbit, "plain", { module: { id: "top" } }), ask(null, "plain", { module: { id: "unknown" } })], [undefined, false, undefined]);
  assert.deepEqual([why("top"), why("plain", { device: "phone", module: { id: "crew" } })], [["workspace"], ["workspace"]]);
});

test("trying again tries what it stands on too", async () => {
  const base = part("base"), top = part("top", { needs: [base.of] });
  const { world, orbit } = await open([base, top]);
  broken.add("base");
  await assert.rejects(world.finish(orbit.part("top").start()));
  broken.clear();
  retry(orbit, "top");
  await world.finish(orbit.part("top").start());
  assert.equal(orbit.part("top").state, "running");
});

test("a saved layout gives its input, keeps what no longer fits, and is lost only to a view that cannot do without", () => {
  const free = shape({ filter: maybe(text(9)) }), bound = shape({ id: text(9) });
  assert.deepEqual(restored(bound, { input: { id: "a" } }), { kept: { input: { id: "a" } }, input: { id: "a" }, lost: false, look: undefined });
  assert.deepEqual(restored(bound, { id: "a", oldSort: "asc" }), { kept: { input: { id: "a" } }, input: { id: "a" }, lost: false, look: undefined });
  assert.deepEqual(restored(bound, { input: { id: 9 } }), { kept: { input: { id: 9 } }, input: undefined, lost: true, look: undefined });
  assert.deepEqual(restored(bound, {}), { kept: {}, input: undefined, lost: true, look: undefined });
  assert.deepEqual(restored(free, { input: { filter: 9 } }), { kept: { input: { filter: 9 } }, input: {}, lost: false, look: undefined });
  assert.deepEqual(restored(free, { filter: "x", oldSort: "asc" }), { kept: { input: { filter: "x" } }, input: { filter: "x" }, lost: false, look: undefined });
  assert.deepEqual(restored(undefined, null), { kept: {}, input: undefined, lost: false, look: undefined });
});
