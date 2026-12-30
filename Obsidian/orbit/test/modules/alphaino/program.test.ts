import { deepStrictEqual, doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { permission, receiveRequest } from "../../../src/contracts/agent.ts";
import { getSources, readingOf, readings } from "../../../src/contracts/alphaino.ts";
import { comments, createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { incidentDays, logsModule } from "../../../src/contracts/logs.ts";
import { contract, give, implement, offer, Refusal, updateSettings } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { footShelf } from "../../../src/ui/parts/toast/toast.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { MODEL } from "./door.ts";
import { about, here, NOTE, NOW, parts } from "./harbour.ts";
import { Lab } from "./lab.ts";

test("a question in a comment gets one answer in its thread, written by the agent, and its words are seen while they grow", { tags: ["alphaino.program", "alphaino.live-answer", "agent.answer-in-note"] }, async () => {
  const lab = await new Lab().open(), grown: (string | null)[] = [];
  const question = await lab.question(), request = lab.on(question);
  lab.answering.follow(request.ask.request, whole => grown.push(whole));
  lab.door.play = sent => sent.say("Twelve ");
  await lab.soon(lab.port().offer(request));
  deepStrictEqual(lab.workers.started, [], "looking at the terms starts no worker");
  await lab.send(request);
  await lab.until("part of the answer in view", () => grown.at(-1) === "Twelve ");
  strictEqual(lab.kept(request)?.text, "Twelve ");
  lab.door.sent[0]!.say("labels.");
  lab.door.sent[0]!.end();
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  const [answer, more] = lab.said();
  strictEqual(more, undefined);
  strictEqual(answer!.text, "Twelve labels.");
  deepStrictEqual([answer!.by.id, answer!.by.model, answer!.by.session], ["alphaino", MODEL, lab.row(request.ask.request)?.run]);
  deepStrictEqual(grown, [null, "Twelve ", "Twelve labels.", null]);
  const [sent] = lab.door.sent;
  match(sent!.event.body, /How many labels\?/);
  doesNotMatch(sent!.event.body, /functionDeclarations|"invoke"/, "a tool that is never allowed isn't offered");
  deepStrictEqual(sent!.answer.input.seal, "seal-1");
  await lab.until("the worker goes", () => lab.workers.activeCount === 0);
  strictEqual(sent!.answer.closed, 1);
  await lab.until("the answer record settles", () => lab.kept(request)?.state === "placed");
  const kept = lab.kept(request);
  deepStrictEqual([kept?.state, kept?.text, kept?.answer], ["placed", "", lab.row(request.ask.request)?.answer], "its words stand in one place");
});

const permitModule = contract({
  id: "delivery",
  gives: [give(permission, { id: "delivery.permission", feature: "delivery.proof", data: {} })],
});

function noticeSurface() {
  const cleanups: (() => void)[] = [];
  const life = {
    ended: false,
    after() { return () => {}; },
    frame() { return () => {}; },
    seen() {},
    own(stop: () => void) { cleanups.push(stop); return stop; },
    effect(run: () => void | (() => void)) { const stop = run(); if (stop) cleanups.push(stop); return () => stop?.(); },
    on() { return () => {}; },
  };
  const host = { keep: { read: () => undefined, write() {} }, language: { value: "en" as const, peek: () => "en" as const }, life: { ended: false }, front: () => ({ dialog: false }) };
  const ground = { host, view: {}, clock: { now: () => 0, after: () => () => {} }, win: { value: {}, peek: () => ({}) }, report: (error: unknown) => { throw error; } };
  const shelf = footShelf(ground as never, life as never, () => true);
  const shown: { readonly key?: string | undefined; readonly zh: string; readonly en: string; readonly tone?: string | undefined }[] = [];
  const add = shelf.add.bind(shelf);
  shelf.add = spec => {
    shown.push({ key: spec.key, zh: spec.text[0], en: spec.text[1], tone: spec.tone });
    return add(spec);
  };
  const ui = { host, here: ground } as unknown as Screens;
  return {
    ui, shown,
    close() { host.life.ended = true; for (const stop of cleanups.splice(0).reverse()) stop(); },
  };
}

async function unprovenGitTeam(t: TestContext, git: () => Promise<"missing">) {
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  const surface = noticeSurface();
  const lab = new Lab({
    notes,
    more: [
      ...parts,
      { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
      { of: logsModule, load: () => import("../../../src/modules/logs/index.ts") },
      { of: permitModule, load: async () => ({ default: implement(permitModule, context => ({
        gives: { "delivery.permission": () => ({
          from: { person: "lee", device: "tablet", key: "tablet-key", letter: "letter" },
          signal: context.signal, valid: () => true,
        }) },
      })) }) },
    ],
  });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.host = () => ({ ...host(), privacy: { git } });
  lab.device.setup = () => {
    const base = start();
    return { ...base, workspace: { kind: "team", name: "Harbour" }, services: [...base.services ?? [], offer(screens, surface.ui)] };
  };
  await lab.open();
  t.after(async () => { surface.close(); await lab.device.close(); lab.workers.dispose(); });
  for (const id of ["guard", "document", "delivery", "logs"]) await lab.soon(lab.orbit.part(id).start());
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out;
  return { lab, file, surface };
}

test("a team whose private folder is not proven still posts the answer for a colleague and for the owner, hides sources, notifies once in both languages, and logs only the refusal code", {
  tags: ["alphaino.program", "alphaino.answer-sources", "agent.request"],
}, async t => {
  const { lab, file, surface } = await unprovenGitTeam(t, async () => "missing");
  const { me } = lab.orbit;
  me.live(readings, {}, () => undefined);
  me.live(incidentDays, {}, () => undefined);

  const colleagueQuestion = "How many harbour boats pay mooring?";
  const colleagueReply = "Nine harbour boats pay mooring.";
  const { comment: c1 } = (await lab.soon(me.call(createComment, { on: { item: file }, text: colleagueQuestion }))).out;
  const remoteRequest = lab.request({ key: c1, asker: "lee", words: colleagueQuestion, about: [about(c1), here({ to: "file", file })] });
  lab.door.play = sent => { sent.say(colleagueReply); sent.end(); };
  await lab.soon(me.call(receiveRequest, remoteRequest));
  await lab.ends(remoteRequest);
  await lab.pass();

  deepStrictEqual(lab.state(remoteRequest), ["answered", null]);
  const repliesAfterColleague = [...me.all(comments)].filter(reply => reply.$.made.by?.agent && !reply.$.private);
  strictEqual(repliesAfterColleague.some(reply => reply.said.text === colleagueReply), true);
  strictEqual(me.get(readings, readingOf(remoteRequest.ask.request)), undefined, "private folder guard stays strict");
  deepStrictEqual((await lab.soon(me.call(getSources, { request: remoteRequest.ask.request }))).out, { sources: [], left: 0, earlier: 0 });

  strictEqual(surface.shown.length, 1, "person is notified once");
  match(surface.shown[0]!.en, /sources/i);
  match(surface.shown[0]!.en, /Orbit-Ob\/private\//);
  match(surface.shown[0]!.zh, /依据/);
  match(surface.shown[0]!.zh, /Orbit-Ob\/private\//);

  const ownQuestion = "And how many boats stay free?";
  const ownReply = "Three harbour boats stay free.";
  const { comment: c2 } = (await lab.soon(me.call(createComment, { on: { item: file }, text: ownQuestion }))).out;
  const ownRequest = lab.request({ key: c2, words: ownQuestion, about: [about(c2), here({ to: "file", file })] });
  lab.door.play = sent => { sent.say(ownReply); sent.end(); };
  await lab.send(ownRequest);
  await lab.ends(ownRequest);
  await lab.pass();

  deepStrictEqual(lab.state(ownRequest), ["answered", null]);
  const repliesAfterOwn = [...me.all(comments)].filter(reply => reply.$.made.by?.agent && !reply.$.private);
  strictEqual(repliesAfterOwn.some(reply => reply.said.text === ownReply), true);
  strictEqual(me.get(readings, readingOf(ownRequest.ask.request)), undefined);
  deepStrictEqual((await lab.soon(me.call(getSources, { request: ownRequest.ask.request }))).out, { sources: [], left: 0, earlier: 0 });
  strictEqual(surface.shown.length, 1, "notice is shown only once across answers");

  const privateProblems = lab.orbit.problems.filter(({ error }) => error instanceof Refusal && error.code === "private");
  strictEqual(privateProblems.length >= 2, true, "each unkept-sources refusal reaches the device log");
  for (const { error } of privateProblems) {
    ok(error instanceof Refusal);
    strictEqual(error.code, "private");
    strictEqual(error.message, "private");
    deepStrictEqual(error.says, { en: "private", zh: "private" });
    strictEqual(error.detail, null);
  }
  const dumpedProblems = JSON.stringify(lab.orbit.problems.map(({ where, error }) => ({
    where,
    code: error instanceof Refusal ? error.code : undefined,
    message: error instanceof Error ? error.message : String(error),
    says: error instanceof Refusal ? error.says : undefined,
    detail: error instanceof Refusal ? error.detail : undefined,
  })));
  for (const secret of ["Orbit-Ob/private/", "Nine of the boats pay", colleagueQuestion, colleagueReply, ownQuestion, ownReply]) {
    strictEqual(dumpedProblems.includes(secret), false, "no private text in problems: " + secret);
  }
  const incidents = [...me.all(incidentDays)].flatMap(day => Object.values(day.entries));
  strictEqual(incidents.filter(entry => entry.kind === "refused" && entry.code === "private").length >= 2, true);
  for (const entry of incidents) {
    strictEqual(entry.message, entry.code);
    const dumpedIncident = JSON.stringify(entry);
    for (const secret of ["Orbit-Ob/private/", "Nine of the boats pay", colleagueQuestion, colleagueReply, ownQuestion, ownReply]) {
      strictEqual(dumpedIncident.includes(secret), false, "no private text in incidents: " + secret);
    }
  }
});

test("a run cancelled while keeping sources still ends without posting a reply or notifying", {
  tags: ["alphaino.program", "agent.stop"],
}, async t => {
  const checking = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<"missing">();
  const { lab, file, surface } = await unprovenGitTeam(t, async () => { checking.resolve(); return gate.promise; });
  const { me } = lab.orbit;
  const { comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: "Check before cancel?" }))).out;
  const request = lab.request({ key: comment, words: "Check before cancel?", about: [about(comment), here({ to: "file", file })] });
  lab.door.play = sent => { sent.say("Finished before cancel."); sent.end(); };
  await lab.send(request);
  await lab.soon(checking.promise);
  await lab.soon(lab.port().stop(request.ask.request));
  gate.resolve("missing");
  await lab.pass();

  deepStrictEqual(lab.state(request), ["stopped", null]);
  strictEqual(lab.said().length, 0);
  strictEqual(surface.shown.length, 0);
  strictEqual(lab.orbit.problems.filter(({ error }) => error instanceof Refusal && error.code === "private").length, 0);
});
