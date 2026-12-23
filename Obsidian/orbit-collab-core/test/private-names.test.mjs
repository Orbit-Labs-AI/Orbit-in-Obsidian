import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { compose, createGitLab } from "../../orbit-testkit/index.mjs";

const json = value => JSON.stringify(value, null, 2) + "\n", hashOf = text => createHash("sha256").update(text).digest("hex");
const REPORT = "Notes/Report.md", NAME = "Notes about bob", BY = { harness: "Test", model: "Test" };
const page = title => ["---", "added: 2026-11-01", "updated: 2026-11-01", "Author:", "  - alice", "Owner: alice", "Reviewer:", "  - bob", "---", "", "# " + title, "", "Alpha paragraph about the launch.", "", "Beta paragraph about the budget.", ""].join("\n");
const FILES = {
  "Tools/obsidian/sync.json": json({ schema: 1, maintainers: ["alice"], plugins: {} }),
  "Tools/obsidian/protection.json": json({ schema: 1, paths: [], allow: [], privateFolder: "Local" }),
  "Collaboration/store.json": json({ layout: 2 }),
  "Collaboration/team/team.json": json({ schema: 1, tieBreaker: "alice", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-11-01T00:00:00.000Z" }),
  "Collaboration/team/scope.json": json({ version: 1, rosterSource: "Team.md", watchedFolders: [""], excludedFolders: ["Tools", "Collaboration"] }),
  "Team.md": "| Login | Name |\n| --- | --- |\n| `alice` | Alice |\n| `bob` | Bob |\n",
  ".gitignore": "Scratch/\n", [REPORT]: page("Report"),
};

for (const [what, folder] of [["the folder 私有", "私有"], ["the private folder of protection.json", "Local"], ["a folder that Git ignores", "Scratch"]]) {
  test(`no shared record names a page in ${what}: settings, tasks, comments, votes, reviews, history and lifecycle`, async t => {
    const hosts = [];
    t.after(async () => { for (const one of hosts) await one.dispose(); });
    const git = createGitLab(t, { files: FILES }), host = await compose({ git, actor: "alice", plugins: ["orbit-identity", "orbit-comments", "orbit-decisions"] }), { clock, vault, app } = host, there = `${folder}/${NAME}.md`;
    hosts.push(host);
    const pass = async seconds => { for (let second = 0; second < seconds; second++) await clock.advance(1000); };
    const identity = app.plugins.plugins["orbit-identity"].api, decisions = app.plugins.plugins["orbit-decisions"].api;
    for (let second = 0; second < 60 && identity.getMembers().length < 2; second++) await clock.advance(1000);
    const text = path => host.disk.text(path), answer = async work => clock.until(Promise.resolve().then(work).then(() => "done", error => `refused: ${error.message}`));
    const send = (operation, params) => answer(() => identity.request({ operation, ...params }));
    const priority = (path, value) => send("document.update", { path, patch: { priority: value }, expectedHash: hashOf(text(path)) });
    const comment = (path, words) => answer(() => identity.comments.post({ path, selector: { quote: words }, text: "Please look", agent: BY }));
    const vote = (title, link) => answer(async () => {
      const { decision } = await decisions.request({ operation: "decision.create", values: { title, options: ["Red", "Blue"], allowOther: false }, start: true });
      await decisions.request({ operation: "decision.link", id: decision.id, expectedHeads: identity.get("decision", decision.id).heads, add: [{ kind: "page", target: link, relation: "link" }] });
    });
    const task = (title, link) => send("task.create", { values: { title, assignees: ["alice"], links: [link] } });
    assert.deepEqual([await priority(REPORT, "high"), await comment(REPORT, "Alpha paragraph"), await vote("Before", REPORT), await task("Before", REPORT)], ["done", "done", "done", "done"]);

    await clock.until(vault.createFolder(folder));
    vault.setConfig("alwaysUpdateLinks", true);
    await clock.until(app.fileManager.renameFile(vault.getAbstractFileByPath(REPORT), there));
    await pass(20);
    const board = identity.workspace.list().find(({ values }) => values.title === "Before").source.path;
    assert.ok(text(board).includes("Report") && !text(board).includes(NAME), "Orbit takes back what Obsidian wrote into its line of the task");
    const first = identity.workspace.list().find(({ values }) => values.title === "Before");
    assert.equal(await send("task.update", { id: first.id, patch: { priority: "low" }, expectedHeads: first.heads }), "done", "a task of the page can still be changed");
    const answers = [await priority(there, "low"), await comment(there, "Beta paragraph"), await vote("After", there), await task("After", there), await send("review.request", { path: there }), await send("document.delete", { paths: [there], dryRun: false })];
    assert.ok(answers.every(said => said.startsWith("refused: ")), answers.join("\n"));
    await clock.until(vault.modify(vault.getAbstractFileByPath(there), `${text(there)}\n- [ ] @bob please check this\n`));
    await pass(20);
    assert.equal(await clock.until(identity.references.intercept("archive", [vault.getAbstractFileByPath(there)])), "cancelled");
    assert.equal(await clock.until(identity.references.intercept("delete", [vault.getAbstractFileByPath(there)])), "native");
    await pass(900);

    const shared = vault.getFiles().map(({ path }) => path).filter(path => !path.startsWith(`${folder}/`)), named = shared.filter(path => path.includes(NAME) || text(path).includes(NAME));
    assert.ok(shared.some(path => path.startsWith("Collaboration/records/tasks-db/")) && shared.some(path => path.startsWith("Collaboration/log/history/")) && shared.some(path => path.startsWith("Collaboration/log/events/")));
    assert.deepEqual(named.map(path => `${path}: ${text(path).split("\n").find(line => line.includes(NAME))?.slice(0, 300)}`), []);
    assert.ok(text(there).includes("please check this"));
  });
}
