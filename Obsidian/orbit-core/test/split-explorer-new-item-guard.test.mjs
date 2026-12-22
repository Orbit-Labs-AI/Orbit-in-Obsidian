import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

class TFile {}
class TFolder {
  constructor(path) { this.path = path; }
  isRoot() { return this.path === "/"; }
  getParentPrefix() { return this.isRoot() ? "" : this.path + "/"; }
}

const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));

function host({ folders = ["Work", "Other"], taken = [] } = {}) {
  const shown = [];
  const written = [];
  const disposers = [];
  const denied = new Set();
  const asked = [];
  const paths = new Set([...folders, ...taken]);
  const obsidian = {
    TFile, TFolder, moment: { locale: () => "en" }, normalizePath: path => path, debounce: run => run,
    FileSystemAdapter: class {}, FuzzySuggestModal: class {},
    Notice: class { constructor(text) { shown.push(text); } },
  };
  const write = method => async path => { written.push(method + " " + path); paths.add(path); return path; };
  const vault = {
    getAvailablePath(base, extension) {
      const named = count => base + (count ? " " + count : "") + (extension ? "." + extension : "");
      let count = 0;
      while (paths.has(named(count))) count += 1;
      return named(count);
    },
    create: write("create"), createFolder: write("createFolder"), createBinary: write("createBinary"),
  };
  const app = {
    vault,
    async importAttachments(files, folder) {
      const made = [];
      for (const { name, extension, data, content } of files) {
        await data;
        const path = vault.getAvailablePath((folder?.getParentPrefix() ?? "Attachments/") + (name === "Pasted image" ? name + " 7" : name), extension);
        if (!content) { made.push(await vault.createBinary(path)); continue; }
        await vault.createFolder(path);
        for (const page of content) made.push(await vault.createBinary(vault.getAvailablePath(path + "/" + page, "md")));
      }
      return made;
    },
  };
  const original = { ...vault, importAttachments: app.importAttachments };
  const plugin = {
    app,
    register: dispose => disposers.push(dispose),
    kindAt: path => (path === "" || paths.has(path) ? "folder" : null),
    mayChange(action, from, to, { quiet = false } = {}) {
      asked.push(action + " " + to + (quiet ? "" : " aloud"));
      return [...denied].some(path => to === path || to.startsWith(path + "/")) ? { kind: "access" } : null;
    },
    noticeRefusal: () => shown.push("refused"),
    refusalText: () => "Ann is in charge here.",
  };
  const guard = loadOrbitModule("split-explorer/new-item-guard.js", { obsidian }).guardNewItems(plugin);
  const createNewFile = (path, { wait } = {}) => guard.creating(async () => {
    const place = vault.getAvailablePath(path, "md");
    await wait;
    if (!plugin.kindAt(parentOf(place))) await vault.createFolder(parentOf(place));
    return vault.create(place);
  });
  return { vault, app, guard, plugin, denied, asked, shown, written, disposers, original, createNewFile };
}

describe("the right to create a new item is asked for again when Obsidian writes it", () => {
  it("at the name that Obsidian chose, also for the folders it makes on the way, and without a second reminder", async () => {
    const { createNewFile, asked, written } = host({ taken: ["Work/plan.md"] });
    await createNewFile("Work/plan");
    await createNewFile("Work/New/idea");
    assert.deepEqual(written, ["create Work/plan 1.md", "createFolder Work/New", "create Work/New/idea.md"]);
    assert.ok(asked.includes("create Work/plan 1.md") && asked.includes("mkdir Work/New"), asked.join(", "));
    assert.deepEqual(asked.filter(question => question.endsWith("aloud")), []);
  });

  it("and a right lost while Obsidian works stops the write, whatever the letter case, while other writes go on", async () => {
    for (const path of ["Work/plan", "work/plan"]) {
      const { createNewFile, vault, denied, shown, written } = host({ folders: ["Work", "work", "Other"] });
      const wait = Promise.withResolvers();
      const made = createNewFile(path, { wait: wait.promise });
      denied.add("Work").add("work");
      await vault.create("Work/another plugin.md");
      wait.resolve();
      await assert.rejects(made, /Ann is in charge/);
      assert.deepEqual([written, shown], [["create Work/another plugin.md"], ["refused"]]);
      await vault.create("Work/plan.md");
      assert.equal(written.length, 2, "nothing is watched once the creation is over");
    }
  });

  it("two creations that overlap keep their own places", async () => {
    const { createNewFile, denied, written } = host();
    const wait = Promise.withResolvers();
    const first = createNewFile("Work/one", { wait: wait.promise });
    const second = createNewFile("Other/two", { wait: wait.promise });
    denied.add("Work");
    wait.resolve();
    await assert.rejects(first);
    assert.equal(await second, "Other/two.md");
    assert.deepEqual(written, ["create Other/two.md"]);
  });

  it("a path that leads out of its folder is refused with its own sentence", async () => {
    const { createNewFile, shown, written } = host();
    await assert.rejects(createNewFile("Work/../Other/x"));
    assert.deepEqual(written, []);
    assert.equal(shown.length, 1);
    assert.notEqual(shown[0], "refused");
  });
});

describe("files imported into a folder", () => {
  const png = (name, more) => ({ name, extension: "png", ...more });

  it("are asked for one by one; the import ends at the first that may not be written and keeps the ones before it", async () => {
    const { app, denied, shown, written } = host();
    denied.add("Work/b.png");
    assert.deepEqual(await app.importAttachments([png("a"), png("b"), png("c")], new TFolder("Work")), []);
    assert.deepEqual([written, shown], [["createBinary Work/a.png"], ["refused"]]);
  });

  it("include everything inside an imported folder, a pasted image and a folder that is renamed meanwhile", async () => {
    const { app, denied, written } = host();
    denied.add("Work/Trip/secret.md").add("New/late.png").add("Work/Pasted image 7.png");
    await app.importAttachments([{ name: "Trip", content: ["day", "secret", "end"] }], new TFolder("Work"));
    await app.importAttachments([png("Pasted image")], new TFolder("Work"));
    assert.deepEqual(written, ["createFolder Work/Trip", "createBinary Work/Trip/day.md"]);
    const folder = new TFolder("Work");
    const wait = Promise.withResolvers();
    const late = app.importAttachments([png("late", { data: wait.promise })], folder);
    folder.path = "New";
    wait.resolve();
    await late;
    assert.ok(!written.includes("createBinary New/late.png"));
  });

  it("without a folder of their own, and what another plugin writes meanwhile, are left alone", async () => {
    const { app, vault, denied, written } = host();
    denied.add("Attachments").add("Work/other.png");
    await app.importAttachments([png("a")], null);
    const wait = Promise.withResolvers();
    const running = app.importAttachments([png("b", { data: wait.promise })], new TFolder("Work"));
    await vault.createBinary("Work/other.png");
    wait.resolve();
    await running;
    assert.deepEqual(written, ["createBinary Attachments/a.png", "createBinary Work/other.png", "createBinary Work/b.png"]);
  });
});

it("Obsidian's own methods are back after the plugin's disposers ran", () => {
  const { vault, app, original, disposers } = host();
  assert.notEqual(vault.create, original.create);
  for (const dispose of disposers) dispose();
  for (const [name, method] of Object.entries(original)) assert.ok((name === "importAttachments" ? app : vault)[name] === method, name);
});
