import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { appendFile, cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { compareVersions } from "../../../server/telemetry/report.ts";
import { pinned, Refusal, Store, Unavailable } from "../../../server/telemetry/store.ts";
import type { Message } from "../../../src/shared/usage.ts";
import { bad, good, today } from "../../shared/usage/examples.ts";
import { all, at, linesOf, map, newId, newStore, pin, scratch } from "./kit.ts";

const now = (): number => at(today);
const full = good["a day with use and an error"]!, quiet = good["a day on which Orbit was only open"]!;
const message = (more: Partial<Message> = {}): Message => ({ ...quiet, id: newId(), ...more });
const text = (more?: Partial<Message>): string => JSON.stringify(message(more));

test("a message that was answered with 204 lies on the disk once, also when it comes again, at the same time and after a restart", { tags: ["telemetry.send"] }, async t => {
  const { store, place, again } = await newStore(t, { now }), sent = Object.values(good).map(one => JSON.stringify({ ...one, id: newId() }));
  const twice = [...sent, ...sent], answers = await Promise.all(twice.map(body => store.take(body)));
  deepStrictEqual(answers, [...sent.map(() => ({ status: 204, repeated: false })), ...sent.map(() => ({ status: 204, repeated: true }))]);
  const other = again();
  for (const body of sent) deepStrictEqual(await other.take(body), { status: 204, repeated: true });
  deepStrictEqual((await linesOf(place.folder)).sort(), sent.sort());
});

test("nothing but the checked message is kept: no space, no line, no name that came twice", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now }), one = message();
  const body = JSON.stringify(one, null, 2).replace('"id":', '"id": "Salary review 2026",\n  "id":');
  strictEqual((await store.take(body)).status, 204);
  deepStrictEqual(await linesOf(place.folder), [JSON.stringify(one)]);
});

test("a refused message leaves nothing behind", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now });
  for (const { body } of Object.values(bad)) ok((await store.take(typeof body === "string" ? body : JSON.stringify(body))).status >= 400);
  deepStrictEqual(await readdir(place.folder + "/raw"), []);
});

test("half a line that a crash left is passed over and counted, and the same message can still arrive", { tags: ["telemetry.send"] }, async t => {
  const { store, place, again } = await newStore(t, { now }), file = place.folder + "/raw/" + quiet.day + ".jsonl", before = text(), cut = text(), after = text();
  await store.take(before);
  await appendFile(file, cut.slice(0, 100));
  const next = again();
  for (const body of [after, cut]) deepStrictEqual(await next.take(body), { status: 204, repeated: false });
  strictEqual(await readFile(file, "utf8"), [before, cut.slice(0, 100), after, cut, ""].join("\n"));
  await next.refresh();
  const [sums] = await all(next.sums());
  strictEqual(sums!.versions[quiet.version]!.messages, 3);
  deepStrictEqual([...next.broken], [[quiet.day, 1]]);
});

test("a whole line without its end is known, and the next one begins on a line of its own", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now }), [one, two] = [text(), text()];
  await writeFile(place.folder + "/raw/" + quiet.day + ".jsonl", one);
  deepStrictEqual([await store.take(one), await store.take(two)], [{ status: 204, repeated: true }, { status: 204, repeated: false }]);
  deepStrictEqual(await linesOf(place.folder), [one, two]);
});

test("a message that a failed flush left on the disk twice counts once", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now }), one = text();
  await writeFile(place.folder + "/raw/" + quiet.day + ".jsonl", [one, text(), one, ""].join("\n"));
  await store.refresh();
  strictEqual((await all(store.sums()))[0]!.versions[quiet.version]!.messages, 2);
});

const why = (wanted: string) => (error: unknown): boolean => error instanceof Unavailable && error.why === wanted;

test("without its own disk nothing is written, and it goes on by itself when the disk is back", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now }), away = place.folder + "-away";
  await store.take(text());
  await rename(place.folder, away);
  await rejects(store.take(text()), why("missing"));
  await mkdir(place.folder);
  await rejects(store.take(text()), why("missing"));
  await rejects(store.refresh(), why("missing"));
  deepStrictEqual(await readdir(place.folder), []);
  await cp(away, place.folder, { recursive: true });
  await writeFile(place.folder + "/store.json", '{"store":"another"}');
  await rejects(store.take(text()), why("missing"));
  strictEqual((await linesOf(place.folder)).length, 1);
  await rm(place.folder, { recursive: true });
  await rename(away, place.folder);
  strictEqual((await store.take(text())).status, 204);
  strictEqual((await linesOf(place.folder)).length, 2);
});

test("an ordinary folder on the disk of its parent is never taken for the disk", { tags: ["telemetry.send"] }, async t => {
  const { place } = await newStore(t);
  await rejects(pinned(place.folder), why("missing"));
  strictEqual(await new Store(place).trouble(), "missing");
  const folder = (await scratch(t)) + "/orbit-pulse";
  await rejects(Store.create({ ...place, folder }), why("missing"));
  await rejects(readdir(folder), { code: "ENOENT" });
});

test("below its spare room it takes nothing", { tags: ["telemetry.send"] }, async t => {
  const { place } = await newStore(t, { now }), store = new Store({ ...place, spare: 2 ** 60 }, { pin, now });
  await rejects(store.take(text()), why("full"));
  strictEqual(await store.trouble(), "full");
  deepStrictEqual(await readdir(place.folder + "/raw"), []);
});

test("a write that fails is answered with later, never makes a folder, and leaves nothing that stops the next one", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now }), body = text();
  await rm(place.folder + "/raw", { recursive: true });
  await rejects(store.take(body), why("broken"));
  await rejects(readdir(place.folder + "/raw"), { code: "ENOENT" });
  await mkdir(place.folder + "/raw");
  deepStrictEqual(await store.take(body), { status: 204, repeated: false });
});

test("a day in the future waits, whichever of the two clocks is wrong", { tags: ["telemetry.send"] }, async t => {
  let time = at("2026-12-20");
  const { store, place } = await newStore(t, { now: () => time }), honest = text(), early = text({ day: "2027-01-03" }), later = { status: 503, why: "future", at: "day", version: quiet.version };
  deepStrictEqual(await store.take(honest), later);
  time = now();
  deepStrictEqual(await store.take(honest), { status: 204, repeated: false }, "The server's clock was behind");
  deepStrictEqual(await store.take(early), later);
  time = at("2027-01-03");
  deepStrictEqual(await store.take(early), { status: 204, repeated: false }, "The sender's clock was ahead");
  deepStrictEqual(await linesOf(place.folder), [honest, early]);
});

test("one bad message or map never stops the sums or keeps a day open", { tags: ["telemetry.send"] }, async t => {
  let time = now();
  const { store, place } = await newStore(t, { now: () => time }), file = place.folder + "/raw/" + full.day + ".jsonl", version = "0.1.0-dev.25";
  await store.addBuild(JSON.stringify({ version, operations: ["search.find", "task.create"], modules: ["task"], reasons: ["failed", "too-long"] }), map);
  for (const body of [JSON.stringify(full), JSON.stringify({ ...full, id: newId(), version })]) strictEqual((await store.take(body)).status, 204);
  await appendFile(file, ["null", "7", "[]", "{}", JSON.stringify({ ...full, id: newId(), uses: 5 }), JSON.stringify({ ...full, id: newId(), errors: [{ at: 1 }] }), ""].join("\n"));
  await writeFile(place.folder + "/builds/" + version + ".map", "{ damaged");
  await store.refresh();
  const [sums] = await all(store.sums()), places = Object.values(sums!.versions).map(one => Object.values(one.errors).map(({ source }) => source[0]));
  deepStrictEqual(Object.values(sums!.versions).map(({ messages }) => messages), [1, 1]);
  deepStrictEqual(places, [["?"], ["main.js:1:623"]]);
  deepStrictEqual([...store.broken], [[full.day, 6]]);
  time = at("2027-02-01");
  await store.refresh();
  deepStrictEqual(await readdir(place.folder + "/raw"), []);
});

test("a day without a readable message is no day", { tags: ["telemetry.send"] }, async t => {
  let time = now();
  const { store, place } = await newStore(t, { now: () => time });
  await writeFile(place.folder + "/raw/" + quiet.day + ".jsonl", text().slice(0, 80));
  await store.refresh();
  deepStrictEqual([await readdir(place.folder + "/sums"), await all(store.look("2027-01-01", "2027-01-31"))], [[], []]);
  time = at("2027-02-01");
  await store.refresh();
  deepStrictEqual([await readdir(place.folder + "/raw"), await readdir(place.folder + "/sums")], [[], []]);
});

test("a release that is added or ended is known without a restart", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now }), body = text({ version: "0.1.0-dev.25" }), build = { version: "0.1.0-dev.25", operations: [], modules: [], reasons: [] };
  deepStrictEqual(await store.take(body), { status: 503, why: "version", at: "version", unannounced: "0.1.0-dev.25" });
  await store.addBuild(JSON.stringify(build), map);
  strictEqual((await store.take(body)).status, 204);
  await store.endBuild(build.version);
  deepStrictEqual(await store.take(text({ version: build.version })), { status: 410, why: "ended", at: "version", version: build.version });
  await rejects(store.endBuild("0.1.0-dev.99"), Refusal);
});

test("a release needs clean names, and a map that no text before main.js can shift", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t), build = { version: "0.1.0-dev.25", operations: ["task.create"], modules: ["task"], reasons: [] };
  for (const wrong of [{ ...build, version: "../x" }, { ...build, operations: ["<b>x</b>"] }, { ...build, reasons: undefined }, null, []])
    await rejects(store.addBuild(JSON.stringify(wrong), map), Refusal);
  for (const wrong of [{ ...JSON.parse(map), mappings: "AAAA" }, { ...JSON.parse(map), sourcesContent: undefined }, {}, null])
    await rejects(store.addBuild(JSON.stringify(build), JSON.stringify(wrong)), Refusal);
  ok(!(await store.builds()).has(build.version));
});

test("only so many messages are taken a day, by the clock of the server; what lies there already is still answered with 204", { tags: ["telemetry.send"] }, async t => {
  let time = now();
  const { store, place } = await newStore(t, { now: () => time, perDay: 2 }), one = text();
  const answers = [];
  for (const body of [one, text({ day: "2026-12-25" }), text(), one]) answers.push((await store.take(body)).status);
  deepStrictEqual(answers, [204, 204, 429, 204]);
  time += 86_400_000;
  strictEqual((await store.take(text())).status, 204);
  strictEqual((await linesOf(place.folder)).length, 3);
});

test("a day loses its messages when it is closed, and its sums stay", { tags: ["telemetry.send"] }, async t => {
  let time = at("2027-01-16", "23:59:59");
  const { store, place, again } = await newStore(t, { now: () => time });
  strictEqual((await store.take(text())).status, 204);
  await store.refresh();
  const [open] = await all(store.sums());
  strictEqual(open!.closed, false);
  strictEqual((await store.take(text())).status, 204);
  time += 1000;
  strictEqual((await store.take(text())).status, 400);
  await store.refresh();
  deepStrictEqual(await readdir(place.folder + "/raw"), []);
  for (const one of [store, again()]) {
    await one.refresh();
    const [closed] = await all(one.sums());
    deepStrictEqual([closed!.closed, closed!.versions[quiet.version]!.messages], [true, 2]);
  }
});

test("sums are made anew only for days that changed", { tags: ["telemetry.send"] }, async t => {
  const { store, place, again } = await newStore(t, { now }), file = place.folder + "/sums/" + quiet.day + ".json";
  strictEqual(await store.sumsFrom(), undefined);
  await store.take(text());
  await store.refresh();
  strictEqual(await store.sumsFrom(), now());
  ok(Date.now() - (await again().sumsFrom())! < 60_000, "After a restart the time of the file counts");
  await writeFile(file, "untouched");
  await store.refresh();
  strictEqual(await readFile(file, "utf8"), "untouched");
  await store.take(text());
  await Promise.all([store.refresh(), store.refresh()]);
  strictEqual((await all(store.sums()))[0]!.versions[quiet.version]!.messages, 2);
});

test("deleting takes a day, a version or everything out of messages and sums, also where the messages are gone", { tags: ["telemetry.send"] }, async t => {
  let time = at("2026-12-20");
  const { store, place } = await newStore(t, { now: () => time }), next = "0.1.0-dev.25", first = { day: true, week: true, month: true };
  await store.addBuild(JSON.stringify({ version: next, operations: [], modules: [], reasons: [] }), map);
  for (const day of ["2026-12-19", "2026-12-20"]) for (const version of [quiet.version, next]) await store.take(text({ day, version, first }));
  time = at("2027-01-04");
  await store.take(text({ day: "2027-01-03" }));
  await store.refresh();
  deepStrictEqual(await readdir(place.folder + "/raw"), ["2026-12-20.jsonl", "2027-01-03.jsonl"]);
  const seen = async (): Promise<unknown> => (await all(store.sums())).map(({ day, versions }) => [day, Object.keys(versions), Object.values(versions).map(one => one.first.month)]);
  const before = await seen();
  for (const none of ["0.1.0-dev.99", "toString", "__proto__"]) deepStrictEqual(await store.delete({ version: none }), []);
  deepStrictEqual(await seen(), before);
  deepStrictEqual(await store.delete({ version: next }), ["2026-12-19", "2026-12-20"]);
  deepStrictEqual(await seen(), [["2026-12-19", [quiet.version], [1]], ["2026-12-20", [quiet.version], [1]], ["2027-01-03", [quiet.version], [0]]]);
  ok((await linesOf(place.folder)).every(line => !line.includes(next)));
  await store.refresh();
  deepStrictEqual(await store.delete({ day: "2026-12-20" }), ["2026-12-20"]);
  deepStrictEqual(await seen(), [["2026-12-19", [quiet.version], [1]], ["2027-01-03", [quiet.version], [0]]]);
  deepStrictEqual(await store.delete({ version: quiet.version }), ["2026-12-19", "2027-01-03"]);
  deepStrictEqual([await readdir(place.folder + "/raw"), await readdir(place.folder + "/sums")], [[], []], "A day without versions is still there");
  await store.take(text({ day: "2027-01-03" }));
  await store.refresh();
  deepStrictEqual(await store.delete("all"), ["2027-01-03"]);
  deepStrictEqual([await readdir(place.folder + "/raw"), await readdir(place.folder + "/sums"), (await store.builds()).size], [[], [], 3]);
});

test("looking gives the same sums without writing them", { tags: ["telemetry.send"] }, async t => {
  const { store, place } = await newStore(t, { now });
  await store.take(JSON.stringify(full));
  const looked = await all(store.look("2027-01-01", "2027-01-31"));
  deepStrictEqual(await readdir(place.folder + "/sums"), []);
  await store.refresh();
  deepStrictEqual(looked, await all(store.sums()));
  deepStrictEqual(await all(store.look("2027-01-02", "2027-01-31")), []);
  deepStrictEqual(await all(store.messages("2027-01-01", "2027-01-01")), [JSON.stringify(full)]);
});

test("exporting while a day is closed misses nothing and doesn't fail", { tags: ["telemetry.send"] }, async t => {
  let time = at("2027-01-05");
  const { store, place } = await newStore(t, { now: () => time });
  const first = text({ day: "2027-01-04" }), second = text({ day: "2027-01-05" }), open = text({ day: "2027-01-20" });
  strictEqual((await store.take(first)).status, 204);
  strictEqual((await store.take(second)).status, 204);
  await writeFile(place.folder + "/raw/2027-01-03.jsonl", first.slice(0, 40));
  time = at("2027-01-21");
  strictEqual((await store.take(open)).status, 204);

  const looked = store.look("2027-01-01", "2027-01-31");
  const got = [(await looked.next()).value!];
  strictEqual(got[0]!.day, "2027-01-04");
  await store.refresh();
  for await (const one of looked) got.push(one);
  deepStrictEqual(got.map(one => [one.day, one.versions[quiet.version]!.messages]), [["2027-01-04", 1], ["2027-01-05", 1], ["2027-01-20", 1]]);

  time = at("2027-01-22");
  const closing = text({ day: "2027-01-06" }), later = text({ day: "2027-01-22" });
  await writeFile(place.folder + "/raw/2027-01-05.jsonl", text({ day: "2027-01-05" }) + "\n");
  await writeFile(place.folder + "/raw/2027-01-06.jsonl", closing + "\n");
  await writeFile(place.folder + "/raw/2027-01-02.jsonl", closing.slice(0, 40));
  strictEqual((await store.take(later)).status, 204);
  const raw = store.messages("2027-01-01", "2027-01-31");
  const exported = [(await raw.next()).value!];
  await store.refresh();
  for await (const line of raw) exported.push(line);
  ok(exported.includes(open) && exported.includes(later));
  ok(!exported.includes(closing));

  const away = place.folder + "-away", dying = store.look("2027-01-01", "2027-01-31");
  await dying.next();
  await rename(place.folder, away);
  t.after(() => rename(away, place.folder).catch(() => undefined));
  await rejects((async () => { for await (const _ of dying) undefined; })(), why("missing"));
});

test("versions are ordered as they came out", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual(["0.1.0", "0.1.0-dev.24", "0.0.12", "0.1.0-dev.9", "0.1.1-dev.1"].sort(compareVersions), ["0.0.12", "0.1.0-dev.9", "0.1.0-dev.24", "0.1.0", "0.1.1-dev.1"]);
});
