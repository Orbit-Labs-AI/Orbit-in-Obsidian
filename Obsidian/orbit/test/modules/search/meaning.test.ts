import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { choose, chooseAccount, deleteConsent, deleteServer, exchanges, servers } from "../../../src/contracts/model.ts";
import { find } from "../../../src/contracts/search.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { VectorDisk } from "../../kit/vectors.ts";
import { addSecret, EMBEDS, openSenses, titles, why } from "./senses.ts";

const vault = {
  "Sea/Whale.md": "# Resting\n\nWhales rest with one half of the brain awake.",
  "Sea/鲸鱼.md": "鲸鱼睡觉时只有一半的大脑休息。",
  "Harbour/Pier.md": "The budget for the new pier is 4,000 euros.",
  "Harbour/望远镜.md": "望远镜可以从办公室借用两周。",
  "Personal/Storm.md": "A storm over the roof, all night.",
  "Kitchen/Oven.md": "Baking takes an hour.",
};
const question = "cetacean nap", tags = { tags: ["search.meaning"] };
/** Everything is chosen and agreed to, and every note has its vector. */
async function opened(t: TestContext, options: Parameters<typeof openSenses>[1] & { readonly keyed?: boolean } = {}) {
  const it = await openSenses(t, { notes: vault, ...options }), key = await it.add({ keyed: options.keyed ?? false });
  await it.use("vectors", key);
  await it.pass(31_000);
  await it.look("harbour");
  await it.made();
  return { ...it, key };
}
type Opened = Awaited<ReturnType<typeof opened>>;
const told = (texts: readonly string[], ...words: readonly string[]) => words.filter(word => texts.some(text => text.includes(word)));

test("nothing leaves and nothing is made until a person has chosen a model and agreed, and the search by words is whole", { tags: ["search.meaning", "model.search-models", "model.disclosure"] }, async t => {
  const it = await openSenses(t, { notes: vault });
  deepStrictEqual(titles(await it.look("whales")), ["Whale"]);
  const plain = await it.look(question);
  deepStrictEqual([plain.found.length, plain.complete, why(plain).includes("meaning-off")], [0, true, false]);
  ok(why(await it.look({ words: question, meaning: true })).includes("meaning-off"));
  const key = await it.add();
  await it.press(choose, { work: "vectors", model: `${key}/${EMBEDS}` });
  ok(why(await it.look({ words: question, meaning: true })).includes("meaning-off"));
  await it.pass(120_000);
  strictEqual(await it.ready(), null);
  deepStrictEqual([it.server.asks("/embeddings").length, it.disk.homes.size, [...it.me().all(exchanges)].length], [0, 0, 0]);
});

test("notes are found by what they mean, in the other language too, and those with the words stand first", tags, async t => {
  const it = await opened(t), status = await it.ready();
  deepStrictEqual(status, { model: status!.model, here: true, ready: 6, all: 6, waits: null });
  const both = await it.look(question);
  deepStrictEqual(titles(both).toSorted(), ["Whale", "鲸鱼"]);
  deepStrictEqual([both.found.every(({ matches }) => matches === 0), both.complete, both.all.matches, why(both).filter(one => one.startsWith("meaning"))], [true, true, 0, []]);
  match(both.found.find(({ title }) => title === "Whale")!.places[0]!.excerpt, /Whales rest/);
  const words = await it.look("鲸鱼 休息");
  deepStrictEqual(words.found.map(({ title, matches }) => [title, matches > 0]), [["鲸鱼", true], ["Whale", false]]);
  deepStrictEqual(titles(await it.look({ words: question, meaning: false })), []);
  ok([...it.me().all(exchanges)].length > 0);
});

test("a person first sees what is found by words, and then the same with what means the same", tags, async t => {
  const it = await opened(t), steps = await it.steps({ words: "鲸鱼 休息" });
  deepStrictEqual(titles(steps[0]!), ["鲸鱼"]);
  ok(steps.slice(0, -1).every(({ complete }) => !complete));
  deepStrictEqual([titles(steps.at(-1)!), steps.at(-1)!.complete], [["鲸鱼", "Whale"], true]);
});

test("quotes, minus and filters bind what is found by meaning too", tags, async t => {
  const it = await opened(t), found = async (words: string) => titles(await it.look(words)).toSorted();
  deepStrictEqual(await found(`${question} -brain`), ["鲸鱼"]);
  deepStrictEqual(await found(`${question} "one half"`), ["Whale"]);
  deepStrictEqual(await found(`${question} path:Harbour`), []);
  deepStrictEqual(await found(`${question} file:鲸鱼`), ["鲸鱼"]);
  deepStrictEqual(titles(await it.look({ words: question, path: "Harbour" })), []);
  const asked = it.sent().length;
  deepStrictEqual(await found("path:Sea"), ["Whale", "鲸鱼"]);
  strictEqual(it.sent().length, asked);
});

test("an edit sends only what changed, and another start sends nothing again", tags, async t => {
  const it = await opened(t), before = it.sent().length;
  it.write("Sea/Whale.md", `${vault["Sea/Whale.md"]}\n\n# Food\n\nThey eat krill in summer.`);
  await it.pass(2_000);
  await it.made();
  const added = it.sent().slice(before);
  deepStrictEqual([added.length, told(added, "krill", "half of the brain")], [1, ["krill"]]);
  await it.close();
  await it.begin();
  await it.look("harbour");
  await it.made();
  deepStrictEqual(it.sent().slice(before + 1).filter(text => !text.includes("harbour")), []);
  deepStrictEqual(titles(await it.look(question)).toSorted(), ["Whale", "鲸鱼"]);
});

test("a folder that search leaves out is never sent, and closing one later takes its vectors from the disk", tags, async t => {
  const it = await openSenses(t, { notes: vault });
  await it.closes("Personal");
  await it.use("vectors", await it.add());
  await it.look("harbour");
  strictEqual((await it.made()).all, 5);
  deepStrictEqual(told(it.sent(), "storm", "Storm", "Personal"), []);
  const kept = it.disk.size("notes");
  await it.closes("Personal", "Sea");
  await it.pass(5_000);
  deepStrictEqual(titles(await it.look(question)).filter(title => title === "Whale" || title === "鲸鱼"), []);
  await it.pass(5_000);
  strictEqual(it.disk.size("notes"), kept - 2);
  it.remove("Harbour/Pier.md");
  await it.pass(10_000);
  strictEqual(it.disk.size("notes"), kept - 3);
});

const meanwhile: readonly (readonly [string, (it: Opened, account: `account:${string}`, other?: `account:${string}`) => Promise<unknown>])[] = [
  ["its folder is closed", it => it.closes("Sea")],
  ["the yes is taken back", (it, account) => it.press(deleteConsent, { account })],
  ["another account is to pay", (it, _account, other) => it.press(chooseAccount, { account: other! })],
  ["no model is chosen any more", it => it.press(choose, { work: "vectors", model: null })],
  ["the note is deleted", async it => { it.remove("Sea/Whale.md"); await it.pass(1_000); }],
];
for (const [what, change] of meanwhile) test(`words that wait for the key stay here when ${what} meanwhile`, { tags: ["search.meaning", "model.own-server", "model.disclosure"] }, async t => {
  const it = await opened(t, { keyed: true }), account = [...it.me().all(exchanges)][0]!.account as `account:${string}`;
  let other: `account:${string}` | undefined;
  if (what === "another account is to pay") {
    other = await it.connect(it.key, "another-sample-key-not-real");
    await it.press(chooseAccount, { account });
  }
  const asked = it.server.asked.length, keyAsks = it.keychain.asks, hold = Promise.withResolvers<void>();
  it.keychain.waits = hold.promise;
  it.write("Sea/Whale.md", "Whales dive to 2,000 metres.");
  await it.pass(3_000);
  ok(it.keychain.asks > keyAsks);
  strictEqual(it.server.asked.length, asked);
  const changing = change(it, account, other);
  await it.pass(1_000);
  hold.resolve();
  await it.soon(changing);
  await it.pass(20_000);
  deepStrictEqual(told(it.server.asked.slice(asked).map(({ body }) => JSON.stringify(body) ?? ""), "2,000 metres"), []);
});

test("tasks are found by meaning, private things are never sent, and what is deleted is found no more", tags, async t => {
  const it = await opened(t);
  const lens = (await it.soon(it.me().call(createTask, { title: "Lend the binoculars to Ada" }))).out.tasks[0]!;
  await it.press(addSecret, { title: "Password of the safe", private: true });
  for (const words of ["望远镜 借", "口令", "望远镜 借"]) { await it.look({ words, private: true }); await it.look(words); await it.pass(3_000); }
  deepStrictEqual(told(it.sent(), "binoculars", "safe"), ["binoculars"]);
  ok(titles(await it.look("望远镜 借")).includes("Lend the binoculars to Ada"));
  ok(!titles(await it.look({ words: "口令", private: true })).includes("Password of the safe"));
  ok(titles(await it.look({ words: "safe", private: true })).includes("Password of the safe"));
  await it.soon(it.me().call(deleteTask, { tasks: [lens] }, { press: it.here.orbit.press(), expect: it.me().get(tasks, lens)!.$.revision }));
  await it.pass(1_000);
  ok(!titles(await it.look("望远镜 借")).includes("Lend the binoculars to Ada"));
});

test("what an agent looks for goes to a program on this computer, and never to one elsewhere", tags, async t => {
  const here = await opened(t);
  deepStrictEqual(titles(await here.look(question, here.agent())).toSorted(), ["Whale", "鲸鱼"]);
  const there = await opened(t, { server: new StandInServer("https://models.example.org") }), asked = there.sent().length;
  strictEqual((await there.ready())!.here, false);
  const answer = await there.look({ words: question, meaning: true }, there.agent());
  deepStrictEqual([titles(answer), why(answer).includes("meaning-off"), there.sent().length], [[], true, asked]);
  deepStrictEqual(titles(await there.look(question)).toSorted(), ["Whale", "鲸鱼"]);
  strictEqual(there.sent().length, asked + 1);
});

test("a server that is gone leaves the words found, says so, and is asked again later by itself", { tags: ["search.meaning", "model.why-not"] }, async t => {
  const it = await opened(t);
  it.server.mood = "gone";
  const answer = await it.look("鲸鱼 休息");
  deepStrictEqual([titles(answer), answer.complete, why(answer).includes("meaning-silent")], [["鲸鱼"], true, true]);
  it.write("Sea/Seal.md", "Seals nap on the sand.");
  await it.pass(5_000);
  const stopped = await it.ready();
  deepStrictEqual([stopped!.ready, stopped!.all], [6, 7]);
  match(stopped!.waits!.en, /tries again later/);
  match(stopped!.waits!.zh, /稍后会自动再试/);
  it.server.mood = "answers";
  await it.pass(60_000);
  strictEqual((await it.made()).waits, null);
  it.server.mood = "silent";
  const start = it.world.now, late = await it.look("whales nap");
  ok(why(late).includes("meaning-silent"));
  ok(it.world.now - start < 17_000);
});

test("a question that is given up ends its request, and typing on sends no half-typed question", tags, async t => {
  const it = await opened(t), before = it.sent().length;
  const begin = (words: string) => {
    const end = new AbortController(), call = it.me().call(find, { words }, { signal: end.signal });
    return { end, ended: call.then(() => "answered", () => "stopped") };
  };
  for (const words of ["ce", "ceta", "cetac"]) { const { end } = begin(words); await it.pass(150); end.abort(); }
  await it.pass(2_000);
  strictEqual(it.sent().length, before);
  let isOpen = false;
  const answer = it.server.answer.bind(it.server);
  it.server.mood = "silent";
  it.server.answer = async (request, signal) => { isOpen = true; signal.addEventListener("abort", () => { isOpen = false; }); return answer(request, signal); };
  const { end, ended } = begin(question);
  await it.pass(1_000);
  deepStrictEqual([it.sent().length, isOpen], [before + 1, true]);
  end.abort();
  await it.pass(200);
  deepStrictEqual([await it.soon(ended), isOpen], ["stopped", false]);
});

test("one text that the model refuses is left out alone, and is not asked again", tags, async t => {
  const it = await openSenses(t, { notes: { ...vault, "Kitchen/Poison.md": "Belladonna is a poison." } });
  it.server.before = path => { if (path === "/embeddings") it.server.mood = it.server.asked.at(-1)!.body.input.some((text: string) => text.includes("poison")) ? 400 : "answers"; };
  await it.use("vectors", await it.add());
  await it.look("harbour");
  await it.made();
  const asked = it.sent().length;
  await it.pass(120_000);
  strictEqual(it.sent().length, asked);
  deepStrictEqual(titles(await it.look(question)).toSorted(), ["Whale", "鲸鱼"]);
  deepStrictEqual(titles(await it.look("belladonna")), ["Poison"]);
});

test("a model that refuses every text is given up after a few requests, with words that say so", tags, async t => {
  const it = await openSenses(t, { notes: vault }), key = await it.add();
  it.server.mood = 400;
  await it.use("vectors", key);
  await it.look({ words: "harbour", meaning: false });
  await it.pass(300_000);
  ok(it.server.asks("/embeddings").length < 10);
  const { waits } = (await it.ready())!;
  match(waits!.en, /can't be used to find by meaning/);
  match(waits!.zh, /不能用来按意思查找/);
  deepStrictEqual(titles(await it.look("whales")), ["Whale"]);
});

test("a device that can't keep vectors makes no more of them", tags, async t => {
  const disk = new VectorDisk();
  disk.isFull = true;
  const it = await openSenses(t, { notes: vault, disk });
  await it.use("vectors", await it.add());
  await it.look({ words: "harbour", meaning: false });
  await it.pass(5_000);
  match((await it.ready())!.waits!.en, /can't keep the vectors/);
  const asked = it.sent().length;
  for (let one = 0; one < 5; one++) it.write(`New/${one}.md`, `Another note, number ${one}.`);
  await it.pass(120_000);
  strictEqual(it.sent().length, asked);
});

test("another model under the same name is noticed, and no text is sent over and over", tags, async t => {
  const it = await opened(t), answer = it.server.answer.bind(it.server);
  it.server.answer = async (request, signal) => {
    const reply = await answer(request, signal);
    if (!request.url.endsWith("/embeddings") || !("body" in reply)) return reply;
    const said = JSON.parse(new TextDecoder().decode(reply.body as Uint8Array));
    for (const row of said.data) row.embedding = row.embedding.slice(0, 20);
    return { ...reply, body: new TextEncoder().encode(JSON.stringify(said)) };
  };
  const before = it.sent().length;
  it.write("Sea/Seal.md", "Seals nap on the sand.");
  await it.pass(300_000);
  strictEqual(it.sent().length, before + 1);
  match((await it.ready())!.waits!.en, /another model under the name/);
  const found = await it.look(question);
  deepStrictEqual([titles(found), why(found).includes("meaning-partly")], [[], true]);
});

test("a second page has the same order and asks the model nothing again", tags, async t => {
  const it = await opened(t), first = await it.look({ words: question, limit: 1 }), asked = it.sent().length;
  ok(first.next);
  const second = await it.look({ words: question, limit: 1, after: first.next });
  deepStrictEqual([...titles(first), ...titles(second)].toSorted(), ["Whale", "鲸鱼"]);
  deepStrictEqual([second.next, it.sent().length], [null, asked]);
});

test("choosing no model deletes every vector on this device, and removing the server stops all", { tags: ["search.meaning", "model.search-models", "model.own-server"] }, async t => {
  const it = await opened(t), asked = it.server.asked.length;
  ok(it.disk.size("notes") >= 6);
  await it.press(choose, { work: "vectors", model: null });
  await it.pass(2_000);
  deepStrictEqual([it.disk.homes.size, await it.ready()], [0, null]);
  await it.use("vectors", it.key);
  await it.made();
  await it.soon(it.me().call(deleteServer, { server: it.key }, { press: it.here.orbit.press(), expect: it.me().get(servers, it.key)!.$.revision }));
  await it.pass(1_000);
  const later = it.server.asked.length;
  ok(later > asked);
  it.write("Sea/Whale.md", "Whales dive.");
  await it.look(question);
  await it.pass(30_000);
  deepStrictEqual([it.server.asked.length, await it.ready()], [later, null]);
});

test("a phone searches words, names and pinyin, and says that finding by meaning needs a computer", tags, async t => {
  const it = await openSenses(t, { notes: vault, form: "phone" });
  deepStrictEqual(titles(await it.look("whales")), ["Whale"]);
  ok(why(await it.look({ words: question, meaning: true })).includes("meaning-on-computer"));
  strictEqual(it.server.asked.length, 0);
});
