import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { obsidianStub, requireWithObsidian } from "./helpers/obsidian.mjs";
import { githubStandIn, notices, projectsApp, settle, startProjects } from "./helpers/projects-app.mjs";

const require = requireWithObsidian(import.meta.url);
const { place } = require("../core/store-layout.js");

const REPO = "acme/site", ISSUES = `/repos/${REPO}/issues`, FOLDER = place("publications");
const lost = () => Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });

function issueServer() {
  const issues = new Map(), server = { issues, after: null };
  server.answer = async request => {
    const number = Number(/\/issues\/(\d+)$/.exec(request.path)?.[1]) || 0;
    if (request.method === "GET" && request.path === ISSUES) return { json: [...issues.values()].reverse() };
    if (request.method === "GET" || request.path === "/graphql") return { status: 502, text: "Bad Gateway" };
    const refusal = await server.before?.(request);
    if (refusal) return refusal;
    if (number && !issues.has(number)) return { status: 410, json: { message: "This issue was deleted" } };
    const id = number || 11 + server.made++;
    issues.set(id, { number: id, title: request.body.title, body: request.body.body, html_url: `https://github.com/${REPO}/issues/${id}` });
    await server.after?.(request);
    return { status: number ? 200 : 201, json: issues.get(id) };
  };
  server.made = 0;
  return server;
}

let app, plugin, server, github;
beforeEach(async () => {
  notices.length = 0;
  app = projectsApp();
  app.put("Site/plan.md", "# Plan\nFirst text");
  app.put("Orbit/projects.json", JSON.stringify({ schema: 1, projects: [{ repo: REPO, folder: "Site" }] }));
  server = issueServer();
  github = githubStandIn(request => server.answer(request));
  plugin = await startProjects(app, { github });
});
afterEach(() => plugin.onunload());

const show = path => { app.activeView = { file: app.note(path) }; };
const publish = async path => {
  show(path);
  await plugin.commands.get("publish-note").callback();
  await settle(40);
};
const records = () => [...app.files.keys()].filter(path => path.startsWith(`${FOLDER}/`)).map(path => JSON.parse(app.files.get(path)));
const sent = () => github.writes().map(request => `${request.method} ${request.path.slice(ISSUES.length)}`);

describe("publishing a note", () => {
  it("opens an issue the first time and updates it from then on", async () => {
    await publish("Site/plan.md");
    app.put("Site/plan.md", "# Plan\nSecond text ![[map.png]]");
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11"]);
    assert.equal(server.issues.get(11).body, "Second text");
    assert.deepEqual(records().map(r => [r.path, r.repo, r.number]), [["Site/plan.md", REPO, 11]]);
    assert.deepEqual(notices, ["Note published as acme/site#11.", "Note published as acme/site#11. Left out: 1 pictures, embedded notes or queries of this vault."]);
  });

  it("says in one sentence why it could not be done", async () => {
    app.activeView = null;
    await plugin.commands.get("publish-note").callback();
    app.put("Elsewhere/a.md", "a");
    await publish("Elsewhere/a.md");
    server.before = async () => ({ status: 403, json: { message: "Resource not accessible" } });
    await publish("Site/plan.md");
    await settle();
    assert.equal(notices.length, 3);
    assert.match(notices[0], /Open a note first/);
    assert.match(notices[1], /No project bound/);
    assert.match(notices[2], /does not let your login/);
    assert.equal(records().length, 0);
  });

  it("opens one issue when the command is given twice", async () => {
    show("Site/plan.md");
    const { callback } = plugin.commands.get("publish-note");
    callback();
    callback();
    await settle(40);
    assert.deepEqual(sent(), ["POST "]);
    assert.ok(notices.includes("This note is being published already."));
  });

  it("finds the issue again when GitHub's answer to it was lost", async () => {
    server.after = async () => { server.after = null; throw lost(); };
    await publish("Site/plan.md");
    assert.equal(records().length, 0);
    assert.match(notices[0], /could not be reached/);
    app.put("Site/plan.md", "# Plan\nBetter text");
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11"]);
    assert.equal(server.issues.size, 1);
    assert.equal(server.issues.get(11).body, "Better text");
  });

  it("updates the same issue when its record could not be saved, also after a restart", async () => {
    const { write } = app.vault.adapter;
    app.vault.adapter.write = async (path, text) => {
      if (path.startsWith(FOLDER)) throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" });
      return write(path, text);
    };
    await publish("Site/plan.md");
    assert.match(notices[0], /published as acme\/site#11, but the record/);
    app.vault.adapter.write = write;
    plugin.onunload();
    plugin = await startProjects(app, { github });
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11"]);
    assert.deepEqual(records().map(r => r.number), [11]);
  });

  it("opens a new issue when the old one was deleted on GitHub", async () => {
    await publish("Site/plan.md");
    server.issues.clear();
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11", "POST "]);
    assert.deepEqual(records().map(r => r.number), [12]);
  });

  it("updates the issue that another device opened since the start", async () => {
    app.files.set(`${FOLDER}/0f8fad5b-d9cb-469f-a165-70867728950e.json`, JSON.stringify({ schema: 1, path: "Site/plan.md", repo: REPO, number: 5, updatedAt: "2026-12-01T00:00:00.000Z" }));
    server.issues.set(5, { number: 5 });
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["PATCH /5"]);
  });

  it("opens no second issue while a record cannot be read, and names the file", async () => {
    app.files.set(`${FOLDER}/broken.json`, '{"schema": 1, "path": "Site/pl');
    show("Site/plan.md");
    await assert.rejects(() => plugin.publishActiveNote(), error => error.code === "NOT_READY" && error.message.includes("broken.json"));
    assert.deepEqual(sent(), []);
  });

  it("sends the words that are typed but not saved yet", async () => {
    const file = app.note("Site/plan.md"), typed = "# Plan\nFirst text and more";
    const view = { file, lastSavedData: app.files.get("Site/plan.md"), data: typed, dirty: true, getViewData: () => view.data, setViewData: text => { view.data = text; } };
    app.leaves.push({ view });
    await publish("Site/plan.md");
    assert.equal(server.issues.get(11)?.body, "First text and more");
    assert.equal(app.files.get("Site/plan.md"), typed);
    app.leaves.length = 0;
  });

  it("keeps notes in private folders, hidden folders and Orbit's own folder out", async () => {
    await plugin.bindProject({ repo: REPO, folder: "" });
    for (const path of ["Private/a.md", "Site/私有/b.md", "Orbit/任务.md", ".trash/c.md"]) {
      app.put(path, "secret");
      await publish(path);
      assert.match(notices.at(-1), /stays in this vault/, path);
    }
    assert.deepEqual(sent(), []);
    app.put("Private/Blog/post.md", "for everyone");
    await plugin.bindProject({ repo: "acme/blog", folder: "Private/Blog" });
    await publish("Private/Blog/post.md");
    assert.equal(github.writes().length, 1);
  });

  it("keeps a private folder out also when the note falls to the repository that is meant for all other notes", async () => {
    await plugin.bindProject({ repo: REPO, folder: "Site", isDefault: true });
    app.put("Private/diary.md", "secret");
    await publish("Private/diary.md");
    assert.match(notices.at(-1), /stays in this vault/);
    app.put("Ideas/one.md", "for everyone");
    await publish("Ideas/one.md");
    assert.deepEqual(sent(), ["POST "]);
  });
});

describe("a published note that moves or goes away", () => {
  it("keeps its issue under a new name, also inside a renamed folder", async () => {
    await publish("Site/plan.md");
    app.move("Site/plan.md", "Site/roadmap.md");
    await settle();
    app.move("Site", "Web");
    await settle();
    assert.deepEqual(records().map(r => r.path), ["Web/roadmap.md"]);
    app.put("Web/roadmap.md", "# Roadmap");
    app.put("Web/plan.md", "# Another plan");
    await publish("Web/roadmap.md");
    await publish("Web/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11", "POST "]);
  });

  it("keeps its folder connected when only its record cannot be saved, and says so", async () => {
    await publish("Site/plan.md");
    const { write } = app.vault.adapter;
    app.vault.adapter.write = async (path, text) => {
      if (path.startsWith(FOLDER)) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      return write(path, text);
    };
    app.move("Site", "Web");
    await settle();
    assert.equal(plugin.projectOf("Web/plan.md")?.repo, REPO);
    assert.match(notices.at(-1), /EBUSY/);
  });

  it("asks before a new note of the same name replaces the issue of a deleted one", async () => {
    await publish("Site/plan.md");
    app.drop("Site/plan.md");
    app.put("Site/plan.md", "# Something else");
    const asked = [];
    let answer = "";
    plugin.askSameNote = async record => { asked.push(record.number); return answer; };
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST "]);
    answer = "new";
    await publish("Site/plan.md");
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "POST ", "PATCH /12"]);
    assert.deepEqual(asked, [11, 11]);
    assert.equal(server.issues.get(11).body, "First text");
  });

  it("updates the old issue when the same note was put back, and asks only once", async () => {
    await publish("Site/plan.md");
    app.drop("Site/plan.md");
    app.put("Site/plan.md", "# Plan\nBack again");
    let asked = 0;
    plugin.askSameNote = async () => { asked++; return "same"; };
    await publish("Site/plan.md");
    await publish("Site/plan.md");
    assert.deepEqual(sent(), ["POST ", "PATCH /11", "PATCH /11"]);
    assert.equal(asked, 1);
  });
});

describe("the dialogs of Projects", () => {
  const controls = () => {
    const buttons = [], fields = [], { Setting } = obsidianStub, before = Object.getOwnPropertyDescriptors(Setting.prototype);
    const chain = made => new Proxy(made, { get: (target, key) => (key in target ? target[key] : () => chain(target)) });
    Object.assign(Setting.prototype, {
      setName() { return this; },
      setDesc() { return this; },
      addText(build) { const field = {}; fields.push(field); const text = chain({ onChange: change => { field.type = change; return text; } }); build(text); return this; },
      addButton(build) { const button = {}; buttons.push(button); const made = chain({ setButtonText: label => { button.label = label; return made; }, onClick: press => { button.press = press; return made; } }); build(made); return this; },
    });
    const restore = () => {
      for (const key of Object.keys(Setting.prototype)) if (!(key in before)) delete Setting.prototype[key];
      Object.defineProperties(Setting.prototype, before);
    };
    return { fields, restore, press: label => buttons.find(button => button.label === label).press() };
  };

  it("keep the text when an input method closes its list with Escape, save once, and stay open after a refusal", async () => {
    const { BindProjectModal } = require("../plugins/orbit-projects/src/plugin.js"), env = renderEnv(), form = controls();
    try {
      let closed = 0;
      obsidianStub.Modal.prototype.onEscapeKey = () => { closed++; };
      const modal = new BindProjectModal(app, plugin, {});
      modal.contentEl = env.doc.createElement("div");
      modal.close = () => { closed++; };
      modal.onOpen();
      modal.onEscapeKey({ key: "Escape", isComposing: true });
      assert.equal(closed, 0);
      form.fields[0].type("nonsense");
      form.press("Save binding");
      await settle();
      assert.equal(closed, 0);
      assert.match(notices.at(-1), /account\/repo/);
      form.fields[0].type("acme/docs");
      form.fields[1].type("Site");
      form.press("Save binding");
      form.press("Save binding");
      await settle();
      assert.equal(notices.filter(text => text === "Project binding saved.").length, 1);
      assert.equal(closed, 1);
    } finally {
      delete obsidianStub.Modal.prototype.onEscapeKey;
      form.restore();
    }
  });

  it("ask whether it is the same note, and take a closed dialog for no answer", async () => {
    const env = renderEnv(), form = controls(), { prototype } = obsidianStub.Modal, { open, close } = prototype;
    let shown = null;
    prototype.open = function () { shown = this; this.contentEl = env.doc.createElement("div"); this.onOpen(); };
    prototype.close = function () { this.onClose(); };
    try {
      const first = plugin.askSameNote({ repo: REPO, number: 11 });
      form.press("Publish as a new issue");
      assert.equal(await first, "new");
      const second = plugin.askSameNote({ repo: REPO, number: 12 });
      form.press("Update acme/site#12");
      assert.equal(await second, "same");
      const third = plugin.askSameNote({ repo: REPO, number: 13 });
      shown.close();
      assert.equal(await third, "");
    } finally {
      Object.assign(prototype, { open, close });
      form.restore();
    }
  });
});
