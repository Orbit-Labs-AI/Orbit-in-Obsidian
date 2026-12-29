import { deepEqual, doesNotMatch, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { choose, chooseAccount, deleteConsent, listAccounts, listUsage } from "../../../src/contracts/model.ts";
import { find, type Answer } from "../../../src/contracts/search.ts";
import { addSecret, EMBEDS, openSenses } from "./senses.ts";

type Search = Awaited<ReturnType<typeof openSenses>>;
const notes = { "Beacon.md": "whale harbour telescope" };
const files = (answer: Answer) => answer.found.map(hit => hit.file);
const usage = async (s: Search) => {
  const { cost, lines } = (await s.soon(s.me().call(listUsage, {}))).out;
  return { cost, requests: lines.reduce((sum, line) => sum + line.requests, 0) };
};

function holdKey(s: Search) {
  const key = Promise.withResolvers<void>(), before = s.keychain.asks;
  s.keychain.waits = key.promise;
  return {
    release: key.resolve,
    async waiting() {
      for (let turn = 0; turn < 40 && s.keychain.asks === before; turn++) await s.pass(25);
      ok(s.keychain.asks > before, "the vector request must have reached the keychain");
    },
  };
}

test("asking for meaning does not grant permission; even after permission a private item stays local", async t => {
  const s = await openSenses(t, { notes });
  const key = await s.add();
  await s.press(addSecret, { title: "whale pocketmarker", private: true });
  const input = { words: "whale", meaning: true };
  deepEqual(files(await s.look(input)), ["Beacon.md"]);
  await s.press(choose, { work: "vectors", model: `${key}/${EMBEDS}` });
  deepEqual(files(await s.look(input)), ["Beacon.md"]);
  await s.pass(2000);
  deepEqual(s.sent(), []);
  deepEqual(await usage(s), { cost: 0, requests: 0 });
  await s.agree("vectors");
  await s.made();
  match(JSON.stringify(await s.look({ ...input, private: true })), /pocketmarker/);
  doesNotMatch(JSON.stringify(await s.look(input)), /pocketmarker/);
  match(s.sent().join(" "), /harbour/);
  doesNotMatch(s.sent().join(" "), /pocketmarker/);
});

for (const action of ["withdraw consent", "clear the model", "switch payer"] as const) {
  test(`while the keychain is waiting, ${action}: the old query cannot leave or count`, async t => {
    const s = await openSenses(t, { notes });
    const key = await s.add({ keyed: true });
    const { accounts } = (await s.soon(s.me().call(listAccounts, { provider: key }))).out;
    const original = accounts.find(a => a.inUse)!.account;
    const other = action === "switch payer" ? await s.connect(key, "second-synthetic-test-key") : undefined;
    if (other) await s.press(chooseAccount, { account: original });
    await s.look({ words: "whale", meaning: false });
    await s.use("vectors", key);
    await s.made();
    const before = await usage(s), count = s.sent().length;
    const keychain = holdKey(s);
    const pending = s.me().call(find, { words: "harbour", meaning: true });
    try {
      await keychain.waiting();
      if (other) await s.press(chooseAccount, { account: other });
      else if (action === "withdraw consent") await s.press(deleteConsent, { account: original });
      else await s.press(choose, { work: "vectors", model: null });
    } finally {
      keychain.release();
    }
    ok(files((await s.soon(pending)).out).includes("Beacon.md"));
    await s.pass(1000);
    deepEqual(s.sent().slice(count), []);
    deepEqual(await usage(s), before);
  });
}

test("closing a folder while its fresh passage waits for a key keeps it out of the batch", async t => {
  const s = await openSenses(t, { notes });
  await s.look("whale");
  await s.use("vectors", await s.add({ keyed: true }));
  await s.made();
  await s.pass(31_000);
  const before = await usage(s);
  const keychain = holdKey(s);
  s.write("Diary/Today.md", "whale diarymarker");
  try {
    await keychain.waiting();
    await s.closes("Diary");
  } finally {
    keychain.release();
  }
  await s.pass(3000);
  doesNotMatch(s.sent().join(" "), /diarymarker/);
  deepEqual(await usage(s), before);
  const answer = await s.look("cetacean");
  ok(files(answer).includes("Beacon.md"));
  doesNotMatch(JSON.stringify(answer), /diarymarker|Diary\/Today/);
});

test("editing one note and removing another retires both old meanings without resending a third note", async t => {
  const s = await openSenses(t, { notes: { "A.md": "whale", "B.md": "whales", "C.md": "telescope" } });
  await s.look("whale");
  await s.use("vectors", await s.add({ keyed: true }));
  await s.made();
  await s.pass(31_000);
  const first = files(await s.look("cetacean"));
  ok(first.includes("A.md") && first.includes("B.md"));
  const count = s.sent().length;
  const keychain = holdKey(s);
  s.write("A.md", "storm draftmarker");
  try {
    await keychain.waiting();
    s.write("A.md", "storm");
    s.remove("B.md");
    await s.pass(1000);
    const current = await s.look({ words: "storm", meaning: false });
    deepEqual(files(current), ["A.md"]);
    doesNotMatch(JSON.stringify(current), /draftmarker/);
  } finally {
    keychain.release();
  }
  await s.pass(2000);
  await s.made();
  doesNotMatch(s.sent().slice(count).join(" "), /draftmarker/);
  match(s.sent().slice(count).join(" "), /storm/);
  doesNotMatch(s.sent().slice(count).join(" "), /telescope|whale/);
  ok(!files(await s.look("cetacean")).some(file => file === "A.md" || file === "B.md"));
  ok(files(await s.look("rain")).includes("A.md"));
  ok(files(await s.look("binoculars")).includes("C.md"));
});

test("identical words on the same disk do not borrow another person's vectors or consent", async t => {
  const first = await openSenses(t, { notes, person: "alba" });
  await first.look("whale");
  await first.use("vectors", await first.add());
  await first.made();
  await first.pass(1000);
  ok(first.disk.size("notes") > 0);
  await first.close();
  const next = await openSenses(t, { notes, person: "bea", disk: first.disk });
  const key = await next.add();
  ok(!files(await next.look({ words: "cetacean", meaning: true })).includes("Beacon.md"));
  deepEqual(next.sent(), []);
  await next.use("vectors", key);
  await next.made();
  match(next.sent().join(" "), /harbour/);
  ok(files(await next.look("cetacean")).includes("Beacon.md"));
});

test("word hits appear while a model is silent and remain usable after cancellation or refusal", async t => {
  const s = await openSenses(t, { notes });
  await s.look("whale");
  await s.use("vectors", await s.add());
  await s.made();
  const before = s.sent().length;
  s.server.mood = "silent";
  const call = s.me().call(find, { words: "whale", meaning: true });
  const visible: Answer[] = [];
  const showing = (async () => {
    for await (const step of call) visible.push(step);
    return (await call).out;
  })().catch((error: unknown) => {
    equal((error as { code: string }).code, "cancelled");
    return undefined;
  });
  await s.pass(800);
  const seen = visible.some(step => files(step).includes("Beacon.md"));
  const sent = s.sent().slice(before).some(text => text.includes("whale"));
  call.cancel();
  await s.soon(showing);
  ok(sent && seen, "words are visible before a response to the dispatched query");
  const count = s.sent().length;
  ok(files(await s.look({ words: "harbour", meaning: false })).includes("Beacon.md"));
  equal(s.sent().length, count);
  s.server.mood = 503;
  ok(files(await s.look({ words: "telescope", meaning: true })).includes("Beacon.md"));
  match(s.sent().slice(count).join(" "), /telescope/);
});
