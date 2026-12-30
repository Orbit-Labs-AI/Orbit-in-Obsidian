import { ok, rejects, strictEqual } from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { hosts, sampleKeys, StandInProviders } from "./accounts.ts";

test("the stand-in provider streams over its own address: words arrive while it is open, a cut breaks it, and it notices who leaves", { tags: ["alphaino.live-answer"] }, async t => {
  const providers = new StandInProviders(), at = await providers.serve();
  t.after(() => at.close());
  const ask = async () => {
    const leave = new AbortController(), sent = request({
      port: at.port, method: "POST", path: "/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse", signal: leave.signal,
      headers: { "x-stand-in-host": hosts.google, "x-goog-api-key": sampleKeys.google, "content-type": "application/json" },
    });
    sent.on("error", () => undefined);
    const answer = new Promise<import("node:http").IncomingMessage>(resolve => sent.on("response", resolve));
    sent.end(JSON.stringify({ contents: [] }));
    const asking = await providers.next(), out = (await answer).setEncoding("utf8")[Symbol.asyncIterator]();
    return { asking, leave, status: (await answer).statusCode, more: async () => (await out.next()).value as string | undefined };
  };
  const whole = await ask();
  whole.asking.say("In ");
  ok((await whole.more())?.includes('"text":"In "'));
  whole.asking.end({ read: 5, written: 2 });
  ok((await whole.more())?.includes('"candidatesTokenCount":2'));
  strictEqual(await whole.more(), undefined);
  const broken = await ask();
  broken.asking.say("In ");
  await broken.more();
  broken.asking.cut();
  await rejects(broken.more());
  const left = await ask();
  left.leave.abort();
  for (let turn = 0; turn < 200 && !left.asking.left; turn++) await new Promise(setImmediate);
  ok(left.asking.left);
});

test("StandInProviders.next returns queued requests after earlier awaited requests", async () => {
  const providers = new StandInProviders();
  const post = (tag: string) => providers.answer({
    url: `https://${hosts.google}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`,
    headers: { "x-goog-api-key": sampleKeys.google },
    body: JSON.stringify({ tag }),
  }, new AbortController().signal);

  const firstP = providers.next();
  await post("first");
  const first = await firstP;
  strictEqual(first.parsed.tag, "first");
  first.end();

  await post("second");
  const second = await providers.next();
  strictEqual(second.parsed.tag, "second");
  second.end();

  await post("third");
  const thirdP = providers.next();
  const fourthP = providers.next();
  const third = await thirdP;
  strictEqual(third.parsed.tag, "third");
  third.end();

  await post("fourth");
  const fourth = await fourthP;
  strictEqual(fourth.parsed.tag, "fourth");
  fourth.end();
});
