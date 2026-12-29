import assert from "node:assert/strict";
import { test } from "node:test";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { mentionModule, resendMentions, sendings } from "../../../src/contracts/mention.ts";
import { path, vault } from "./team.ts";

test("resending by file or command posts one whole-page comment naming only other current people, not a task or agent", { tags: ["mention.resend"] }, async t => {
  const text = "---\nAuthor: [Ada, Someone]\n---\n@Ada @Bob @Bobby @Crew @Former @AlphainO\n\n> @Former\n";
  const app = await vault(text);
  t.after(() => app.close());
  const { out: { file } } = await app.press(ensureFile, { path });
  const { out } = await app.press(resendMentions, { file }, { key: "again" });
  assert.deepEqual(out.told, [{ to: "person", person: "bob" }, { to: "person", person: "chen" }]);
  assert.ok(out.comment);
  const row = app.orbit.me.get(comments, out.comment)!;
  assert.deepEqual(row.said.names.map(n => row.said.text.slice(n.from, n.to)), ["@Bob", "@Chen"]);
  assert.deepEqual(row.said.names.map(n => n.target), out.told);
  assert.equal(app.orbit.me.get(threads, row.thread!)!.on, file);
  assert.equal(app.pages.files.get(path), text);
  assert.equal([...app.orbit.me.all(sendings)].length, 0);
  assert.deepEqual((await app.press(resendMentions, { file }, { key: "again" })).out, out);
  assert.equal([...app.orbit.me.all(comments)].length, 1);
  assert.deepEqual(mentionModule.gives.filter(g => "kind" in g && (g.kind === "command" || g.kind === "menu") && g.feature === "mention.resend").map(g => g.id), ["mention.resend", "mention.resend-menu"]);
});

test("resend checks the current version, edit right and separate resend right, never a display name", { tags: ["mention.resend"] }, async t => {
  const app = await vault("---\nOwner: bob\n---\n@Bob");
  t.after(() => app.close());
  assert.equal(await app.codeOf(app.orbit.me.call(resendMentions, { path })), "not-allowed");
  app.orbit.setRole("maintainer");
  assert.equal(await app.codeOf(app.orbit.me.call(resendMentions, { path, seenVersion: "stale" })), "changed");
  await app.protect(path, { locked: true });
  assert.equal(await app.codeOf(app.orbit.me.call(resendMentions, { path })), "not-allowed");
  assert.equal([...app.orbit.me.all(comments)].length, 0);
});

test("an explicit allow-list, all, owner and contributor work, without agent starts or legacy round writes", { tags: ["mention.resend", "mention.everyone"] }, async t => {
  for (const property of ["orbit_owner: Ada", "Author: [ada]", "orbit_notify_senders: [' @ADA ']", "orbit_notify_senders: all"]) {
    const text = `---\n${property}\norbit_notify_round: 8\n---\n@all @Bob @everyone`;
    const app = await vault(text);
    t.after(() => app.close());
    const { out } = await app.press(resendMentions, { path });
    assert.deepEqual(out.told, [{ to: "person", person: "bob" }, { to: "person", person: "chen" }], property);
    assert.equal(app.pages.files.get(path), text);
    assert.equal([...app.orbit.me.all(sendings)].length, 0);
  }
});

test("an empty audience, solo workspace and private note cannot produce a shared comment", { tags: ["mention.resend"] }, async t => {
  const solo = await vault("@Bob", false), team = await vault("---\nOwner: ada\n---\n@Ada @Former\n\n> @Bob");
  t.after(() => Promise.all([solo.close(), team.close()]).then(() => undefined));
  assert.equal(solo.offers(resendMentions, { path }), false);
  assert.equal(await team.codeOf(team.orbit.me.call(resendMentions, { path })), "nobody");
  await team.move(path, "Secret/Harbour.md");
  team.orbit.setRole("maintainer");
  assert.equal(await team.codeOf(team.orbit.me.call(resendMentions, { path: "Secret/Harbour.md" })), "not-allowed");
  assert.equal([...team.orbit.me.all(comments)].length, 0);
});
