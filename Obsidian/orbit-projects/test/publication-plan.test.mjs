import test from "node:test";
import assert from "node:assert/strict";
import { createMockApp, obsidianState } from "./helpers/mock-env.mjs";
import { projectModules, answer, turn } from "./helpers/project-session.mjs";
import { storeRemovals } from "../../orbit-core/collab/store-removals.js";

function publisher(raw = "v1\n") {
  const load = projectModules(), publish = load("publish"), app = createMockApp({ files: { "Docs/A.md": raw } });
  const file = app.vault.getAbstractFileByPath("Docs/A.md");
  const h = { load, publish, app, file, state: "none", repo: "org/one", branches: new Map(), uploads: [], prs: [] };
  const client = {
    repo: async () => ({ default_branch: "main" }),
    ref: async (_, b) => b === "main" ? "base" : h.branches.get(b),
    createRef: async (_, b, sha) => h.branches.set(b, sha),
    getContent: async () => null,
    putContent: async (_, path, req) => { h.uploads.push(req); h.branches.set(req.branch, "ours"); return { commit: { sha: "ours" } }; },
    createPull: async (_, { head }) => {
      const pr = { number: h.prs.length + 1, head: { ref: head, repo: { full_name: h.repo } }, user: { login: "alice" }, state: "open" };
      h.prs.push(pr);
      return pr;
    },
    openPulls: async () => h.prs,
    deleteRef: async (_, b) => h.branches.delete(b),
  };
  const reviews = { check: async () => ({ state: h.state, round: 1, decisionId: "", incomplete: !!h.incomplete, conflicted: !!h.conflicted }) };
  const plugin = {
    app, connected: () => true, actor: () => "alice", isManagedVault: () => true, identity: () => ({ reviews }),
    connection: { state: () => ({ login: h.login || "alice" }) },
    projectOf: () => ({ id: "one", folder: "Docs", repo: h.repo }),
    editRefusal: () => h.denied ? { owners: ["bob"] } : null,
    frontmatterOf: f => app.metadataCache.getFileCache(f)?.frontmatter || {},
    client: async () => client,
    publishPage: (_, o) => publish.publishPage(plugin, file, o),
  };
  return Object.assign(h, { client, plugin, reviews, run: (opts = {}) => publish.publishPage(plugin, file, { target: "docs/A.md", ...opts }) });
}

test("publishing requires a complete Identity review verdict before the first request and again before every write", async () => {
  for (const state of ["pending", "changes-requested", "revised", undefined]) {
    const h = publisher();
    h.state = state;
    let clients = 0;
    h.plugin.client = async () => { clients++; return h.client; };
    await assert.rejects(h.run());
    assert.equal(clients, 0);
  }
  for (const flag of ["conflicted", "incomplete"]) {
    const h = publisher();
    h.state = "approved"; h[flag] = true;
    await assert.rejects(h.run());
    assert.equal(h.uploads.length, 0);
  }
  const approved = publisher("---\nstatus: review\n---\nBody");
  approved.state = "approved";
  await approved.run();
  assert.equal(approved.uploads.length, 1);
  const absent = publisher();
  delete absent.reviews.check;
  await assert.rejects(absent.run());
});

test("a page whose review has to be renewed is refused with that reason, and one that Identity cannot judge yet with a request to wait", async () => {
  for (const [code, message, shown] of [["CONFLICT", "Request the review again.", { message: "Request the review again." }], ["NOT_READY", "Not read yet.", /Wait for Orbit Identity/]]) {
    const h = publisher();
    h.reviews.check = async () => { throw Object.assign(new Error(message), { code }); };
    await assert.rejects(h.run(), shown);
    assert.equal(h.uploads.length, 0);
  }
});

test("a changed page, review, account, permission or binding invalidates the confirmation", async () => {
  for (const alter of [
    h => h.app._files.set(h.file.path, "v2"),
    h => { h.state = "pending"; }, h => { h.denied = true; }, h => { h.login = "bob"; }, h => { h.repo = "org/two"; },
  ]) {
    const h = publisher(), create = h.client.createRef;
    h.client.createRef = async (...args) => { await create(...args); alter(h); };
    await assert.rejects(h.run());
    assert.equal(h.uploads.length, 0);
  }
});

test("publishing goes by the text that each pane shows: a pull seen in Reading view does not stop it, unsaved text in any pane does", async () => {
  const pane = (mode, shown, hidden = shown) => ({ getMode: () => mode, getViewData: () => shown, editor: { getValue: () => hidden } });
  for (const [views, uploads] of [
    [[pane("preview", "v1\n", "text from before the pull\n")], 1],
    [[pane("source", "v1\r\n"), pane("preview", "v1\n", "")], 1],
    [[pane("source", "v1\ntyped\n")], 0],
    [[pane("preview", "v1\n"), pane("source", "v1\ntyped\n")], 0],
  ]) {
    const h = publisher();
    h.app.workspace.getLeavesOfType = type => (type === "markdown" ? views.map(view => ({ view: { file: h.file, ...view } })) : []);
    if (uploads) await h.run();
    else await assert.rejects(h.run(), /Save the latest page text before publishing\./);
    assert.equal(h.uploads.length, uploads);
  }
});

test("Publish names the page owner if permission is withdrawn while the dialog is open", async t => {
  const h = publisher();
  const modal = await h.publish.openPublishDialog(h.plugin, h.file);
  t.after(() => modal.close());
  await turn();
  h.denied = true;
  modal.contentEl.querySelector('[data-action="publish"]').click();
  await turn();
  assert.match(modal.contentEl.querySelector(".orbit-ui-dialog-status").textContent, /@bob/);
  assert.equal(h.branches.size, 0);
  const { readableError } = h.load("orbit-core/runtime/error-text");
  await assert.rejects(h.run(), error => readableError(error).includes("@bob"));
});

test("a modal never retargets a publication while the list is loading or after a rebind", async () => {
  const h = publisher("---\norbit_published: org/one:docs/A.md@0123456789ab#4\n---\nv1\n");
  const gate = Promise.withResolvers();
  h.client.openPulls = () => gate.promise;
  const modal = await h.publish.openPublishDialog(h.plugin, h.file);
  const click = () => modal.contentEl.querySelector('[data-action="publish"]').click();
  click();
  gate.resolve([{ number: 4, user: { login: "alice" }, head: { ref: "docs/a", repo: { full_name: "Org/One" } } }]);
  await turn(); await turn();
  assert.equal(h.uploads.length, 0);
  assert.equal(modal.contentEl.querySelector("select").value, "4");
  h.repo = "org/two"; click(); await turn();
  assert.equal(h.uploads.length, 0);
  modal.close();
});

test("an ambiguous GitHub result never deletes a newer tip and a failed prerequisite creates no branch", async () => {
  const h = publisher();
  h.client.getContent = async () => { throw Error("read"); };
  await assert.rejects(h.run());
  assert.equal(h.branches.size, 0);
  const moved = publisher();
  moved.client.putContent = async (_, p, q) => { moved.branches.set(q.branch, "other"); throw Error("conflict"); };
  await assert.rejects(moved.run());
  assert.deepEqual([...moved.branches.values()], ["other"]);
  const lost = publisher(), create = lost.client.createPull;
  lost.client.createPull = async (...args) => { await create(...args); throw Error("lost response"); };
  await assert.rejects(lost.run());
  assert.equal(lost.branches.size, 1);
  await lost.run();
  assert.equal(lost.prs.length, 1);
  assert.equal(lost.uploads.length, 1);
});

test("a failed receipt preserves the legacy marker and retry finishes locally without a second PR", async () => {
  const h = publisher("---\norbit_published: org/one:docs/A.md@0123456789ab#4\n---\nv1\n");
  const a = h.app.vault.adapter, write = a.write;
  a.write = async () => { throw Error("disk full"); };
  await assert.rejects(h.run());
  assert.match(await h.app.vault.read(h.file), /orbit_published/);
  a.write = write;
  await h.run();
  assert.equal(h.prs.length, 1);
  assert.equal(h.uploads.length, 1);
  assert.doesNotMatch(await h.app.vault.read(h.file), /orbit_published/);
});

test("competing receipt writers never delete a newer receipt", async () => {
  const h = publisher(), pub = h.load("publications");
  const base = { page: h.file.path, repo: h.repo, path: "docs/A.md", hash: "0123456789ab", by: "alice" };
  await Promise.all([pub.recordPublication(h.plugin, { ...base, pr: 1, at: "2026-02-01T00:00:00Z" }), pub.recordPublication({ ...h.plugin }, { ...base, pr: 2, at: "2026-02-02T00:00:00Z" })]);
  assert.equal((await pub.latestPublications(h.plugin)).get(h.file.path)?.pr, 2);
});

test("publishing a page again writes down that Orbit removed the record it replaces", async () => {
  const h = publisher(), pub = h.load("publications"), { adapter } = h.app.vault;
  const base = { page: h.file.path, repo: h.repo, path: "docs/A.md", hash: "0123456789ab", by: "alice" };
  const first = await pub.recordPublication(h.plugin, { ...base, pr: 1, at: "2026-02-01T00:00:00Z" }), text = await adapter.read(first.path);
  const second = await pub.recordPublication(h.plugin, { ...base, pr: 2, at: "2026-02-02T00:00:00Z" });
  assert.deepEqual([second.removed, await adapter.exists(first.path)], [1, false]);
  assert.deepEqual([...storeRemovals(h.app).explained(new Map([[first.path, text]]))], [first.path]);
});

test("the export removes review headers, internal fields and vault destinations without rewriting ordinary code", () => {
  const { prepare } = projectModules()("publish");
  const raw = "---\n  title: Page\n  Reviewer: bob\n  orbit_owner: bob\n  related: '[[Private/Team|reference]]'\n---\n\n> [!success|orbit-review-10000000-0000-4000-8000-000000000000] Agent 撰写 · bob 已审阅通过\n\nSee [here][id]\n\n[id]:\n  <Private/a.md>\n> [r]: Private/b.md\n<source srcset=\"Private/x.png\">\n\n`[[untouched]]`";
  const out = prepare(raw).text;
  assert.doesNotMatch(out, /bob|orbit_|orbit-review|Private/);
  assert.match(out, /title: Page/);
  assert.ok(out.includes("`[[untouched]]`"));
});

test("backticks in YAML do not hide private links, but an inline code span in the body stays literal", () => {
  const { prepare } = projectModules()("publish");
  const page = ["---", "title: Public", 'note: "`[[Private/Team]]`"', "docs:", "  - '`[here](Private/Team.md)`'", "---", "`[[example]]`"].join("\n");
  const { text, removed } = prepare(page);
  assert.doesNotMatch(text, /Private/);
  assert.match(text, /title: Public/);
  assert.ok(text.includes("`[[example]]`"));
  assert.deepEqual([...removed.keys], ["note", "docs"]);
});

test("the publication summary counts a dropped property once and only lists replacements in the body", () => {
  const { prepare } = projectModules()("publish");
  const { removed } = prepare("---\nref: '[[Private/Team]] ![[Private/Plan.png]]'\n---\n[[Notes/A]] ![[Notes/A.png]]");
  assert.deepEqual([...removed.keys], ["ref"]);
  assert.equal(removed.links, 1);
  assert.deepEqual([...removed.attachments], ["A.png"]);
});

test("the body between thematic breaks is not a second set of properties that can hide a review line", () => {
  const { prepare } = projectModules()("publish");
  const example = "> ```md\n> [!danger] Agent 撰写 · example\n> ```";
  const raw = "---\ntitle: Report\n---\n---\nIntro\n> [!danger] Agent 撰写 · 待 bob 审阅\n---\n" + example;
  const out = prepare(raw.replace(/\n/g, "\r\n")).text;
  assert.doesNotMatch(out, /bob/);
  assert.ok(out.includes("---\nIntro\n\n---\n" + example));
});

test("the export leaves out every review line of the page, also below a title, under other words and a second one", () => {
  const { prepare } = projectModules()("publish");
  const hook = "> [!success|orbit-review-10000000-0000-4000-8000-000000000000]";
  for (const body of [`# Report\n\n${hook} Agent 撰写 · bob 已审阅通过\n\nText`, `${hook}- 请先看这里\n\nText`, `${hook} Agent 撰写 · bob 已审阅通过\n\n# Report\n\n> [!danger] Agent 撰写 · 待 bob 审阅\n\nText`]) {
    const out = prepare(`---\ntitle: Page\nReviewer: bob\n---\n\n${body}\n`).text;
    assert.doesNotMatch(out, /bob|orbit-review|撰写|请先看这里/, body);
    assert.match(out, /Text/);
  }
  const example = "```md\n> [!danger] Agent 撰写 · 待 bob 审阅\n```";
  assert.ok(prepare(`---\ntitle: Guide\n---\n\n${example}\n\n${hook} Agent 撰写 · 已审阅\n`).text.includes(example), "an example in a code block stays");
});

test("a contributor's own open PR can be on a later page", async () => {
  const load = projectModules(), gh = load("github").createClient({ request: async ({ url }) => new URL(url).searchParams.get("page") ? answer([{ number: 2 }]) : answer([{ number: 1 }], 200, { link: "<" + url + "&page=2>; rel=\"next\"" }) });
  assert.deepEqual((await gh.openPulls("org/r")).map(x => x.number), [1, 2]);
});

test("after editing an interrupted page the Publish dialog can start afresh without touching the old branch", async t => {
  const h = publisher(), put = h.client.putContent;
  const target = h.publish.defaultTarget("", h.file.basename, "v1");
  h.client.putContent = async () => { throw Error("offline"); };
  await assert.rejects(h.run({ target }));
  const [old] = h.branches.keys();
  h.client.putContent = put;
  h.app._files.set(h.file.path, "v2\n");
  const modal = await h.publish.openPublishDialog(h.plugin, h.file);
  t.after(() => modal.close());
  await turn();
  const choose = async action => {
    modal.contentEl.querySelector('[data-action="publish"]').click();
    await turn();
    const prompt = obsidianState.openModals.at(-1);
    assert.ok(prompt !== modal, "the member chooses whether to abandon the old progress");
    prompt.contentEl.querySelector(`[data-action="${action}"]`).click();
    await turn();
  };
  await choose("cancel");
  assert.equal(h.uploads.length, 0);
  await choose("confirm");
  assert.equal(h.branches.get(old), "base");
  assert.equal(h.uploads.length, 1);
  assert.notEqual(h.uploads[0].branch, old);
  assert.equal(h.uploads[0].text, "v2\n");
});

test("a branch deleted after upload does not permanently block publication", async () => {
  const h = publisher(), create = h.client.createPull;
  h.client.createPull = async () => { throw Error("offline"); };
  await assert.rejects(h.run());
  const [old] = h.branches.keys();
  h.branches.delete(old);
  h.client.createPull = create;
  const result = await h.run({ confirmRestart: async ({ branch }) => branch === old });
  assert.equal(result.pr, 1);
  assert.equal(h.prs.length, 1);
});

test("closing the selected pull request allows an explicit restart on a fresh branch", async () => {
  const h = publisher(), put = h.client.putContent;
  const pull = { number: 7, user: { login: "alice" }, head: { ref: "docs/old", sha: "old", repo: { full_name: h.repo } } };
  h.client.pull = async () => pull;
  h.branches.set("docs/old", "old");
  h.client.putContent = async () => { throw Error("offline"); };
  await assert.rejects(h.run({ pull }));
  h.client.putContent = put;
  pull.state = "closed";
  await assert.rejects(h.run({ confirmRestart: async () => false }));
  assert.equal(h.uploads.length, 0);
  const result = await h.run({ confirmRestart: async () => true });
  assert.notEqual(result.branch, "docs/old");
  assert.equal(h.branches.get("docs/old"), "old");
});

test("an account switch during restart keeps the interrupted receipt and sends nothing", async () => {
  const h = publisher(), put = h.client.putContent;
  h.client.putContent = async () => { throw Error("offline"); };
  await assert.rejects(h.run());
  h.client.putContent = put;
  h.app._files.set(h.file.path, "v2\n");
  await assert.rejects(h.run({ confirmRestart: async () => { h.login = "bob"; return true; } }));
  assert.equal(h.login, "bob");
  assert.equal(h.uploads.length, 0);
  h.login = "alice";
  await assert.rejects(h.run());
  assert.equal(h.uploads.length, 0);
});

test("a failed upload on a verified unchanged branch resumes without consuming another name", async () => {
  const h = publisher(), put = h.client.putContent;
  h.client.putContent = async () => { throw Error("offline"); };
  await assert.rejects(h.run());
  h.client.putContent = put;
  await h.run();
  assert.equal(h.branches.size, 1);
  assert.equal(h.prs.length, 1);
});

test("a completed upload with a lost response is reconciled by reading the exact file, not sent twice", async () => {
  const h = publisher(), put = h.client.putContent;
  h.client.putContent = async (...args) => { await put(...args); throw Error("offline"); };
  await assert.rejects(h.run());
  h.client.getContent = async () => ({ sha: "blob", text: h.uploads[0].text });
  h.client.commit = async () => ({ author: { login: "alice" }, parents: [{ sha: "base" }], files: [{ filename: "docs/A.md" }] });
  await h.run();
  assert.equal(h.uploads.length, 1);
  assert.equal(h.prs.length, 1);
});

test("an unclear upload is taken up only when the branch holds this member's one commit with exactly this page", async () => {
  const cases = {
    "another author": { author: { login: "bob" } },
    "another starting point": { parents: [{ sha: "elsewhere" }] },
    "a merge commit": { parents: [{ sha: "base" }, { sha: "other" }] },
    "another file": { files: [{ filename: "docs/B.md" }] },
    "a second file": { files: [{ filename: "docs/A.md" }, { filename: "docs/B.md" }] },
    "another text": { text: "a colleague's text\n" },
  };
  for (const [name, { text, ...commit }] of Object.entries(cases)) {
    const h = publisher(), put = h.client.putContent;
    h.client.putContent = async (...args) => { await put(...args); throw Error("offline"); };
    await assert.rejects(h.run());
    h.client.putContent = put;
    h.client.getContent = async () => ({ sha: "blob", text: text ?? h.uploads[0].text });
    h.client.commit = async () => ({ author: { login: "alice" }, parents: [{ sha: "base" }], files: [{ filename: "docs/A.md" }], ...commit });
    let asked = 0;
    await assert.rejects(h.run({ confirmRestart: async () => { asked++; return false; } }));
    assert.deepEqual([asked, h.uploads.length, h.prs.length], [1, 1, 0], name);
  }
});

test("a branch that a colleague changed is never offered or recorded as this member's publication", async () => {
  const moved = publisher(), put = moved.client.putContent;
  moved.client.putContent = async (...args) => {
    const result = await put(...args);
    moved.branches.set(args[2].branch, "colleague");
    return result;
  };
  await assert.rejects(moved.run());
  assert.equal(moved.prs.length, 0);
  const opened = publisher(), create = opened.client.createPull;
  opened.client.createPull = async (...args) => { await create(...args); throw Error("offline"); };
  await assert.rejects(opened.run());
  const [branch] = opened.branches.keys();
  opened.branches.set(branch, "colleague");
  opened.prs[0].head.sha = "colleague";
  let asked = 0;
  await assert.rejects(opened.run({ confirmRestart: async () => { asked++; return false; } }));
  assert.deepEqual([asked, opened.uploads.length, opened.prs.length], [1, 1, 1]);
});

test("an ambiguous branch creation never authorizes a write to a matching ref", async () => {
  const h = publisher(), create = h.client.createRef;
  h.client.createRef = async (...args) => { await create(...args); throw Error("offline"); };
  await assert.rejects(h.run());
  await assert.rejects(h.run());
  assert.equal(h.uploads.length, 0);
});

test("a page rename releases the original lock and a legacy receipt hashes only uploaded text", async () => {
  const h = publisher(), create = h.client.createPull;
  h.client.createPull = async (...args) => { h.file.path = "Docs/B.md"; return create(...args); };
  await assert.rejects(h.run());
  h.file.path = "Docs/A.md";
  await h.run();
  assert.equal(h.prs.length, 1);
  const legacy = publisher("---\norbit_published: org/one:docs/A.md@0123456789ab#4\n---\nv1\n");
  const open = legacy.client.createPull;
  legacy.client.createPull = async (...args) => {
    await legacy.app.vault.modify(legacy.file, (await legacy.app.vault.read(legacy.file)).replace("v1", "v2"));
    return open(...args);
  };
  const res = await legacy.run();
  assert.equal(res.record.hash, legacy.publish.textHash("v1\n"));
  assert.match(await legacy.app.vault.read(legacy.file), /v2/);
});

test("the private root is neither bindable nor publishable and unsaved editor text blocks export", async () => {
  const h = publisher();
  assert.equal(h.load("bindings").safeFolder("私有/Notes"), false);
  h.file.path = "私有/Notes/A.md";
  await assert.rejects(h.run());
  h.file.path = "Docs/A.md";
  h.app.workspace.getLeavesOfType = () => [{ view: { file: h.file, editor: { getValue: () => "unsaved" } } }];
  await assert.rejects(h.run());
  assert.equal(h.uploads.length, 0);
});

test("an existing PR must still belong to this account and match the head confirmed in the dialog", async () => {
  const h = publisher();
  const pull = { number: 7, state: "open", user: { login: "alice" }, head: { ref: "docs/old", sha: "a", repo: { full_name: "Org/One" } } };
  h.client.pull = async () => pull;
  await assert.rejects(h.run({ pull: { ...pull, head: { ...pull.head, sha: "" } } }));
  await assert.rejects(h.run({ pull: { ...pull, head: { ...pull.head, sha: "b" } } }));
  h.client.pull = async () => ({ ...pull, user: { login: "bob" } });
  await assert.rejects(h.run({ pull }));
  assert.equal(h.uploads.length, 0);
  h.client.pull = async () => pull;
  const result = await h.run({ pull });
  assert.equal(result.pr, 7);
  assert.equal(h.uploads[0].branch, "docs/old");
});

test("a previous PR's changed file needs separate confirmation and a conditional write", async () => {
  const h = publisher();
  const pull = { number: 7, state: "open", user: { login: "alice" }, head: { ref: "docs/old", sha: "a", repo: { full_name: "Org/One" } } };
  h.client.pull = async () => pull;
  h.client.getContent = async () => ({ sha: "blob", text: "changed on GitHub" });
  await assert.rejects(h.run({ pull }));
  assert.equal(h.uploads.length, 0);
  await h.run({ pull, confirmReplace: async () => true });
  assert.equal(h.uploads[0].sha, "blob");
});