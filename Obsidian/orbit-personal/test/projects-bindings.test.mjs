import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { notices, projectsApp, settle, startProjects } from "./helpers/projects-app.mjs";

const require = requireWithObsidian(import.meta.url);
const { place } = require("../core/store-layout.js");
const { matchProject } = require("../plugins/orbit-projects/src/bindings.js");

const FILE = place("projects");
const listed = app => JSON.parse(app.files.get(FILE)).projects;
const fileOf = (...projects) => `${JSON.stringify({ schema: 1, projects }, null, 2)}\n`;
const site = { id: "acme/site:Site", name: "Website", repo: "acme/site", folder: "Site", branch: "next", host: "github.com", isDefault: true };

async function started(files = {}) {
  const app = projectsApp();
  for (const [path, text] of Object.entries(files)) app.put(path, text);
  return { app, plugin: await startProjects(app) };
}

describe("the connected folders in Orbit/projects.json", () => {
  for (const [name, broken] of [["is half written", '{"schema": 1, "projects": [{"repo": "acme/si'], ["is empty", ""], ["comes from a later version", '{"schema": 9, "projects": []}']]) {
    it(`saves nothing over a file that ${name}, and says so`, async () => {
      const { app, plugin } = await started({ "Site/a.md": "a", "App/b.md": "b", [FILE]: broken });
      await assert.rejects(() => plugin.bindProject({ repo: "acme/app", folder: "App" }), error => error.code === "NOT_READY" && error.message.includes(FILE));
      assert.equal(app.files.get(FILE), broken);
      plugin.onunload();
    });
  }

  it("keeps the known folders while the file cannot be read, and reads them again when it is back", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", [FILE]: fileOf(site) });
    app.put(FILE, "{");
    await plugin.loadStore();
    assert.deepEqual(plugin.projects().map(p => p.repo), ["acme/site"]);
    assert.match(plugin.bindingsProblem, /projects\.json/);
    app.put(FILE, fileOf({ ...site, repo: "acme/docs" }));
    await plugin.loadStore();
    assert.deepEqual(plugin.projects().map(p => p.repo), ["acme/docs"]);
    assert.equal(plugin.bindingsProblem, "");
    plugin.onunload();
  });

  it("adds a folder to the list as it is on the disk, not to the list read at the start", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", "App/b.md": "b", [FILE]: fileOf() });
    app.put(FILE, fileOf(site));
    await plugin.bindProject({ repo: "acme/app", folder: "App" });
    assert.deepEqual(listed(app).map(p => p.repo), ["acme/site", "acme/app"]);
    plugin.onunload();
  });

  it("keeps both folders when two are connected at the same moment", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", "App/b.md": "b" });
    await Promise.all([plugin.bindProject({ repo: "acme/site", folder: "Site" }), plugin.bindProject({ repo: "acme/app", folder: "App" })]);
    assert.deepEqual(listed(app).map(p => p.folder).sort(), ["App", "Site"]);
    plugin.onunload();
  });

  it("leaves an entry in the file that it cannot use", async () => {
    const odd = { repo: "not a repository", folder: "Old", note: "mine" };
    const { app, plugin } = await started({ "Site/a.md": "a", [FILE]: fileOf(odd) });
    await plugin.bindProject({ repo: "acme/site", folder: "Site" });
    assert.deepEqual(listed(app).find(p => p.folder === "Old"), odd);
    plugin.onunload();
  });

  it("takes over a list that another device changed", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const { app, plugin } = await started({ "Site/a.md": "a" });
      app.emit("create", app.put(FILE, fileOf(site)));
      mock.timers.tick(1000);
      await settle();
      assert.deepEqual(plugin.projects().map(p => p.repo), ["acme/site"]);
      plugin.onunload();
    } finally { mock.timers.reset(); }
  });
});

describe("one folder and its repository", () => {
  it("connects a folder to the repository named last", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", [FILE]: fileOf(site) });
    await plugin.bindProject({ repo: "acme/new-site", folder: "Site" });
    assert.deepEqual(listed(app).map(p => p.repo), ["acme/new-site"]);
    assert.equal(plugin.projectOf("Site/a.md").repo, "acme/new-site");
    plugin.onunload();
  });

  it("keeps the name, the branch and the default mark when only the folder changes", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", "Web/a.md": "a", [FILE]: fileOf(site) });
    await plugin.bindProject({ repo: "acme/site", folder: "Web", previousRepo: "acme/site", previousFolder: "Site" });
    assert.deepEqual(listed(app), [{ ...site, id: "acme/site:Web", folder: "Web" }]);
    plugin.onunload();
  });

  it("finds the folder of a note whatever the case and the form of the accents", async () => {
    const parent = { ...site, folder: "Projets" }, child = { ...site, repo: "acme/ete", folder: "Projets/\u00c9t\u00e9" };
    assert.equal(matchProject([parent, child], "projets/E\u0301te\u0301/plan.md").repo, "acme/ete");
  });

  it("stores a folder as the vault spells it, and refuses one that does not exist", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a" });
    await plugin.bindProject({ repo: "acme/site", folder: " site/ " });
    assert.equal(listed(app)[0].folder, "Site");
    await assert.rejects(() => plugin.bindProject({ repo: "acme/app", folder: "Stie" }), /Stie/);
    await assert.rejects(() => plugin.bindProject({ repo: "acme/app", folder: "Orbit/data" }), { code: "INVALID_ARGUMENT" });
    assert.equal(listed(app).length, 1);
    plugin.onunload();
  });

  it("refuses a repository name that is only dots", async () => {
    const { plugin } = await started({ "Site/a.md": "a" });
    for (const repo of ["../..", "acme/..", "./site"]) await assert.rejects(() => plugin.bindProject({ repo, folder: "Site" }), { code: "INVALID_ARGUMENT" });
    plugin.onunload();
  });

  it("removes a repository's folder when only the repository is named, and says when there is none", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", [FILE]: fileOf(site) });
    await assert.rejects(() => plugin.api.request({ operation: "projects.set", repo: "acme/other", remove: true }), { code: "NOT_FOUND" });
    assert.equal(listed(app).length, 1);
    await plugin.api.request({ operation: "projects.set", repo: "acme/site", remove: true });
    assert.deepEqual(listed(app), []);
    plugin.onunload();
  });
});

describe("a connected folder that is renamed or moved", () => {
  it("stays connected, also with the folders inside it", async () => {
    const docs = { ...site, id: "acme/docs:Site/Docs", repo: "acme/docs", folder: "Site/Docs", isDefault: false };
    const { app, plugin } = await started({ "Site/a.md": "a", "Site/Docs/b.md": "b", [FILE]: fileOf(site, docs) });
    app.move("Site", "Web/Site");
    await settle();
    assert.deepEqual(listed(app).map(p => p.folder), ["Web/Site", "Web/Site/Docs"]);
    assert.equal(plugin.projectOf("Web/Site/Docs/b.md").repo, "acme/docs");
    plugin.onunload();
  });

  it("follows two renames in a row to the last name", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", [FILE]: fileOf(site) });
    app.move("Site", "Design");
    app.move("Design", "Final");
    await settle(30);
    assert.deepEqual(listed(app).map(p => p.folder), ["Final"]);
    plugin.onunload();
  });

  it("writes nothing when another folder moves", async () => {
    const { app, plugin } = await started({ "Site/a.md": "a", "Other/b.md": "b", [FILE]: fileOf(site) });
    const before = app.files.get(FILE);
    app.move("Other", "Else");
    await settle();
    assert.equal(app.files.get(FILE), before);
    assert.equal(notices.filter(text => /folder/.test(text)).length, 0);
    plugin.onunload();
  });
});
