import assert from "node:assert/strict";
import { test } from "node:test";
import { clearCrossings, goingRule, listCrossings, type Going, type Why } from "../../../src/contracts/access.ts";
import { privateFolder, type Moving } from "../../../src/contracts/guard.ts";
import { contract, implement, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { excepted, peopleBefore, voteChange, voteOnly } from "../../../src/modules/access/exceptions.ts";
import { judgeBatch } from "../../../src/modules/access/going.ts";
import { home } from "./home.ts";

const edit = (path: string, more: Partial<Moving> = {}): Moving => ({ path, gone: false, ignored: false, tracked: true, ...more });
const reason: Why = { code: "in-charge", from: "Closed", ask: ["lin"], says: { zh: "林负责", en: "Ask Lin" } };
const denied = { ...reason, yes: false } as const;
const by = { person: "mei" };
const block = '```orbit-decision\n{"id":"my-vote"}\n```\n';
const mine = (id: string) => id === "decision:my-vote";

test("only an independent vote of the writer passes; prose, quoted blocks, changed endings and a surrounding code fence stop it", { tags: ["access.vote-block"] }, () => {
  assert.ok(voteOnly(block, mine));
  assert.ok(voteOnly("```orbit\ndecision:\nid: decision:my-vote\n```", mine));
  assert.ok(voteChange("Note\n", "Note\n\n" + block, mine));
  assert.ok(voteChange("Note\n\n" + block, "Note\n", mine));
  for (const addition of [block + "more", "> " + block, block.replace("my-vote", "foreign")])
    assert.equal(voteChange("Note\n", "Note\n" + addition, mine), false);
  assert.equal(voteChange("```text\n", "```text\n" + block, mine), false);
  assert.equal(voteChange("Note\r\n", "Note\n" + block, mine), false);
});

test("a permitted link rename, authorized resend or exact reviewer step does not release a second edit", { tags: ["access.commit-exceptions"] }, () => {
  const ok = (a: string, b: string) => excepted(a, b, "mei", mine, new Map([["draft.md", "Final.md"]]));
  const before = "---\norbit_notify_round: 1\norbit_notify_senders: [mei]\n---\n[[Draft|Page]]\n";
  const sent = before.replace("round: 1", "round: 2");
  assert.ok(ok(before, sent));
  assert.ok(ok(before, before.replace("Draft", "Final")));
  assert.equal(ok(before, before.replace("Draft", "Final").replace("Page", "Plan")), false);
  assert.equal(ok(before, sent + "more"), false);
  const note = "---\nReviewer: [mei]\n---\n> [!danger|orbit-review-3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b] Agent 撰写 · 待 mei 审阅\n\nBody";
  const approved = note.replace("danger", "success").replace("待 mei 审阅", "mei 已审阅通过");
  assert.ok(ok(note, approved));
  assert.equal(ok(note, approved + "!"), false);
});

test("frontmatter logins identify the committed owner and authors by canonical person id", { tags: ["access.commit-hold"] }, async () => {
  const before = "---\nOwner: '@MeI'\nAuthor: [Lin]\n---\nText";
  assert.deepEqual(peopleBefore(before), { owner: "gh-mei", authors: ["gh-lin"], unclear: false });
  assert.equal(peopleBefore("---\nOwner: null\n---\n").unclear, true);
  const ask = (person: string) => judgeBatch({ before: (_, actor, prior) => prior.owner === actor.person ? { yes: true } : denied },
    [edit("Closed/Note.md", { before: async () => before, after: async () => before + "!" })], { person }, new Map(), mine, new AbortController().signal, async () => {});
  assert.equal((await ask("gh-mei")).length, 0);
  assert.equal((await ask("gh-lin")).length, 1);
});

test("canonical actors may resend or sign only their own review banner", { tags: ["access.commit-exceptions"] }, () => {
  const can = (before: string, after: string, person = "gh-mei") => excepted(before, after, person, mine, new Map());
  const sent = "---\norbit_notify_senders: [mEi]\norbit_notify_round: 1\n---\nText";
  assert.ok(can(sent, sent.replace("round: 1", "round: 2")));
  assert.equal(can(sent, sent.replace("round: 1", "round: 2"), "gh-lin"), false);
  const review = "---\nReviewer: [Mei, lin]\n---\n> [!danger|orbit-review-3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b] Agent 撰写 · 待 Mei、lin 审阅\n\nBody";
  const signed = review.replace("danger", "success").replace("待 Mei、lin 审阅", "Mei 已审阅通过");
  assert.ok(can(review, signed));
  assert.equal(can(review, signed, "gh-lin"), false);
  assert.equal(can(review, signed + "!"), false);
});

test("the committed owner counts, not an owner just typed here; a later grant releases the untouched edits", { tags: ["access.commit-hold"] }, async () => {
  let open = false;
  const file = edit("Closed/Note.md", { before: async () => "---\nOwner: lin\n---\nText", after: async () => "---\nOwner: mei\n---\nOther" });
  const check = () => judgeBatch({ before: (_, actor, prior) => open || prior.owner === actor.person ? { yes: true } : denied },
    [file], by, new Map(), mine, new AbortController().signal, async () => {});
  assert.deepEqual((await check()).map(row => row.path), [file.path]);
  open = true;
  assert.deepEqual(await check(), []);
});

test("internal Orbit-Ob paths stay outside folder access rules", { tags: ["access.commit-hold"] }, async () => {
  const paths = ["Orbit-Ob/migration/orbit-ob/1", "Orbit-Ob/migration/orbit-ob/0123456789abcdef0123.json", "Orbit-Ob/log/dev/one.jsonl", "Orbit-Ob/state/device.json", "Orbit-Ob/data/index.json", ".obsidian/hotkeys.json"];
  const held = await judgeBatch({ before: () => denied }, [...paths, "Notes/Plan.md"].map(path => edit(path)), by, new Map(), mine, new AbortController().signal, async () => {});
  assert.deepEqual(held.map(row => row.path), ["Notes/Plan.md"]);
});

test("both ends, a reused name and the other end of a swap wait together without stopping unrelated paths", { tags: ["access.wait-together"] }, async () => {
  const files = [edit("A.md", { previous: "one", version: "new" }), edit("B.md", { previous: "two", version: "one" }),
    edit("C.md", { previous: "three", version: "two" }), edit("D.md", { version: "three" }), edit("Free.md")];
  const held = await judgeBatch({ before: touch => "path" in touch && touch.path === "C.md" ? denied : { yes: true } },
    files, by, new Map(), mine, new AbortController().signal, async () => {});
  assert.deepEqual(held.map(one => one.path).sort(), ["A.md", "B.md", "C.md", "D.md"]);
  assert.equal(held.find(row => row.path === "A.md")!.because, "C.md");
});

test("only a maintainer sees incoming crossings and clearing the displayed rows leaves both the note and later crossings intact", { tags: ["access.crossings"] }, async t => {
  let port: Going | undefined;
  const of = contract({ id: "auditor", name: { zh: "检查", en: "Check" } });
  const auditor: Module = { of, load: async () => ({ default: implement(of, context => {
    context.defer(context.items(goingRule, items => { port = items[0]?.code; }));
    return {};
  }) }) };
  const path = "Closed/Note.md", one = await home({ [path]: "Original" }, { team: true, more: [auditor] });
  t.after(() => one.close());
  await one.world.finish(one.orbit.part("auditor").start());
  one.orbit.setRole("maintainer");
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  await one.world.run();
  await one.protect(path, { locked: true });
  const audit = (commit: string, person: string | null = "lin") => one.world.finish(port!.audit!({ commit, person, at: one.world.now, files: [edit(path)] }));
  await audit("first");
  const first = (await one.press(listCrossings, {})).out.rows;
  assert.equal(first[0]?.commit, "first");
  await audit("later", null);
  await one.press(clearCrossings, { seen: first.map(row => row.crossing) }, { expect: first.map(row => row.revision) });
  assert.deepEqual((await one.press(listCrossings, {})).out.rows.map(row => [row.commit, row.person]), [["later", null]]);
  assert.equal(one.pages.files.get(path), "Original");
  one.orbit.setRole(null);
  assert.equal(port!.audit, undefined);
  assert.equal(one.offers(listCrossings, {}), false);
});
