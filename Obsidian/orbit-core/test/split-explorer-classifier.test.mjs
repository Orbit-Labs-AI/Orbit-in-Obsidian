import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {
  isRoot() { return this.path === "/"; }
}

const OBSIDIAN = { TFile, TFolder, moment: { locale: () => "en" } };

function loadClassifier() {
  return loadOrbitModule("split-explorer/classifier.js", { obsidian: OBSIDIAN });
}

function vault(paths) {
  const root = Object.assign(new TFolder(), { path: "/", name: "", children: [], parent: null });
  const items = new Map([["/", root]]);
  const add = (path, folder) => {
    if (items.has(path)) return items.get(path);
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? root : add(path.slice(0, slash), true);
    const name = path.slice(slash + 1);
    const item = folder
      ? Object.assign(new TFolder(), { path, name, children: [], parent })
      : Object.assign(new TFile(), { path, name, parent, extension: name.includes(".") ? name.split(".").pop() : "" });
    parent.children.push(item);
    items.set(path, item);
    return item;
  };
  for (const path of paths) add(path.replace(/\/$/, ""), path.endsWith("/"));
  return { root, get: path => items.get(path), all: () => [...items.values()].filter(item => item !== root) };
}

function classifier(Classifier, rules = []) {
  const instance = new Classifier({ readProperty: () => null, isDisplayable: () => true });
  instance.setRules(rules);
  return instance;
}

function classifyAll(instance, v) {
  instance.masksOf(v.root);
  for (const item of v.all()) {
    instance.sectionOf(item);
    instance.kindOf(item);
  }
}

describe("split-explorer classifier", () => {
  it("two classifiers over the same items answer by their own rules, also after a plugin reload evaluates the module again", () => {
    const v = vault(["Alpha/", "Alpha/Plan.md", "Beta/Notes.md"]);
    const before = classifier(loadClassifier().Classifier, ["/Alpha/"]);
    classifyAll(before, v);
    assert.equal(before.sectionOf(v.get("Alpha/Plan.md")), "agent");
    const after = classifier(loadClassifier().Classifier, []);
    assert.equal(after.sectionOf(v.get("Alpha/Plan.md")), "human");
    assert.equal(after.sectionOf(v.get("Alpha")), "human");
    assert.equal(before.sectionOf(v.get("Alpha/Plan.md")), "agent");
  });

  it("classifying adds no property to Obsidian's file and folder objects", () => {
    const { Classifier, describeFast } = loadClassifier();
    const v = vault(["Alpha/", "Alpha/2026-01-02 Plan.md", "Alpha/Deep/Log.md", "Beta/Notes.md"]);
    const keys = new Map(v.all().map(item => [item, Object.keys(item).sort()]));
    const instance = classifier(Classifier, ["Log.md", "record: Alpha/Deep/"]);
    classifyAll(instance, v);
    for (const item of v.all()) describeFast(item);
    for (const [item, before] of keys) assert.deepEqual(Object.keys(item).sort(), before, item.path);
  });

  it("a change to one item makes only its own folder chain list again, while an unrelated folder keeps its listing", () => {
    const { Classifier } = loadClassifier();
    const v = vault(["Alpha/", "Alpha/Inner/", "Alpha/Inner/Plan.md", "Beta/", "Beta/Notes.md"]);
    const instance = classifier(Classifier);
    classifyAll(instance, v);
    const stamps = () => new Map(["/", "Alpha", "Alpha/Inner", "Beta"].map(path => [path, instance.listingStamp(path === "/" ? v.root : v.get(path))]));
    const first = stamps();
    instance.forget(v.get("Alpha/Inner/Plan.md"), [v.get("Alpha/Inner")]);
    const second = stamps();
    assert.notEqual(second.get("Alpha/Inner"), first.get("Alpha/Inner"));
    assert.notEqual(second.get("Alpha"), first.get("Alpha"));
    assert.notEqual(second.get("/"), first.get("/"));
    assert.equal(second.get("Beta"), first.get("Beta"));
    assert.equal(instance.kindMasks.has(v.get("Beta")), true, "the untouched folder keeps its cached masks");
    instance.forget(v.get("Alpha"), []);
    const third = stamps();
    assert.notEqual(third.get("Alpha/Inner"), second.get("Alpha/Inner"), "a forgotten folder forgets the listings of its subtree");
    assert.equal(third.get("Beta"), second.get("Beta"));
    instance.invalidate();
    const fourth = stamps();
    for (const [path, stamp] of fourth) assert.notEqual(stamp, third.get(path), `${path} lists again after a full invalidation`);
  });

  it("forgetMany marks every folder above every changed item, and stops at a folder that this batch already marked", () => {
    const { Classifier } = loadClassifier();
    const paths = [];
    for (let branch = 0; branch < 4; branch++) for (let leaf = 0; leaf < 50; leaf++) paths.push(`Top/B${branch}/Deep/N${leaf}.md`);
    const v = vault(["Other/", "Other/Keep.md", ...paths]);
    const instance = classifier(Classifier);
    classifyAll(instance, v);
    const other = instance.listingStamp(v.get("Other"));
    let parentReads = 0;
    for (const folder of v.all().filter(item => item instanceof TFolder)) {
      const parent = folder.parent;
      Object.defineProperty(folder, "parent", { configurable: true, get: () => { parentReads++; return parent; } });
    }
    const changed = paths.map(path => v.get(path));
    instance.forgetMany(changed);
    for (const folder of ["Top", "Top/B0", "Top/B3/Deep"]) {
      assert.equal(instance.kindMasks.has(v.get(folder)), false, folder);
    }
    assert.equal(instance.listingStamp(v.get("Other")), other);
    assert.equal(instance.sectionOf(v.get("Top/B2/Deep/N7.md")), "human");
    assert.ok(parentReads <= 4 * 3, `${parentReads} folder parent reads for ${changed.length} changed items in 4 branches`);
  });
});
