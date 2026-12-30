import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { boardModule } from "../../../src/contracts/board.ts";
import { copyLinkMenu, detailModule, items, type ItemCode, type Seen, type Step } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { createProject, projectModule } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTask, taskItem, taskModule, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import type { Key, Module, Orbit } from "../../../src/kernel/index.ts";
import { Rows } from "../../../src/modules/board/view/rows.ts";
import { moveTargets } from "../../../src/modules/board/view/move-menu.ts";
import type { Row } from "../../../src/modules/board/view/board.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { Desk, type Shown } from "../../../src/modules/detail/desk.ts";
import { Page, shownOf } from "../../../src/modules/detail/page.ts";
import { takenByNew } from "../../../src/modules/detail/rules.ts";
import type { Screen } from "../../../src/modules/detail/screen.ts";
import { BlankView, PageView } from "../../../src/modules/detail/view.ts";
import { privateWords } from "../../../src/shared/private.ts";
import { Life } from "../../../src/ui/life.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { boardOn } from "../board/stand.ts";
import { Device as Member } from "./fixture.ts";

const mods: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
];

function walkTree(node: unknown, visit: (node: { readonly type?: unknown; readonly key?: unknown; readonly props?: Record<string, unknown> }) => void, seen = new WeakSet<object>()): void {
  if (!node || typeof node !== "object") return;
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) { for (const child of node) walkTree(child, visit, seen); return; }
  const element = node as { readonly type?: unknown; readonly key?: unknown; readonly props?: Record<string, unknown> };
  visit(element);
  if (element.props) {
    if ("children" in element.props) walkTree(element.props["children"], visit, seen);
    if ("places" in element.props) {
      const slots = element.props["places"];
      if (slots && typeof slots === "object") for (const val of Object.values(slots as Record<string, unknown>)) walkTree(val, visit, seen);
    }
    if ("properties" in element.props && Array.isArray(element.props["properties"])) {
      for (const prop of element.props["properties"] as readonly { readonly draw?: unknown; readonly sign?: unknown }[]) {
        walkTree(prop.draw, visit, seen);
        walkTree(prop.sign, visit, seen);
      }
    }
  }
}

async function begin(Kind: typeof Alone, person = "ada") {
  const world = new World(53);
  const device = new Kind(world, mods, person, { privacy: { tell() {} } });
  const orbit: Orbit = await device.open(), end = new AbortController();
  for (const name of ["project", "task", "detail", "board"]) await world.finish(orbit.part(name).start());
  let code!: ItemCode;
  orbit.me.items(items, all => { code = all.find(one => one.id === "task.item")!.code!; });
  await world.run();
  const stay = orbit.stay(orbit.me, end.signal);
  const shown: Shown[] = [];
  const desk = new Desk({
    stay,
    during: signal => orbit.stay(orbit.me, AbortSignal.any([end.signal, signal])),
    pressed: () => orbit.press(),
    tell() {},
    report(error) { throw error; },
    say() {},
    wait: (ms, run) => world.later(ms, run),
    random: () => String(world.below(1e9)),
  }, { leaves: async () => true, show: what => { shown.push(what); }, close: () => { void desk.closed(desk.top!); }, back: () => { void desk.closed(desk.top!); } });
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks as [TaskKey, ...TaskKey[]];
  const open = async (item: Key) => { await world.finish(desk.open({ item })); await world.run(); return desk.top as Page; };
  const openNew = async (known?: Record<string, unknown>) => { await world.finish(desk.openNew(createTask.id, (known ?? {}) as never)); await world.run(); return desk.top as Blank; };
  const screen = { desk, places: () => [], ui: { here: { host: null }, lines: (at: string) => at === "item" ? [{ id: copyLinkMenu.id, label: ["复制链接", "Copy link"], icon: "link", onPress: () => {} }] : [] }, say: (words: readonly string[]) => words[1] } as unknown as Screen;
  const pageView = (page: Page) => new PageView(screen, page, new Life({ report: (error: unknown) => { throw error; } } as never));
  const blankView = (blank: Blank) => new BlankView(screen, blank, new Life({ report: (error: unknown) => { throw error; } } as never));
  return { world, device, orbit, me: orbit.me, stay, desk, code, make, open, openNew, pageView, blankView, close: async () => { await world.run(); end.abort(); await device.close(); } };
}

test("team Blank exposes Only for me with first-use Obsidian Sync notice, parent lock, toggle-off stripping, and stays hidden in solo", { tags: ["task.create", "detail.new"] }, async t => {
  ok(takenByNew(taskItem, "team").has("private"));
  strictEqual(takenByNew(taskItem, "solo").has("private"), false);

  const solo = await begin(Alone);
  t.after(() => solo.close());
  const soloBlank = await solo.openNew();
  let soloHasPrivateSwitch = false;
  walkTree(solo.blankView(soloBlank).body(), el => { if (el.key === "private") soloHasPrivateSwitch = true; });
  strictEqual(soloHasPrivateSwitch, false, "solo new-task dialog shows no private toggle");

  const team = await begin(Member);
  t.after(() => team.close());
  strictEqual(team.code.hasPrivate!(team.stay), false);
  const firstBlank = await team.openNew();
  let firstSwitch: Record<string, unknown> | undefined;
  walkTree(team.blankView(firstBlank).body(), el => { if (el.key === "private") firstSwitch = el.props; });
  ok(firstSwitch, "team new-task dialog renders Only for me switch");
  deepStrictEqual(firstSwitch!["label"], [privateWords.onlyForMe.zh, privateWords.onlyForMe.en]);
  strictEqual(firstSwitch!["note"], undefined, "the first-use notice is absent until the private switch is on");

  ok(firstBlank.change("title", "First personal task"));
  ok(firstBlank.change("private", true));
  const firstNotice = () => {
    let note: unknown;
    walkTree(team.blankView(firstBlank).body(), el => { if (el.key === "private") note = el.props?.["note"]; });
    return note;
  };
  ok(firstBlank.change("private", false));
  strictEqual(firstNotice(), undefined);
  ok(firstBlank.change("private", true));
  deepStrictEqual(firstNotice(), [privateWords.firstNote.zh, privateWords.firstNote.en]);
  const firstKey = (await team.world.finish(firstBlank.create("click"))) as TaskKey;
  ok(firstKey && team.me.get(tasks, firstKey)?.$.private === true);
  strictEqual(team.code.hasPrivate!(team.stay), true);

  const secondBlank = await team.openNew();
  ok(secondBlank.change("private", true));
  let secondSwitch: Record<string, unknown> | undefined;
  walkTree(team.blankView(secondBlank).body(), el => { if (el.key === "private") secondSwitch = el.props; });
  ok(secondSwitch && !secondSwitch["note"], "first-use Sync note hides after the first private task exists");

  const [sharedTask] = await team.make({ title: "Shared work" });
  const [otherPriv] = await team.make({ title: "Other private", private: true });
  const childBlank = await team.openNew({ parent: firstKey });
  strictEqual(childBlank.privateLocked, true);
  strictEqual(childBlank.change("private", false), false, "cannot toggle private off under a private parent");
  let lockedSwitch: Record<string, unknown> | undefined;
  walkTree(team.blankView(childBlank).body(), el => { if (el.key === "private") lockedSwitch = el.props; });
  deepStrictEqual(lockedSwitch?.["locked"], [privateWords.parentLocked.zh, privateWords.parentLocked.en]);
  const lockedPrereqChoices = team.code.choices("prerequisites", null, team.stay, childBlank.values.peek());
  ok(lockedPrereqChoices.some(one => (one.value as Seen).key === otherPriv), "new subtask under private parent sees private prerequisites");
  ok(childBlank.change("title", "Locked child"));
  const childKey = (await team.world.finish(childBlank.create("click"))) as TaskKey;
  strictEqual(team.me.get(tasks, childKey)?.$.private, true);

  const toggleBlank = await team.openNew();
  ok(toggleBlank.change("private", true));
  ok(toggleBlank.change("prerequisites", { add: [otherPriv, sharedTask] }));
  ok(toggleBlank.change("related", { add: [otherPriv, sharedTask] }));
  ok(toggleBlank.change("private", false));
  deepStrictEqual(toggleBlank.values.peek()["prerequisites"], [sharedTask]);
  deepStrictEqual(toggleBlank.values.peek()["related"], [sharedTask]);
  await team.world.finish(toggleBlank.leave());
});

test("detail Page shows lock badge, offers standalone private copy without modifying shared source, filters pickers by scope, and keeps cascade steps same-scope", { tags: ["task.create", "detail.item"] }, async t => {
  const team = await begin(Member);
  t.after(() => team.close());
  const { out: { project: sharedProject } } = await team.world.finish(team.me.call(createProject, { name: "Atlas" }));
  const [sharedParent] = await team.make({ title: "Shared parent", project: sharedProject });
  const [sharedPrereq] = await team.make({ title: "Shared prereq" });
  const [sharedTarget] = await team.make({
    title: "Shared spec",
    description: "Review every paragraph",
    project: sharedProject,
    parent: sharedParent,
    priority: "high",
    due: "2027-01-15",
    tags: ["docs"],
    prerequisites: [sharedPrereq],
    assignees: [{ to: "person", person: "ada" }],
  });
  const [privTask] = await team.make({ title: "Private note task", private: true });
  const [privUnderShared] = await team.make({ title: "Private subtask of shared parent", parent: sharedParent, private: true });

  const sharedPage = await team.open(sharedTarget);
  const sharedShown = shownOf(sharedPage.now.peek())!;
  strictEqual(sharedShown.private, undefined);
  ok(sharedShown.privateCopy, "team shared task offers private copy");
  const sharedBefore = team.me.get(tasks, sharedTarget)!;
  const factsFold = team.pageView(sharedPage).folds().find(f => f.id === "facts")!;
  let hasCopyAction = false;
  walkTree(factsFold.draw(), el => { if (el.key === "private-copy") hasCopyAction = true; });
  strictEqual(hasCopyAction, true);

  const copiedKey = (await team.world.finish(sharedPage.copyPrivate("click"))) as TaskKey;
  ok(copiedKey && copiedKey !== sharedTarget);
  const copiedRow = team.me.get(tasks, copiedKey)!;
  strictEqual(copiedRow.$.private, true);
  strictEqual(copiedRow.title, "Shared spec");
  strictEqual(copiedRow.priority, "high");
  strictEqual(copiedRow.due, "2027-01-15");
  strictEqual(copiedRow.project, sharedProject);
  deepStrictEqual(copiedRow.tags, ["docs"]);
  strictEqual(copiedRow.parent, null);
  strictEqual(copiedRow.home, null);
  deepStrictEqual(copiedRow.prerequisites, []);
  deepStrictEqual(copiedRow.related, []);
  deepStrictEqual(copiedRow.files, []);
  deepStrictEqual(copiedRow.assignees, []);
  strictEqual((await team.world.finish(team.orbit.store.archive.text(tasks, copiedKey, "description"))).text, "Review every paragraph");
  strictEqual(team.me.get(tasks, sharedTarget)!.$.revision, sharedBefore.$.revision, "shared source is untouched by private copy");

  const privPage = await team.open(privTask);
  const privShown = shownOf(privPage.now.peek())!;
  strictEqual(privShown.private, true);
  strictEqual(privShown.privateCopy, undefined);
  const privView = team.pageView(privPage);
  let privHasLockChip = false;
  walkTree(privView.body(), el => { if (el.key === "private") privHasLockChip = true; });
  strictEqual(privHasLockChip, true);
  strictEqual(privView.rare().some(l => l.id === copyLinkMenu.id), false, "private task menu hides Copy link");
  strictEqual(team.pageView(sharedPage).rare().some(l => l.id === copyLinkMenu.id), true, "shared task menu keeps Copy link");

  const sharedParentChoices = team.code.choices("parent", sharedTarget, team.stay).map(c => c.value);
  ok(!sharedParentChoices.includes(privTask), "shared task parent picker omits private tasks");
  const sharedPrereqChoices = team.code.choices("prerequisites", sharedTarget, team.stay).map(c => (c.value as Seen).key);
  ok(!sharedPrereqChoices.includes(privTask), "shared task prerequisite picker omits private tasks");
  const sharedRelatedChoices = team.code.choices("related", sharedTarget, team.stay).map(c => (c.value as Seen).key);
  ok(!sharedRelatedChoices.includes(privTask), "shared task related picker omits private tasks");

  const privSubtaskChoices = team.code.choices("subtasks", privTask, team.stay).map(c => (c.value as Seen).key);
  ok(!privSubtaskChoices.includes(sharedTarget), "private task subtasks picker omits shared tasks");
  ok(privSubtaskChoices.includes(copiedKey), "private task subtasks picker keeps private tasks");
  const privParentChoices = team.code.choices("parent", privTask, team.stay).map(c => c.value);
  ok(privParentChoices.includes(sharedParent), "private task parent picker allows shared parents");

  const parentPage = await team.open(sharedParent);
  const parentNow = parentPage.now.peek();
  if (!parentNow || parentNow.fate !== "here") throw new Error("expected live parent page");
  for (const id of ["finish", "delete", "archive"]) {
    const found: Step | undefined = parentNow.steps.find(s => s.id === id);
    if (!found) throw new Error("shared parent missing step " + id);
    ok(!(found.along?.items ?? []).some(one => one.key === privUnderShared), id + " along excludes private subtask of shared parent");
  }

  const solo = await begin(Alone);
  t.after(() => solo.close());
  const [soloTask] = await solo.make({ title: "Solo work" });
  const soloPage = await solo.open(soloTask);
  const soloShown = shownOf(soloPage.now.peek())!;
  strictEqual(soloShown.private, undefined);
  strictEqual(soloShown.privateCopy, undefined);
});

test("board Rows shows quiet lock badge only in team, move-menu hides private parents for shared tasks, and drag refuses shared onto private parent", { tags: ["board.layout-list", "board.drag-groups"] }, async t => {
  const team = await begin(Member);
  t.after(() => team.close());
  const [sharedTask] = await team.make({ title: "Shared row" });
  const [privTask] = await team.make({ title: "Private row", private: true });
  const [privChild] = await team.make({ title: "Private child of shared", parent: sharedTask, private: true });

  const ctrl = new AbortController(), stops: (() => void)[] = [];
  const board = boardOn(team.orbit, team.me, ctrl.signal, stops, { start: "all" });
  t.after(() => { ctrl.abort(); for (const stop of stops) stop(); });
  await team.world.run();

  const rowsModel = new Rows(board);
  const itemRows = board.shown.value!.rows.filter((r): r is Row => r.kind === "item");
  const sharedRow = itemRows.find(r => r.key === sharedTask)!;
  const privRow = itemRows.find(r => r.key === privTask)!;
  const hasLock = (drawn: unknown) => {
    let found = false;
    walkTree(drawn, el => { if (el.props?.["icon"] === "lock" && el.props?.["words"] === "hidden") found = true; });
    return found;
  };
  strictEqual(hasLock(rowsModel.after(privRow)), true, "team private row shows quiet lock badge");
  strictEqual(hasLock(rowsModel.after(sharedRow)), false, "team shared row has no lock badge");

  const dragToPriv = rowsModel.moves.means(sharedRow, { at: "onto", id: privTask });
  ok(dragToPriv && typeof dragToPriv === "object" && "refused" in dragToPriv);
  deepStrictEqual(dragToPriv.refused, [createTask.refuses!.hidden!.zh, createTask.refuses!.hidden!.en]);
  const dragPrivToShared = rowsModel.moves.means(privRow, { at: "onto", id: sharedTask });
  ok(Array.isArray(dragPrivToShared), "private task may drop onto shared parent");
  strictEqual(board.tasks.peek()!.openBelow(sharedTask).some(one => one.key === privChild), false, "shared openBelow omits private subtasks");

  const sharedParentIds = moveTargets(board, sharedRow, true).map(r => r.key);
  ok(!sharedParentIds.includes(privTask), "move-menu omits private parent for shared task");
  const privParentIds = moveTargets(board, privRow, true).map(r => r.key);
  ok(privParentIds.includes(sharedTask), "move-menu allows shared parent for private task");

  const solo = await begin(Alone);
  t.after(() => solo.close());
  const [soloKey] = await solo.make({ title: "Solo row" });
  const soloCtrl = new AbortController(), soloStops: (() => void)[] = [];
  const soloBoard = boardOn(solo.orbit, solo.me, soloCtrl.signal, soloStops, { start: "all" });
  t.after(() => { soloCtrl.abort(); for (const stop of soloStops) stop(); });
  await solo.world.run();
  const soloRows = new Rows(soloBoard);
  const soloItem = soloBoard.shown.value!.rows.find((r): r is Row => r.kind === "item" && r.key === soloKey)!;
  strictEqual(hasLock(soloRows.after(soloItem)), false, "solo shows no lock badge");
});
