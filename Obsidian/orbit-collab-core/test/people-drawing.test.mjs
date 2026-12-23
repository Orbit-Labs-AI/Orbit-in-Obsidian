import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PLAN = "Notes/Plan.md", TEXT = "---\nAuthor:\n  - alice\n  - bob\nOwner: alice\n---\nPlan\n";

async function drawing(t) {
  const host = createObsidian({ files: { [PLAN]: TEXT } });
  t.after(() => host.dispose());
  await host.start();
  const { app, workspace, vault, dom } = host, { source } = host.sandbox(), leaf = workspace.getLeaf("tab"), asked = [], state = { over: false, members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }] };
  await leaf.openFile(vault.getFileByPath(PLAN));
  const root = leaf.view.containerEl, header = root.querySelector(".view-header-title-container") || root.createDiv({ cls: "view-header-title-container" });
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const drawn = new (source("orbit-collab-core/people-drawing.js").PeopleDrawing)({
    app, pagePeople: { setAuthors: async (...args) => { asked.push(args); } }, actor: () => "alice", members: () => state.members, isAdmin: () => false, access: () => null,
    excludedFolders: () => [], validatePath() {}, allowed: () => true, openMember: (...args) => asked.push(args), notifyError(error) { throw error; }, disposed: () => state.over,
  });
  return { drawn, dom, root, header, asked, state, names: () => [...header.querySelectorAll(".orbit-author-chip")].map(chip => chip.querySelector(".orbit-person").getAttribute("aria-label")) };
}

test("the people of an open page are drawn from its text; a click asks for the change and writes nothing itself", async t => {
  const { drawn, root, header, asked, state, names } = await drawing(t);
  drawn.decorate();
  assert.deepEqual(names(), ["Alice · @alice", "Bob · @bob"]);
  header.querySelectorAll(".orbit-author-remove")[1].click();
  assert.deepEqual(asked, [[PLAN, { remove: ["bob"] }]]);
  state.members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Robert" }];
  drawn.decorateView(drawn.mdLeaves()[0].view);
  assert.equal(root.querySelectorAll(".orbit-author-control").length, 1);
  state.over = true;
  drawn.dispose();
  assert.equal(root.querySelectorAll(".orbit-author-control").length, 0);
});

test("a mention in a rendered page opens its member, and one of everybody the member's own mentions", async t => {
  const { drawn, dom, asked } = await drawing(t), page = dom.document.body.createDiv();
  page.createEl("p", { text: "Hi @bob and @all" });
  page.createEl("code", { text: "@bob" });
  drawn.renderMentions(page, { sourcePath: PLAN });
  assert.equal(page.querySelector("code").childElementCount, 0);
  for (const mention of page.querySelectorAll(".orbit-mention button")) mention.click();
  assert.deepEqual(asked, [["bob"], ["alice", "mentions"]]);
});
