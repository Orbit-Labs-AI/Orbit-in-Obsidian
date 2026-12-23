import test from "node:test";
import assert from "node:assert/strict";

import { sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { identityWith, PANES, PLUGIN_ID, team } from "./vault-device.mjs";

const REVIEW_PAGE = 30;
const pending = { state: "pending", waiting: true, round: 1 };
const page = ({ reviewers = ["bob"], more = "" } = {}) => "---\norigin: agent\nstatus: review\norbit_reviewers:\n" + reviewers.map(name => "  - " + name + "\n").join("") + more + "---\nText";
const pages = (folder, count) => Array.from({ length: count }, (_, index) => folder + "/p" + String(index + 1).padStart(2, "0") + ".md");

async function reviewing(t, { waiting = { "Notes/a.md": pending }, files = {}, api = {}, settings, ...options } = {}) {
  const asked = [];
  const reviews = {
    get(path) {
      asked.push(path);
      if (!(path in waiting)) throw new Error("This page is not available for review.");
      return waiting[path];
    },
  };
  const identity = identityWith({ actor: "bob", reviews, ...api });
  const { d } = await team(t, {
    identity, layout: sidebarWith(...Object.values(PANES)), settings: { switcher: "Notes\n\nOther", ...settings },
    files: { "Notes/a.md": page(), "Notes/b.md": page(), "Notes/data.json": "{}", ...files }, ...options,
  });
  const box = pane => d.view(pane).containerEl;
  const list = (pane = "upper") => box(pane).querySelector(".split-explorer-review-list");
  const button = (pane = "upper") => box(pane).querySelector(".split-explorer-review-button");
  return {
    d, identity, waiting, asked, box, list, button,
    rows: pane => [...list(pane).querySelectorAll(".split-explorer-review-row")],
    listed(pane) { return this.rows(pane).map(row => row.dataset.path); },
    toggle: async (pane = "upper") => { d.dom.click(button(pane)); await d.settle(); },
    tell: (name, ...args) => d.app.workspace.trigger(name, ...args),
    async questions(work, ms = 0) {
      const before = asked.length;
      work();
      await d.clock.advance(ms);
      return asked.slice(before);
    },
  };
}

test("the review switch shows that it is on, and says it is pressed and usable", async t => {
  const { button, toggle } = await reviewing(t);
  const state = () => [button().hasClass("is-active"), button().getAttribute("aria-pressed"), button().getAttribute("aria-disabled")];
  await toggle();
  assert.deepEqual(state(), [true, "true", "false"]);
  await toggle();
  assert.deepEqual(state(), [false, "false", "false"]);
});

test("To review lists and counts every waiting page in the pane, including Agent pages and hidden file types", async t => {
  const waiting = { "Notes/a.md": pending, "Notes/b.md": { state: "revised", waiting: true } };
  const made = await reviewing(t, { waiting, files: { ".split-explorer": "/Notes/a.md\n" }, settings: { hiddenExtensions: ["md"] } });
  const { d, button, toggle } = made;
  assert.equal(d.plugin.api.sectionOf("Notes/a.md"), "agent");
  assert.equal(button().dataset.count, "2");
  assert.equal(button("middle").dataset.count, "");
  await toggle();
  assert.deepEqual(made.listed("upper"), Object.keys(waiting));
});

test("a change of the waiting pages updates the review button without rebuilding the pane's row", async t => {
  const { waiting, box, button, tell } = await reviewing(t);
  const parts = () => [...box("upper").querySelector(".split-explorer-row").children, button()];
  const before = parts();
  assert.equal(button().dataset.count, "1");
  waiting["Notes/b.md"] = pending;
  tell("orbit-reviews:changed", "Notes/b.md");
  assert.equal(button().dataset.count, "2");
  assert.equal(button().hasClass("is-empty"), false);
  assert.ok(parts().every((part, index) => part === before[index]));
});

test("a pane's row drawn again for other folders shows the count and the hidden state on its new review button", async t => {
  const { d, button, tell } = await reviewing(t, { waiting: { "Notes/a.md": pending, "Notes/b.md": pending }, settings: { switcher: "" } });
  const before = button();
  d.disk.outside.write("Third/c.md", "c");
  await d.settle();
  assert.ok(button() !== before, "the row is drawn again");
  assert.equal(button().dataset.count, "2");
  d.app.plugins.enabledPlugins.delete("orbit-identity");
  delete d.app.plugins.plugins["orbit-identity"];
  tell("orbit-identity:changed");
  await d.settle();
  assert.equal(button().hasClass("split-explorer-hidden"), true);
  assert.equal(button().dataset.count, "");
});

test("an orbit-reviews:changed for one tracked page asks Identity once, and for other paths nothing", async t => {
  const { questions, tell } = await reviewing(t);
  assert.deepEqual(await questions(() => tell("orbit-reviews:changed", "Notes/a.md")), ["Notes/a.md"]);
  assert.deepEqual(await questions(() => tell("orbit-reviews:changed", "Notes/data.json")), []);
  assert.deepEqual(await questions(() => tell("orbit-reviews:changed", "Gone/missing.json")), []);
});

test("a page whose review state changes is shown at once without a second question", async t => {
  const made = await reviewing(t);
  const { waiting, button, rows, questions, tell, toggle } = made;
  await toggle();
  waiting["Notes/b.md"] = { state: "changes-requested", waiting: true, round: 1 };
  assert.deepEqual(await questions(() => {
    tell("orbit-reviews:changed", "Notes/b.md");
    assert.equal(button().dataset.count, "2");
    assert.deepEqual(rows("upper").map(row => [row.dataset.path, row.querySelector(".split-explorer-review-chip")?.dataset.tone]), [["Notes/a.md", undefined], ["Notes/b.md", "orange"]]);
  }), ["Notes/b.md"]);
  waiting["Notes/a.md"] = null;
  tell("orbit-reviews:changed", "Notes/a.md");
  assert.equal(button().dataset.count, "1");
  assert.deepEqual(made.listed("upper"), ["Notes/b.md"]);
});

test("an edit of a page asks Identity again only when one of its review fields changed", async t => {
  const { d, questions } = await reviewing(t);
  const edit = text => questions(() => d.disk.outside.write("Notes/a.md", text), 1000);
  assert.deepEqual(await edit(page() + " and more"), []);
  assert.deepEqual(await edit(page({ more: "tags:\n  - plan\n" })), []);
  assert.deepEqual(await edit(page({ more: "orbit_review: pending\n" })), ["Notes/a.md"]);
});

test("the switch follows Identity's arrival even when no page changed", async t => {
  const { d, identity, button, tell } = await reviewing(t);
  const plugins = d.app.plugins;
  const present = async on => {
    if (on) Object.assign(plugins.plugins, { "orbit-identity": identity.plugin });
    else delete plugins.plugins["orbit-identity"];
    plugins.enabledPlugins[on ? "add" : "delete"]("orbit-identity");
    tell("orbit-identity:loaded");
    await d.settle();
  };
  await present(false);
  assert.equal(button().hasClass("split-explorer-hidden"), true);
  await present(true);
  assert.equal(button().hasClass("split-explorer-hidden"), false);
});

test("a login refresh collects the review candidates once", async t => {
  const { d, tell } = await reviewing(t);
  const { reviews } = d.plugin.suite;
  let loads = 0;
  const load = reviews.loadReviews.bind(reviews);
  reviews.loadReviews = options => { loads += 1; return load(options); };
  tell("orbit-identity:changed");
  await d.settle();
  assert.equal(loads, 1);
});

test("an orbit-collab:changed that leaves Identity's journal as it was asks Identity nothing; a journal change rechecks every candidate once", async t => {
  let revision = "7:bob";
  const { questions, tell } = await reviewing(t, { api: { journalRevision: () => revision } });
  const twice = () => { tell("orbit-collab:changed"); tell("orbit-collab:changed"); };
  assert.deepEqual(await questions(twice, 1000), []);
  revision = "8:bob";
  assert.deepEqual((await questions(twice, 1000)).sort(), ["Notes/a.md", "Notes/b.md"]);
});

test("without a journal revision from Identity every orbit-collab:changed rechecks the candidates and the open list", async t => {
  const made = await reviewing(t, { api: { journalRevision: undefined } });
  const { waiting, button, questions, tell, toggle } = made;
  await toggle();
  waiting["Notes/b.md"] = pending;
  assert.deepEqual((await questions(() => tell("orbit-collab:changed"), 1000)).sort(), ["Notes/a.md", "Notes/b.md"]);
  assert.equal(button().dataset.count, "2");
  assert.deepEqual(made.listed("upper"), ["Notes/a.md", "Notes/b.md"]);
});

const many = count => {
  const paths = pages("Long", count);
  return { waiting: Object.fromEntries(paths.map(path => [path, pending])), files: Object.fromEntries(paths.map(path => [path, page()])), settings: { switcher: "Long" } };
};

test("redrawing an expanded review list rounds up to full REVIEW_PAGE multiples so newly arriving pages appear at once", async t => {
  const { d, waiting, list, rows, tell, toggle } = await reviewing(t, many(40));
  d.dom.css(".split-explorer-review-list", { height: "300px", overflow: "auto" });
  await toggle();
  assert.equal(rows("upper").length, REVIEW_PAGE);
  d.dom.scroll(list(), 100_000);
  await d.settle();
  assert.equal(rows("upper").length, 40);
  const shown = count => {
    for (const [index, path] of pages("Long", 40).entries()) waiting[path] = index < count ? pending : null;
    tell("orbit-reviews:changed");
    return rows("upper").length;
  };
  assert.equal(shown(37), 37);
  assert.equal(shown(38), 38);
});

test("the End key draws all remaining pages of a review list and goes to the last", async t => {
  const count = REVIEW_PAGE * 2 + 15;
  const { d, rows, toggle } = await reviewing(t, many(count));
  d.dom.css(".split-explorer-review-list", { height: "300px", overflow: "auto" });
  await toggle();
  assert.equal(rows("upper").length, REVIEW_PAGE);
  assert.equal(d.plugin.reviewListKey(d.view("upper"), { key: "End", preventDefault() {} }), true);
  assert.equal(rows("upper").length, count);
  assert.deepEqual(rows("upper").filter(row => row.hasClass("has-focus")).map(row => row.dataset.path), ["Long/p" + count + ".md"]);
});

for (const version of ["1.15.1", "1.16.2"]) {
  test(`the review list takes the place of the tree and of its search field in Obsidian ${version}`, async t => {
    const { d, box, list, toggle } = await reviewing(t, { version, styled: true });
    const tree = d.view("upper").navFileContainerEl;
    const search = box("upper").querySelector(".nav-header").createDiv({ cls: "search-input-container", text: "Search" });
    const shown = () => [tree, search].map(el => d.dom.isShown(el));
    assert.deepEqual(shown(), [true, true]);
    await toggle();
    assert.deepEqual(shown(), [false, false]);
    assert.ok(d.dom.isShown(list()));
    await toggle();
    assert.deepEqual(shown(), [true, true]);
  });
}

test("without IntersectionObserver the review list draws every waiting page instead of stopping after the first batch", async t => {
  const { rows, toggle } = await reviewing(t, { ...many(REVIEW_PAGE + 5), globals: { IntersectionObserver: undefined } });
  await toggle();
  assert.equal(rows("upper").length, REVIEW_PAGE + 5);
});

test("each pane has its own review list, keeps its place in the tree while the list is open and follows the show-review command", async t => {
  const second = "产品与研发/子目录/测试.md";
  const made = await reviewing(t, {
    waiting: {
      "RootReview.md": pending,
      "公司/计划.md": { state: "changes-requested", waiting: true, round: 2 },
      "产品与研发/设计.md": { ...pending, round: 2 },
      [second]: { ...pending, waiting: false },
    },
    files: { "RootReview.md": page(), "公司/计划.md": page({ more: "Author:\n  - bob\n" }), "产品与研发/设计.md": page(), [second]: page({ reviewers: ["alice"] }) },
    settings: { switcher: "公司\n\n产品与研发" },
  });
  const { d, waiting, box, list, button, rows, tell, toggle } = made;
  assert.deepEqual(["upper", "middle"].map(pane => button(pane).dataset.count), ["2", "1"]);
  await toggle("upper");
  assert.deepEqual(made.listed("upper"), ["公司/计划.md", "RootReview.md"]);
  assert.equal(list("middle"), null);

  const tree = d.view("middle").navFileContainerEl;
  d.dom.css(".nav-files-container", { height: "20px", overflow: "auto" });
  d.dom.scroll(tree, 10);
  const place = tree.scrollTop;
  assert.ok(place > 0);
  await toggle("middle");
  assert.equal(box("middle").hasClass("split-explorer-reviewing"), true);
  assert.equal(rows("middle")[0].querySelector(".split-explorer-review-chip").dataset.tone, "gray", "a second round");
  waiting[second] = pending;
  tell("orbit-reviews:changed");
  assert.equal(button("middle").dataset.count, "2");
  assert.equal(rows("middle").length, 2);
  tree.scrollTop = 0;
  await toggle("middle");
  assert.equal(list("middle"), null);
  assert.equal(box("middle").hasClass("split-explorer-reviewing"), false);
  assert.equal(tree.scrollTop, place);

  const commands = Object.keys(d.app.commands.commands).filter(id => id.includes("show-review"));
  assert.deepEqual(commands, [PLUGIN_ID + ":show-review"]);
  d.app.workspace.setActiveLeaf(d.view("middle").leaf);
  d.app.commands.executeCommandById(commands[0]);
  await d.settle();
  assert.equal(rows("middle").length, 2);
  await d.on(d.host.unload(PLUGIN_ID));
  assert.equal(d.dom.document.querySelector(".split-explorer-review-list"), null);
});
