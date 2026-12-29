import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { changed, getProperties, handOver, handovers, saveHandover, updatePeople, updateProperties, type PropertyHost } from "../../../src/contracts/property.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { handoverHistory } from "../../../src/modules/property/owner.ts";
import { people } from "../../../src/modules/property/people.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { PropertyDesk } from "./desk.ts";

async function refuses(desk: PropertyDesk, call: PromiseLike<unknown>, code: string) {
  const why = await desk.world.finish(Promise.resolve(call).then(() => null, (error: unknown) => error));
  assert.ok(why instanceof Refusal, String(why));
  assert.equal(why.code, code);
}

test("property.transfer-owner: no caller can save an unprepared handover", { tags: ["property.transfer-owner"] }, async () => {
  const desk = await new PropertyDesk(() => ({ saveHandover: handoverHistory().save }), "team").start();
  await refuses(desk, desk.orbit.me.call(saveHandover, { handover: "handover:invented" }), "not-prepared");
});

const path = "Projects/Delta.md";
const body = "# Delta\n\nThe coast retreats.\n";
const note = (head: string) => "---\n" + head + "\ncolour: blue # keep\n---\n" + body;
const original = note("Author: [ada, cy]\nOwner: ada\nReviewer: [old, cy]");
const members = ["ada", "bo", "cy", "old"].map(key => ({ key, name: "Alex", left: key === "old" }));

async function open(text = original, kind: "team" | "solo" = "team") {
  let notify!: (file: string) => void;
  const heard: string[] = [];
  const host: PropertyHost = {
    values(file) {
      const saved = desk.pages.files.get(file);
      if (!saved) return null;
      const read = editYaml(saved, []);
      return read.ok ? read.values : null;
    },
    changed(tell) { notify = tell; },
    kinds() {}, draw() {}, drawTitle() {}, isEditing: () => false, templates: () => [],
  };
  const desk = new PropertyDesk((context, notes) => {
    context.hear(changed, ({ paths }) => { heard.push(...paths); });
    const { reads, ...operations } = people({
      context, notes, host, rules, members: () => members, schemeOf: () => kind === "team" ? "seven" : "four", isLeftAlone: () => false,
    });
    return operations;
  }, kind);
  await desk.start({ [path]: text });
  return { desk, tell: () => notify(path), heard };
}

test("property.model: read cached values by path and file key and announce metadata changes", { tags: ["property.model"] }, async () => {
  const { desk, tell, heard } = await open();
  const { file } = await desk.finish(desk.orbit.me.call(ensureFile, { path }));
  for (const name of [path, file]) {
    const read = await desk.finish(desk.orbit.me.call(getProperties, { path: name }));
    assert.equal(read?.people?.owner, "ada");
  }
  tell();
  await desk.world.run();
  assert.deepEqual(heard, [path]);
});

test("property.change-reviewers and property.change-authors: picker deltas keep concurrent and departed people by key", { tags: ["property.change-reviewers","property.change-authors"] }, async () => {
  const { desk } = await open();
  const result = await desk.finish(desk.orbit.me.call(updatePeople, {
    path, authors: { add: ["agent", "bo"], remove: ["ada"] }, reviewers: { add: ["bo"] },
  }));
  assert.deepEqual(result?.people, { authors: ["cy", "agent", "bo"], owner: "ada", reviewers: ["old", "cy", "bo"] });
  assert.ok(result?.updated);
  assert.ok(desk.text(path).endsWith("colour: blue # keep\n---\n" + body));
  const clear = await desk.finish(desk.orbit.me.call(updatePeople, { path, reviewers: { set: [], was: ["old", "cy", "bo"] } }));
  assert.deepEqual(clear?.people?.reviewers, []);
});

test("property.change-reviewers: no empty delta, implicit replacement, agent, display name or returning leaver", { tags: ["property.change-reviewers"] }, async () => {
  const { desk } = await open();
  const call = (reviewers?: { add: string[] } | { set: string[]; was: string[] }) =>
    desk.orbit.me.call(updatePeople, { path, ...reviewers && { reviewers } });
  await refuses(desk, call(), "nothing");
  await refuses(desk, call({ add: [] }), "nothing");
  await refuses(desk, call({ set: [], was: ["old"] }), "changed");
  for (const who of ["agent", "Alex", "unknown"]) await refuses(desk, call({ add: [who] }), "no-person");
  await refuses(desk, desk.orbit.me.call(updatePeople, { path, authors: { add: ["old"] } }), "no-person");
  assert.equal(desk.text(path), original);
});

test("property.safe-edit: alone, preview and change only kinds, dates and agent credit without reading people", { tags: ["property.safe-edit"] }, async () => {
  const { desk } = await open(original, "solo");
  const request = { path, agents: { add: ["AlphainO"] }, types: ["Plan" as const], added: "2026-12-20" as const };
  const preview = await desk.finish(desk.orbit.me.call(updateProperties, { ...request, dryRun: true }));
  assert.equal(desk.text(path), original);
  const written = await desk.finish(desk.orbit.me.call(updateProperties, request));
  assert.deepEqual(preview, written);
  assert.equal(written?.people, null);
  assert.deepEqual(written?.agents, ["AlphainO"]);
  assert.deepEqual(written?.types, ["Plan"]);
  assert.equal(written?.added, request.added);
  assert.ok(desk.text(path).includes("Owner: ada"));
});

test("property.transfer-owner: a handover changes only owner and date, with a lasting file key and completed history", { tags: ["property.transfer-owner"] }, async () => {
  const { desk } = await open();
  const answer = await desk.finish(desk.orbit.me.call(handOver, { path, from: "ada", to: "bo" }));
  assert.equal(answer?.people?.owner, "bo");
  assert.ok(desk.text(path).includes("Owner: bo"));
  const { file } = await desk.finish(desk.orbit.me.call(ensureFile, { path }));
  assert.deepEqual([...desk.orbit.me.all(handovers)].map(({ file, from, to, done }) => ({ file, from, to, done })), [{ file, from: "ada", to: "bo", done: true }]);
});

test("property.transfer-owner: only a readable, current owner and an active human recipient", { tags: ["property.transfer-owner"] }, async () => {
  for (const [owner, from, to, code] of [
    ["[ada, cy]", null, "bo", "unclear"], ["cy", "ada", "bo", "changed"], ["cy", "cy", "bo", "not-yours"],
    ["ada", "ada", "agent", "no-person"], ["ada", "ada", "old", "no-person"],
  ] as const) {
    const text = note("Author: [ada]\nOwner: " + owner), { desk } = await open(text);
    await refuses(desk, desk.orbit.me.call(handOver, { path, from, to }), code);
    assert.equal(desk.text(path), text);
  }
});
