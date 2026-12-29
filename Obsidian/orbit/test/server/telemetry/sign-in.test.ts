import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { Attempts } from "../../../server/telemetry/attempts.ts";
import { caps } from "../../../server/telemetry/server.ts";
import { lock, markOf, traceOf } from "../../../server/telemetry/settings.ts";
import { route } from "../../../src/shared/usage.ts";
import { ask, send, signIn, text, words, world } from "./http.ts";

/** Long enough for a busy machine. Behind sixty guesses in one line it was fourteen seconds. */
const soon = 4_000;
const pause = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms); });
async function timed<T>(job: Promise<T>): Promise<{ got: T; ms: number }> {
  const began = performance.now();
  return { got: await job, ms: performance.now() - began };
}
/** Announces a body and never sends it. Comes again as soon as it is cut. */
function silent(t: TestContext, port: number, path: string, count: number, length = 500): void {
  const open = new Set<Socket>();
  let going = true;
  const one = (): void => {
    const socket = connect(port, "127.0.0.1");
    open.add(socket);
    socket.on("error", () => undefined).on("close", () => { open.delete(socket); if (going) setTimeout(one, 20); }).resume();
    socket.write("POST " + path + " HTTP/1.1\r\nhost: x\r\ncontent-length: " + length + "\r\n\r\n");
  };
  for (let i = 0; i < count; i++) one();
  t.after(() => { going = false; for (const socket of open) socket.destroy(); });
}
/** Most of the maintainer's requests are answered while strangers hold what they can, and one of his first attempts signs him in. */
async function reaches(port: number): Promise<void> {
  await pause(500);
  let answered = 0;
  for (let i = 0; i < 20; i++) { answered += await ask(port, "GET", "/").then(({ status }) => Number(status === 200), () => 0); await pause(25); }
  ok(answered >= 12, answered + " of 20 requests were answered");
  let status = 0;
  for (let i = 0; i < 5 && status !== 303; i++) status = await signIn(port).then(got => got.status, () => 0);
  strictEqual(status, 303);
}

test("a stranger who tries one phrase after the other doesn't keep the right one waiting", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t);
  let going = true, tried = 0;
  const strangers = Array.from({ length: 60 }, async (_, i) => {
    for (let n = 0; going; n++) {
      ok([403, 429].includes((await signIn(port, "guess " + i + " number " + n + " of many")).status));
      tried++;
      await pause(20);
    }
  });
  await pause(400);
  const { got, ms } = await timed(signIn(port));
  going = false;
  await Promise.all(strangers);
  strictEqual(got.status, 303);
  ok(ms < soon && tried >= strangers.length, "It took " + Math.round(ms) + " ms beside " + tried + " guesses");
});

test("who hangs up, sends too much or nothing at all doesn't keep the maintainer out", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t);
  strictEqual((await ask(port, "POST", "/sign-in", { body: "phrase=" + "x".repeat(1_000) })).status, 413);
  for (const path of ["/sign-in", "/sign-out", "/health", "/nothing"]) silent(t, port, path, 40);
  await reaches(port);
});

for (const [what, length] of [["however slowly they come", 500], ["also while the answer to one that is too long still goes out", 9_999_999]] as const)
  test("messages leave connections free for the maintainer, " + what, { tags: ["telemetry.send"] }, async t => {
    let time = 0;
    const { port } = await world(t, { now: () => time += 1_000 });
    ok(caps.receiving <= 90 && caps.connections === 100);
    silent(t, port, route, 260, length);
    await reaches(port);
  });

const phrase = await lock(words);
/** Wrong phrases that have the mark of the right one by chance, one in 4,096. */
function lucky(count: number): string[] {
  const found: string[] = [];
  for (let n = 0; found.length < count; n++) if (markOf(traceOf("wrong " + n, phrase.salt)) === phrase.mark) found.push("wrong " + n);
  return found;
}
const here = (): boolean => false;

test("a wrong phrase that passes the mark is hashed once, however often it comes, and never fills the line", { tags: ["telemetry.send"] }, async () => {
  const attempts = new Attempts(), [one, ...others] = lucky(8) as [string, ...string[]];
  strictEqual(await attempts.judge(one, phrase, here), "wrong");
  const many = await timed(Promise.all(Array.from({ length: 500 }, () => attempts.judge(one, phrase, here))));
  deepStrictEqual([...new Set(many.got)], ["wrong"]);
  ok(many.ms < 500, Math.round(many.ms) + " ms");
  strictEqual(await attempts.judge(words, phrase, here), "right");

  const full = await Promise.all(others.map(other => attempts.judge(other, phrase, here)));
  deepStrictEqual(full, ["wrong", "wrong", "wrong", "wrong", "busy", "busy", "busy"]);
  strictEqual(await attempts.judge(words, phrase, here), "right");
});

test("only so many wrong phrases are remembered, and the oldest is forgotten first", { tags: ["telemetry.send"] }, async () => {
  const attempts = new Attempts(2), [one, two, three] = lucky(3) as [string, string, string], hashed: string[] = [];
  for (const phrased of [one, two, three, three, two, one, one]) strictEqual(await attempts.judge(phrased, phrase, () => { hashed.push(phrased); return false; }), "wrong");
  deepStrictEqual(hashed, [one, two, three, one]);
});

test("who has hung up leaves the line before any work is done", { tags: ["telemetry.send"] }, async () => {
  const attempts = new Attempts(), [first, ...gone] = lucky(4) as [string, ...string[]], one = await timed(attempts.judge(first, phrase, here));
  const left = await timed(Promise.all(gone.map(other => attempts.judge(other, phrase, () => true))));
  ok(left.ms < one.ms, Math.round(left.ms) + " ms for three who left, " + Math.round(one.ms) + " for one who stayed");
  strictEqual(await attempts.judge(words, phrase, () => true), "wrong");
});

test("eighty true messages at once are all taken beside the maintainer", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t), statuses = (await Promise.all(Array.from({ length: 80 }, () => send(port, text())))).map(({ status }) => status);
  deepStrictEqual([...new Set(statuses)], [204]);
  strictEqual((await signIn(port, words)).status, 303);
});
