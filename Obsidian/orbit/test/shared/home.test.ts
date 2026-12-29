import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProjectKey } from "../../src/contracts/project.ts";
import { folderKey, Homes, movedFolder, whyNoProject } from "../../src/shared/home.ts";

const project = (key: string, folders: readonly string[] = [], more: { files?: readonly `file:${string}`[]; archived?: boolean } = {}) =>
  ({ key: `project:${key}` as ProjectKey, folders: Object.fromEntries(folders.map((path, at) => [String(at), path])), files: more.files ?? [], archived: more.archived ?? false });

test("the deepest folder around a note decides, whatever its capitals and accents, and archived projects claim nothing", { tags: ["project.of-file"] }, () => {
  const homes = new Homes([project("guide", ["Guides/Harbour"]), project("maps", ["Guides/Harbour/Maps"]), project("old", ["Guides/Harbour/Maps/2019"], { archived: true }), project("cafe", ["Caf\u00e9"])]);
  assert.deepEqual(["guides/HARBOUR/Tides.md", "Guides/Harbour/Maps/2019/North.md", "Guides/Harbour", "Guides/Harbours.md", "Cafe\u0301/Menu.md"].map(path => homes.of(path).home),
    ["project:guide", "project:maps", "project:guide", null, "project:cafe"]);
  assert.equal(homes.of("Guides/Harbour/Maps/2019/North.md").folder, "Guides/Harbour/Maps");
});

test("the same folder in two projects stays with one on every device and names the other; a file that is named elsewhere says so", { tags: ["project.of-file", "project.fresh-table"] }, () => {
  const rows = [project("b", ["Rings"]), project("a", ["rings"]), project("c", [], { files: ["file:one"] }), project("d", [], { files: ["file:one", "file:two"] })];
  for (const all of [rows, rows.toReversed()]) {
    const homes = new Homes(all), { home, rivals, also } = homes.of("Rings/One.md", ["file:one"]);
    assert.deepEqual([home, rivals, also], ["project:a", ["project:b"], ["project:c", "project:d"]]);
    assert.deepEqual([homes.of("Two.md", ["file:two"]).home, homes.of("One.md", ["file:one"]).home], ["project:d", null]);
  }
  assert.equal(new Homes([project("all", [""]), project("in", ["Rings"])]).of("Loose.md").home, "project:all");
});

test("a folder goes along when it or one above it is renamed or moved", { tags: ["project.follow-folder"] }, () => {
  assert.deepEqual([["Guides/Harbour", "Guides", "Books"], ["Guides/Harbour", "guides/harbour", "Guides/Port"], ["Guides", "Guides/Harbour", "Port"], ["Guidesbook", "Guides", "Books"], ["Guides/Harbour", "Guides", ""]].map(([own, from, to]) => movedFolder(own!, from!, to!)),
    ["Books/Harbour", "Guides/Port", null, null, "Harbour"]);
});

test("private, hidden and kept folders can't be a project's; alone only those of Orbit and hidden ones", { tags: ["project.safe-folders"] }, () => {
  const paths = ["", "Archive/Old", "Orbit", ".obsidian/x", "Team/私有/Plans", "Guides"];
  assert.deepEqual(paths.map(path => whyNoProject(path, "team")), ["all", "kept", "kept", "hidden", "private", null]);
  assert.deepEqual(paths.map(path => whyNoProject(path, "solo")), [null, null, "kept", "hidden", null, null]);
});

test("ten thousand notes find their project among fifty in time", { tags: ["project.of-file"] }, () => {
  const homes = new Homes(Array.from({ length: 50 }, (_, at) => project(String(at), [`Area ${at % 7}/Project ${at}`]))), paths = Array.from({ length: 10_000 }, (_, at) => `Area ${at % 7}/Project ${at % 60}/Part ${at % 11}/Note ${at}.md`);
  let looks = 0;
  const get = Map.prototype.get;
  Map.prototype.get = function (key) { looks++; return get.call(this, key); };
  try { for (const path of paths) homes.of(path); } finally { Map.prototype.get = get; }
  assert.ok(looks <= paths.length * 5, `${looks} lookups`);
  assert.equal(folderKey("/A//B/"), "a/b");
});
