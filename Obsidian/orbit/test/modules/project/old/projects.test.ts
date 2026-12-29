import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { projects as collection } from "../../../../src/contracts/project.ts";
import { inTurns } from "../../../../src/shared/old.ts";
import { pathKey, projectSteps, readPersonalProjects, readTeamProjects, settleProjects } from "../../../../src/modules/project/old/index.ts";
import { oldBindings, uuid } from "../../task/old/old-build.ts";
import { seeded } from "../../../kit/world/world.ts";

const team = (projects: Record<string, unknown>) => readTeamProjects(JSON.stringify({ schema: 1, projects }));
const personal = (projects: readonly unknown[]) => readPersonalProjects(JSON.stringify({ schema: 1, projects }));
const home = (all: readonly { readonly key: string; readonly later: { readonly folders: readonly string[] } }[], path: string) => {
  const at = pathKey(path), found = all.flatMap(one => one.later.folders.map(pathKey).filter(folder => folder === "" || at === folder || at.startsWith(folder + "/")).map(folder => ({ key: one.key, depth: folder.length })));
  return found.sort((a, b) => b.depth - a.depth)[0]?.key ?? null;
};
const folders = ["Docs", "Docs/Maps", "docs/maps/A", "Café", "Notes", "Docs/Maps/B"], paths = ["Docs/a.md", "docs/MAPS/a.md", "Docs/Maps/A/x.md", "Cafe\u0301/x.md", "Else/x.md", "Docs\\Maps\\a.md", "/Notes/x.md", "Docs/Mapsother/x.md"];

test("a note belongs to the project that the reader of dev.23 names", () => {
  const { parse, projectOf } = oldBindings();
  for (let seed = 1; seed <= 200; seed++) {
    const random = seeded(seed), rows = Object.fromEntries(folders.filter(() => random() < 0.5).map((folder, i) => [`p${i}`, { name: "P" + i, folder, repo: "acme/p" + i, ...(random() < 0.5 && { docs: "docs" }) }]));
    const { projects: theirs, error } = parse(JSON.stringify({ schema: 1, projects: rows }));
    assert.equal(error, null);
    const mine = settleProjects([team(rows)], []);
    assert.deepEqual(paths.map(path => home(mine.projects, path)), paths.map(path => { const one = projectOf(theirs, path); return one && `project:${one.id}`; }));
  }
});

test("a note belongs to the project that Personal 0.0.12 chose, also where two claim it", () => {
  const { bindings }: { readonly bindings: readonly { readonly rows: readonly unknown[]; readonly homes: readonly (string | null)[] }[] } = JSON.parse(readFileSync(new URL("../../task/old/personal-0.0.12.json", import.meta.url), "utf8"));
  assert.ok(bindings.length > 20);
  for (const { rows, homes } of bindings) assert.deepEqual(paths.map(path => home(settleProjects([personal(rows)], []).projects, path)), homes.map(one => one && `project:${one}`), JSON.stringify(rows));
});

test("folder, repository, branch and target are kept beside the project until it has a place for them", () => {
  const [one] = settleProjects([personal([{ id: "acme/app", name: "App", repo: "https://github.com/acme/app.git", folder: "Docs", branch: "main", host: "git.example.org", isDefault: true }])], []).projects, [two] = settleProjects([team({ guide: { name: "Guide", folder: "Guide", repo: "acme/guide", docs: "docs" } })], []).projects;
  assert.deepEqual([one!.key, one!.record.values.name, one!.later], ["project:acme/app", "App", { folders: ["Docs", ""], repositories: ["git.example.org/acme/app"], branches: { "git.example.org/acme/app": "main" }, targets: {} }]);
  assert.deepEqual([two!.key, two!.later], ["project:guide", { folders: ["Guide"], repositories: ["github.com/acme/guide"], branches: {}, targets: { "github.com/acme/guide": "docs" } }]);
});

test("one bad row never costs the others, and stands there word for word", () => {
  const rows = { good: { name: "Good", folder: "Docs", repo: "acme/good" }, bad: 7, long: { name: "L".repeat(120), folder: "Archive/x", repo: "acme/long", docs: "" }, lost: { folder: "X" } };
  assert.ok(oldBindings().parse(JSON.stringify({ schema: 1, projects: rows })).error);
  const { projects, remarks } = settleProjects([team(rows)], []);
  assert.deepEqual(projects.map(one => [one.key, one.record.values.name.length, one.later.folders, one.later.targets]), [["project:good", 4, ["Docs"], {}], ["project:long", 100, [], { "github.com/acme/long": "" }]]);
  assert.deepEqual(remarks.filter(one => one.is !== "later").map(one => [one.is, one.field, one.words]), [["damaged", undefined, '{"bad":7}'], ["value", "folder", "Archive/x"], ["damaged", undefined, '{"lost":{"folder":"X"}}'], ["value", "name", "L".repeat(120)]].sort((a, b) => Number(a[1] === "name") - Number(b[1] === "name")));
  for (const { record } of projects) for (const [field, type] of Object.entries(collection.fields)) { const value = (record.values as Record<string, unknown>)[field]; if (value !== null) type.check(value, field); }
});

test("a file that is no list at all is given back whole", () => {
  for (const text of ['{"schema":1,"projects":{', '{"schema":1}', "\0\0", '{"schema":2,"projects":{}}']) for (const read of [readTeamProjects, readPersonalProjects]) assert.deepEqual([read(text).projects, read(text).remarks.map(one => [one.is, one.words])], [[], [["damaged", text]]]);
});

test("texts that differ in case, width or spaces are one project; others are asked about and stay apart", () => {
  const texts = ["Guide", " guide ", "Ｇｕｉｄｅ", "Spring Guide", "spring-guide", "app"], first = settleProjects([team({ app: { name: "Orbit app", folder: "App", repo: "acme/app" } })], texts);
  assert.equal(new Set(texts.slice(0, 3).map(first.keyOf)).size, 1);
  assert.equal(first.keyOf("app"), "project:app");
  assert.notEqual(first.keyOf("Spring Guide"), first.keyOf("spring-guide"));
  assert.deepEqual(first.questions.map(one => [one.is, one.keys]), [["same", [first.keyOf("Spring Guide"), first.keyOf("spring-guide")].sort()]]);
  assert.match(first.keyOf("Guide")!, /^project:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  const again = settleProjects([team({ app: { name: "Orbit app", folder: "App", repo: "acme/app" } })], [...texts].reverse());
  assert.deepEqual([again.projects, again.questions], [first.projects, first.questions]);
});

test("a later reader can use a known ID or spelling without inventing another project, even after 10,000 names", { tags: ["project.legacy-records"] }, async () => {
  let pauses = 0;
  const names = Array.from({ length: 10_000 }, (_, n) => "Name " + n);
  const result = await inTurns(projectSteps([team({ guide: { name: "Manual" } })], names), async () => { pauses++; });
  assert.equal(result.projects.length, names.length + 1);
  assert.equal(result.keyOf("guide"), "project:guide");
  assert.equal(result.keyOf(" ＭＡＮＵＡＬ "), "project:guide");
  assert.equal(result.keyOf("NAME   9999"), result.keyOf("Name 9999"));
  assert.equal(result.keyOf("unknown"), null);
  assert.ok(pauses >= names.length / 128);
});

test("old IDs are never given to another project, and a name that fits two is asked about", () => {
  const plain = settleProjects([], ["Alpha"]).keyOf("Alpha")!.slice(8), taken = settleProjects([team({ [plain]: { name: "Books", folder: "Books", repo: "acme/books" } })], ["Alpha"]);
  assert.notEqual(taken.keyOf("Alpha"), `project:${plain}`);
  assert.equal(new Set(taken.projects.map(one => one.key)).size, 2);
  const two = settleProjects([personal([{ id: "z", name: "Guide", repo: "acme/z", folder: "Docs" }, { id: "a", name: "Guide", repo: "acme/a", folder: "Docs" }, { id: "a", name: "Third", repo: "acme/c", folder: "C" }])], ["guide", uuid(1)]);
  assert.deepEqual([two.keyOf("guide"), two.questions.map(one => one.is), two.projects[0]!.later.folders, two.projects[1]!.later.folders], [null, ["folder", "which", "same"], ["Docs"], []]);
  assert.equal(new Set(two.projects.map(one => one.key)).size, 4);
});

test("a shared ID is never guessed and the same projects get the same keys in either order", () => {
  const rows = [{ id: "duplicate", name: "B", folder: "Blue" }, { id: "duplicate", name: "A", folder: "Amber" }];
  const result = (input: typeof rows) => settleProjects([personal(input)], ["duplicate", "A", "B"]);
  const a = result(rows), b = result(rows.toReversed());
  assert.equal(a.keyOf("duplicate"), null);
  assert.equal(a.keyOf("not listed"), null);
  assert.notEqual(a.keyOf("A"), a.keyOf("B"));
  assert.deepEqual(["A", "B"].map(a.keyOf), ["A", "B"].map(b.keyOf));
});

test("each edition keeps the folders that its own build refused, and no others", () => {
  const folders = ["Archive", "Collaboration", "私有", "Docs"];
  assert.deepEqual(personal(folders.map((folder, n) => ({ id: "p" + n, name: folder, repo: "me/p" + n, folder }))).projects.flatMap(one => one.connection.folders), folders);
  for (const folder of [...folders, "Orbit", "", "/"]) {
    const { projects, remarks } = team({ p: { name: "P", folder, repo: "me/p" } }), isRefused = Boolean(oldBindings().parse(JSON.stringify({ schema: 1, projects: { p: { name: "P", folder, repo: "me/p" } } })).error);
    assert.deepEqual([projects[0]!.connection.folders, remarks.map(one => one.field)], isRefused ? [[], ["folder"]] : [[folder], []], folder);
  }
});

test("a host or repository that can't be read never becomes one on GitHub, and what hung on it is named", () => {
  const { projects, remarks } = personal([{ id: "a", name: "A", repo: "team/app", host: "https://git.corp.internal", branch: "main" }, { id: "b", name: "B", repo: "https://gitlab.example.com/x/y/z", branch: "develop" }]);
  assert.deepEqual(projects.map(one => [one.connection.repositories, one.connection.branches]), [[[], {}], [[], {}]]);
  assert.deepEqual(remarks.map(one => [one.id, one.field, one.words]), [["a", "host", "https://git.corp.internal"], ["a", "repo", "team/app"], ["a", "branch", "main"], ["b", "repo", "https://gitlab.example.com/x/y/z"], ["b", "branch", "develop"]]);
});

test("an ID too long to be kept still leads to its project, and the exact name goes before a similar one", () => {
  const long = "p".repeat(195), one = settleProjects([personal([{ id: long, name: "Long", repo: "me/long" }])], [long]), two = settleProjects([personal([{ id: "z", name: "Guide", repo: "me/z" }, { id: "a", name: "guide", repo: "me/a" }])], ["Guide"]);
  assert.deepEqual([one.projects.length, one.keyOf(long), one.remarks.filter(({ is }) => is === "decided").map(({ words }) => words)], [1, one.projects[0]!.key, [long]]);
  assert.equal(two.keyOf("Guide"), "project:z");
});

test("names that become equal when they are shortened are kept once, and an empty file says nothing", () => {
  const { projects, remarks } = settleProjects([], ["A".repeat(120) + "x", "a".repeat(120) + "X", "Ａ".repeat(120) + "x"]);
  for (const { record } of projects) for (const [field, type] of Object.entries(collection.fields)) { const value = (record.values as Record<string, unknown>)[field]; if (value !== null) type.check(value, field); }
  assert.equal(remarks.filter(one => one.is === "value").length, 2);
  for (const text of ["", "  \n", "\ufeff"]) assert.deepEqual(readPersonalProjects(text), { projects: [], remarks: [] });
});
