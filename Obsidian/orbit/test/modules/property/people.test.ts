import assert from "node:assert/strict";
import test from "node:test";
import { saveHandover } from "../../../src/contracts/property.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { handoverHistory } from "../../../src/modules/property/owner.ts";
import { PropertyDesk } from "./desk.ts";

async function refuses(desk: PropertyDesk, call: PromiseLike<unknown>, code: string) {
  const why = await desk.world.finish(Promise.resolve(call).then(() => null, (error: unknown) => error));
  assert.ok(why instanceof Refusal, String(why));
  assert.equal(why.code, code);
}

test("property.transfer-owner: no caller can save an unprepared handover", async () => {
  const desk = await new PropertyDesk(() => ({ saveHandover: handoverHistory().save }), "team").start();
  await refuses(desk, desk.orbit.me.call(saveHandover, { handover: "handover:invented" }), "not-prepared");
});
