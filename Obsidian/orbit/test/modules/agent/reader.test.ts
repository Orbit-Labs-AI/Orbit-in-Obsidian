import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Refusal, type Speaker } from "../../../src/kernel/index.ts";
import { Bench, reply } from "./bench.ts";
import { refused } from "./desk.ts";

test("the program gets a caller that is the agent, may only read, and ends with the preview or the run", { tags: ["agent.offer", "agent.request"] }, async () => {
  const bench = await new Bench().open(), { program } = bench, callers: Speaker[] = [], denied: string[] = [];
  const tryToWrite = async (as: Speaker): Promise<void> => {
    callers.push(as);
    strictEqual(as.signal.aborted, false);
    await as.call(reply, { of: "x", text: "written by the program" }).then(() => denied.push("nobody"), error => denied.push(error instanceof Refusal ? error.code : String(error)));
  };
  program.terms = async (_, as) => { await tryToWrite(as); return { ...program.current }; };
  program.work = async handoff => { await tryToWrite(handoff.as); return null; };
  const sent = await bench.send();
  await bench.pass();
  deepStrictEqual(denied, ["not-allowed", "not-allowed", "not-allowed", "not-allowed"]);
  deepStrictEqual(callers.map(({ by }) => by.agent?.id), ["alphaino", "alphaino", "alphaino", "alphaino"]);
  strictEqual(callers[2]!.by.agent?.session, undefined);
  strictEqual(callers[3]!.by.agent?.session, bench.row(sent.ask.request)?.run);
  ok(callers.every(({ signal }) => signal.aborted));
  await rejects(async () => callers[0]!.call(reply, { of: "x", text: "late" }), refused("over"));
  deepStrictEqual(bench.replies(), []);
});

test("a preview that is given up ends its caller at once", { tags: ["agent.offer"] }, async () => {
  const bench = await new Bench().open(), { program } = bench, left = new AbortController();
  let caller: Speaker | undefined;
  program.terms = (_, as) => { caller = as; return new Promise((_, reject) => as.signal.addEventListener("abort", () => reject(as.signal.reason), { once: true })); };
  const { createRequest } = await import("../../../src/contracts/agent.ts");
  const looking = bench.orbit.me.call(createRequest, bench.request(), { dry: true, signal: left.signal }).then(() => "offered", () => "given up");
  await bench.pass(50);
  strictEqual(caller?.signal.aborted, false);
  left.abort();
  strictEqual(await bench.soon(looking), "given up");
  strictEqual(caller?.signal.aborted, true);
});
