import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal, reasons, type AnyOperation, type May, type Speaker } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

type ExampleOperation = AnyOperation & { readonly example: NonNullable<AnyOperation["example"]> };

const mintedKey = /^([a-z][a-z0-9-]*):[A-Za-z0-9_-]+$/;

function sameAnswer(one: unknown, two: unknown): boolean {
  if (one === two) return true;
  if (typeof one === "string" && typeof two === "string") {
    const left = mintedKey.exec(one), right = mintedKey.exec(two);
    return !!left && !!right && left[1] === right[1];
  }
  if (Array.isArray(one) || Array.isArray(two)) {
    return Array.isArray(one) && Array.isArray(two) && one.length === two.length && one.every((value, index) => sameAnswer(value, two[index]));
  }
  if (typeof one !== "object" || typeof two !== "object" || one === null || two === null) return false;
  const keys = Object.keys(one);
  return keys.length === Object.keys(two).length && keys.every(key => Object.hasOwn(two, key) && sameAnswer((one as Record<string, unknown>)[key], (two as Record<string, unknown>)[key]));
}

const brief = (value: unknown): string => JSON.stringify(value)?.slice(0, 140) ?? String(value);

test("every documented operation example gives the vault owner and a restricted agent the same answer or the refusal the interface gives", { tags: ["ops.check-access", "tool.help"] }, async t => {
  const examples = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter((op): op is ExampleOperation => op.example !== undefined);
  assert.ok(examples.length >= 100, "only " + examples.length + " operations carry an example; the documented examples must be the table");
  const sentences = new Map<string, readonly { readonly en: string; readonly zh: string }[]>();
  for (const { of } of modules) for (const op of Object.values(of.operations ?? {})) for (const [code, says] of Object.entries(op.refuses ?? {})) {
    sentences.set(code, [...(sentences.get(code) ?? []), says]);
  }
  const world = new World(7), device = new Device(world, modules, "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  const owner = orbit.me, agent = orbit.as({ person: "ada", agent: { id: "helper" } }, "agent");
  type Outcome = { readonly ok: true; readonly out: unknown } | { readonly ok: false; readonly error: Refusal };
  const attempt = async (speaker: Speaker, op: ExampleOperation, input: unknown, asOwner: boolean): Promise<Outcome> => {
    const options = { dry: true as const, ...(asOwner && op.agent === "never" && { press: orbit.press() }) };
    try {
      return { ok: true, out: (await world.finish(speaker.call(op, input, options))).out };
    } catch (error) {
      assert.ok(error instanceof Refusal, op.id + ": a raw error " + String(error));
      return { ok: false, error };
    }
  };
  const holds = (op: ExampleOperation, role: string, outcome: Outcome, verdict: May): void => {
    const where = op.id + " as " + role;
    if (outcome.ok) {
      assert.ok(verdict.yes, where + ": the call ran although the interface refuses it" + (verdict.yes ? "" : " with " + verdict.code));
      return;
    }
    const { error } = outcome;
    assert.equal(typeof error.code, "string", where + ": a refusal without a code");
    assert.ok(error.code.length > 0, where + ": a refusal without a code");
    assert.ok(typeof error.says?.en === "string" && error.says.en.length > 0 && typeof error.says?.zh === "string" && error.says.zh.length > 0, where + ": refusal " + error.code + " lacks a sentence in both languages");
    if (!verdict.yes) {
      assert.equal(error.code, verdict.code, where);
      assert.deepEqual(error.says, verdict.says, where);
      return;
    }
    if (op.refuses && Object.hasOwn(op.refuses, error.code)) return;
    if ((reasons as readonly string[]).includes(error.code)) return;
    const declared = sentences.get(error.code);
    assert.ok(declared?.some(one => one.en === error.says.en && one.zh === error.says.zh), where + ": refusal " + error.code + " (" + error.says.en + ") is not one the interface declares");
  };
  for (const op of examples) {
    let input: unknown;
    try { input = op.input.check(op.example.input, ""); }
    catch (error) { assert.fail(op.id + ": the documented example input does not fit the operation: " + String(error)); }
    const ownerVerdict = owner.may(op, input), agentVerdict = agent.may(op, input);
    const byOwner = await attempt(owner, op, input, true), byAgent = await attempt(agent, op, input, false);
    holds(op, "owner", byOwner, ownerVerdict);
    holds(op, "agent", byAgent, agentVerdict);
    if (byOwner.ok && byAgent.ok) {
      assert.ok(sameAnswer(byOwner.out, byAgent.out), op.id + ": the owner and the agent got different answers: " + brief(byOwner.out) + " and " + brief(byAgent.out));
    }
  }
  for (const op of examples.filter(one => one.agent === "asks")) {
    const input = op.input.check(op.example.input, "");
    await assert.rejects(world.finish(agent.call(op, input)), (error: unknown) => {
      assert.ok(error instanceof Refusal, op.id + ": a raw error " + String(error));
      assert.ok(typeof error.says?.en === "string" && error.says.en.length > 0 && typeof error.says?.zh === "string" && error.says.zh.length > 0, op.id + ": refusal " + error.code + " lacks a sentence in both languages");
      return true;
    }, op.id + ": a restricted agent performed an example that asks first without a person's yes");
  }
});
