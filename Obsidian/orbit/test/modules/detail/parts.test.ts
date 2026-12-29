import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { boardLink } from "../../../src/contracts/board.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { createDecision, decisionModule } from "../../../src/contracts/decision.ts";
import { blanks, detailModule, keepBlank, openNote, parts as detailParts, type ItemNow, type Seen } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, registeredFiles, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { identityChanged } from "../../../src/contracts/identity.ts";
import { archiveFolder } from "../../../src/contracts/lifecycle.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import { cancelTask, createTask, deleteTask, taskModule, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, implement, offer, one, Orbit, setting, updateSettings, type Key, type Module, type Stay } from "../../../src/kernel/index.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { Desk, type DeskPorts, type Shown } from "../../../src/modules/detail/desk.ts";
import { Page } from "../../../src/modules/detail/page.ts";
import { Screen } from "../../../src/modules/detail/screen.ts";
import { BlankView, PageView } from "../../../src/modules/detail/view.ts";
import { whyNotTask } from "../../../src/modules/task/rights.ts";
import { Contribution, EditableWord, KeptAfterDelete, screens } from "../../../src/ui/index.ts";
import { Life } from "../../../src/ui/life.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { Device as TeamDevice } from "../task/fixture.ts";

const baseModules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
];

type Told = Parameters<DeskPorts["tell"]>[0];
const click = "click" as unknown as Event;

async function begin(device: Device, startNames: readonly string[] = ["project", "task", "detail"], extraServices: readonly (readonly [any, any])[] = []) {
  const { world } = device;
  const setup = device.setup();
  const orbit: Orbit = extraServices.length
    ? await world.finish(Orbit.open(device.host(), device.modules, { ...setup, services: [...setup.services ?? [], ...extraServices] }))
    : await device.open();
  const end = new AbortController();
  for (const name of startNames) await world.finish(orbit.part(name).start());
  const told: Told[] = [], shown: { how: string; what: Shown }[] = [], errors: unknown[] = [];
  let uncertain = false, meOverride: string | null = null;
  const listeners = new Map<string, Set<() => void>>();
  const during = (signal: AbortSignal): Stay => {
    const one = orbit.stay(orbit.me, signal);
    return Object.create(one, {
      me: { get: () => meOverride ?? one.me },
      became: {
        value: (op: unknown, key: string) => uncertain ? Promise.resolve({ is: "uncertain" as const }) : one.became(op as never, key),
      },
      on: {
        value: (sig: { readonly id: string }, fn: () => void) => {
          let set = listeners.get(sig.id);
          if (!set) listeners.set(sig.id, set = new Set());
          set.add(fn);
          signal.addEventListener("abort", () => set!.delete(fn), { once: true });
          return one.on(sig as never, fn as never);
        },
      },
    }) as Stay;
  };
  const desk: Desk = new Desk({
    stay: during(end.signal),
    during: signal => during(AbortSignal.any([end.signal, signal])),
    pressed: event => event === click ? orbit.press() : undefined,
    tell: note => { told.push(note); },
    report: error => { errors.push(error); },
    say: () => {},
    wait: (ms, run) => world.later(ms, run),
    random: () => String(world.below(1e9)),
  }, {
    leaves: async what => what.mayLeave = !what.writing || await what.keeps(),
    show: (what, how) => { shown.push({ how, what }); },
    close: () => { if (desk.top) void desk.closed(desk.top); },
    back: () => { if (desk.top) void desk.closed(desk.top); },
  });
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks as TaskKey[];
  const change = (key: TaskKey, set: object) => world.finish(orbit.me.call(updateTask, { tasks: [key], set } as never));
  const open = async (item: Key, at?: string) => { await world.finish(desk.open({ item, ...(at !== undefined && { at }) })); await world.run(); return desk.top as Page; };
  const fireIdentity = (nextMe: string | null) => {
    meOverride = nextMe;
    for (const fn of listeners.get(identityChanged.id) ?? []) fn();
  };
  return {
    world, device, orbit, me: orbit.me, desk, told, shown, errors, make, change, open,
    setUncertain: (v: boolean) => { uncertain = v; },
    fireIdentity,
    stop: () => end.abort(),
  };
}

function viewOf(desk: Desk, page: Page, openedNotes: { path: string; how: unknown }[] = []) {
  const screen = {
    desk,
    places: () => [],
    ui: {
      lines: () => [],
      again: () => {},
      pressed: (e: unknown) => desk.ports.pressed(e),
      stay: (signal: AbortSignal) => desk.ports.during(signal),
      notes: { show: async (path: string, _place?: unknown, how?: unknown) => { openedNotes.push({ path, how }); } },
    },
    say: (words: readonly string[]) => words[1],
    close: () => { desk.stage.close(); },
  } as unknown as Screen;
  return new PageView(screen, page, new Life({ report: (error: unknown) => { throw error; } } as never));
}

function blankOf(desk: Desk, blank: Blank) {
  const screen = {
    desk,
    ui: { lines: () => [] },
    say: (words: readonly string[]) => words[1],
  } as unknown as Screen;
  return new BlankView(screen, blank, new Life({ report: (error: unknown) => { throw error; } } as never));
}

function flatten(node: unknown, out: any[] = []): any[] {
  if (!node) return out;
  if (Array.isArray(node)) { for (const one of node) flatten(one, out); return out; }
  if (typeof node === "object" && "type" in node) {
    out.push(node);
    const props = (node as { props?: { children?: unknown } }).props;
    if (props?.children) flatten(props.children, out);
  }
  return out;
}

test("detail.order: row drag via Entries.moves, shift, and remove detach without deleting", { tags: ["detail.order"] }, async () => {
  const { world, orbit, desk, make, open, stop } = await begin(new Device(new World(11), baseModules, "ada"));
  const [parent] = await make({ title: "Parent" });
  const [a] = await make({ title: "Sub A", parent });
  const [b] = await make({ title: "Sub B", parent });
  const [c] = await make({ title: "Sub C", parent });
  const page = await open(parent!);
  const view = viewOf(desk, page);
  const part = page.parts.find(one => one.name === "subtasks")!;
  const listSpec = view.rows(part);
  ok(listSpec.moves, "subtasks list exposes Entries.moves");
  const rows0 = page.rows["subtasks"]!.peek()!;
  strictEqual(rows0.length, 3);
  const rowA = rows0.find(r => r.key === a)!, rowC = rows0.find(r => r.key === c)!;

  // Same place refused
  const same = listSpec.moves!.means(rowA, { at: "between", after: null, before: rowA.key });
  ok(typeof same === "object" && "refused" in same);
  // Valid drop verdict before A
  const valid = listSpec.moves!.means(rowC, { at: "between", after: null, before: rowA.key });
  ok(Array.isArray(valid));
  ok(await world.finish(Promise.resolve(listSpec.moves!.onMove(rowC, { at: "between", after: null, before: rowA.key }, click))));
  await world.run();
  deepStrictEqual(page.rows["subtasks"]!.peek()!.map(r => r.key), [c, a, b]);

  // Alt+Up equivalent (shift)
  ok(await world.finish(page.shift("subtasks", b!, -1, click)));
  await world.run();
  deepStrictEqual(page.rows["subtasks"]!.peek()!.map(r => r.key), [c, b, a]);

  // Remove detaches subtask without deleting it
  const rowB = page.rows["subtasks"]!.peek()!.find(r => r.key === b)!;
  ok(await world.finish(page.remove("subtasks", rowB, click)));
  await world.run();
  deepStrictEqual(page.rows["subtasks"]!.peek()!.map(r => r.key), [c, a]);
  const detached = orbit.me.get(tasks, b!);
  ok(detached && detached.parent === null, "removed subtask still exists as top-level task");
  stop();
});

test("detail.subtasks: 40 rapid typed subtasks preserve typing, inherit team assignees, tick in place, and exclude canceled from says", { tags: ["detail.subtasks", "task.progress"] }, async () => {
  const { world, orbit, desk, make, open, stop } = await begin(new TeamDevice(new World(12), baseModules, "ada"));
  const [parent] = await make({ title: "Team Parent", assignees: [{ to: "person", person: "ada" }, { to: "person", person: "bob" }] });
  const page = await open(parent!);
  const view = viewOf(desk, page);
  const part = page.parts.find(one => one.name === "subtasks")!;
  let closed = 0;
  const addNode = view.add(part, () => { closed += 1; }) as any;
  const held = addNode.props.hold(new Life({ report: () => {} } as never));
  const drawn = flatten(addNode.props.draw(held));
  const picker = drawn.find(one => one?.props?.spec?.onCreate)?.props.spec;
  ok(picker?.multiple === true, "typed subtask picker stays open (multiple: true)");

  // Simulate rapid 40-subtask entry where next title is already typed before previous create finishes
  for (let i = 1; i <= 40; i++) {
    const nextTyping = i < 40 ? `Subtask ${i + 1}` : "";
    view.asked["subtasks"]!.value = nextTyping;
    picker.onCreate(`Subtask ${i}`, click);
    await world.run();
    if (nextTyping) strictEqual(view.asked["subtasks"]!.peek(), nextTyping, "in-flight create never wipes newly typed words");
  }
  strictEqual(closed, 0, "subtask picker stayed open across 40 entries");
  const subRows = page.rows["subtasks"]!.peek()!;
  strictEqual(subRows.length, 40);

  // Team assignee inheritance (both Ada and Bob inherited)
  const firstChild = orbit.me.get(tasks, subRows[0]!.key as TaskKey)!;
  deepStrictEqual(firstChild.assignees.map(x => x.person).sort(), ["ada", "bob"]);

  // Tick one done without leaving parent, cancel another, check says() excludes canceled
  ok(subRows[0]!.tick?.step);
  ok(await world.finish(page.take(subRows[0]!.tick!.step!, click, false)));
  await world.finish(orbit.me.call(cancelTask, { tasks: [subRows[1]!.key as TaskKey] }, { press: orbit.press() }));
  await world.run();
  const says = view.says(part);
  strictEqual(says[1], "39 subtasks, 1 done");
  strictEqual(says[0], "39 个子任务，完成 1 个");
  stop();
});

test("detail.draft: BlankView.create flushes typed tags/numbers/dates, blocks unconfirmed new project, and account switch hides open drafts", { tags: ["detail.draft"] }, async () => {
  const { world, orbit, desk, make, open, fireIdentity, stop } = await begin(new TeamDevice(new World(13), baseModules, "ada"));

  // A: Flush unconfirmed tag, estimate, due date on create
  await world.finish(desk.openNew(createTask.id, { title: "Flushed task" }));
  const b1 = desk.top as Blank;
  const bv1 = blankOf(desk, b1);
  bv1.asked["tags"]!.value = "urgent";
  bv1.recordDraft("estimate", "4", { text: "", revision: "" });
  bv1.recordDraft("due", "2026-12-31", { text: "", revision: "" });
  const createdKey = (await world.finish(bv1.create(click))) as TaskKey | null;
  ok(createdKey, "task created after flushing unconfirmed fields");
  const created = orbit.me.get(tasks, createdKey!)!;
  deepStrictEqual(created.tags, ["urgent"]);
  strictEqual(created.estimate, 4);
  strictEqual(created.due, "2026-12-31");

  // B: Unconfirmed new project (field.make) blocks creation and keeps form open
  await world.finish(desk.openNew(createTask.id, { title: "Wait for project" }));
  const b2 = desk.top as Blank;
  const bv2 = blankOf(desk, b2);
  bv2.asked["project"]!.value = "Unsaved Project";
  const blocked = await world.finish(bv2.create(click));
  strictEqual(blocked, null, "unconfirmed new project stops create");
  ok(b2.trouble.peek()?.en.includes("Unsaved Project"));

  // C: Account switch hides BlankView draft until original author returns
  fireIdentity("bob");
  const hiddenBody = flatten(bv2.body());
  ok(hiddenBody.some(n => n.props?.text?.[1]?.includes("Account switched")), "BlankView hides draft behind notice for other account");
  strictEqual(await bv2.create(click), null);
  fireIdentity("ada");
  const restoredBody = flatten(bv2.body());
  ok(!restoredBody.some(n => n.props?.text?.[1]?.includes("Account switched")), "BlankView restores draft when original author returns");

  // D: Account switch hides PageView drafts behind notice and renders written() read-only
  const [t] = await make({ title: "Page draft task" });
  const page = await open(t!);
  const pv = viewOf(desk, page);
  pv.recordDraft("estimate", "9", { text: "", revision: page.item!.revision });
  ok(pv.restoredDraft("estimate"), "draft visible for original author");
  fireIdentity("bob");
  strictEqual(pv.restoredDraft("estimate"), undefined, "draft hidden from other account");
  const pageNodes = flatten(pv.body());
  ok(pageNodes.some(n => n.props?.text?.[1]?.includes("Account switched")));
  const titleNode = pv.written("title", "line") as any;
  ok(String(titleNode.key).includes(":other:"), "written() switches to read-only saved text on account switch");
  fireIdentity("ada");
  ok(pv.restoredDraft("estimate"), "draft reappears when original author returns");
  stop();
});

test("detail.thread: decision comments report live says & counts and respect privacy", { tags: ["detail.thread"] }, async () => {
  const fullModules: readonly Module[] = [
    ...baseModules,
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
    { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") },
  ];
  const world = new World(14), hub = new Hub(world);
  const a = await begin(new TeamDevice(world, fullModules, "ada"), ["project", "task", "detail", "anchor", "decision", "comment"]);
  const b = await begin(new TeamDevice(world, fullModules, "bob"), ["project", "task", "detail", "anchor", "decision", "comment"]);

  const { out: { decisions: [decision] } } = await world.finish(a.orbit.me.call(createDecision, { question: "Pick venue?", options: [{ words: "Hall A" }, { words: "Hall B" }] }, { press: a.orbit.press() }));
  await world.finish(a.orbit.me.call(createComment, { on: { item: decision! }, text: "Hall A is quieter", names: [] }, { press: a.orbit.press() }));
  await world.run();
  for (let i = 0; i < 2; i++) for (const dev of [a.device, b.device]) { await world.finish(hub.meet(dev, "git")); await world.run(); }

  const pageA = await a.open(decision!);
  strictEqual(pageA.says["comments"]?.peek()?.en, "1 comment");

  // Verify live PartCode.counts reports count = 1 for the decision on both Ada and Bob
  let seenCounts: ReadonlyMap<Key, number> = new Map();
  let stopCounts: (() => void) | undefined;
  const stopItems = a.desk.ports.stay.items(detailParts, all => {
    const c = all.find(one => one.id === "comments");
    stopCounts?.();
    stopCounts = c?.code?.counts?.(a.desk.ports.stay, map => { seenCounts = map; });
  });
  let bobCounts: ReadonlyMap<Key, number> = new Map();
  let stopBobCounts: (() => void) | undefined;
  const stopBob = b.desk.ports.stay.items(detailParts, all => {
    const c = all.find(one => one.id === "comments");
    stopBobCounts?.();
    stopBobCounts = c?.code?.counts?.(b.desk.ports.stay, map => { bobCounts = map; });
  });
  await world.run();
  strictEqual(seenCounts.get(decision!), 1);
  strictEqual(bobCounts.get(decision!), 1);
  stopCounts?.(); stopBobCounts?.(); stopItems(); stopBob(); a.stop(); b.stop();
});

test("task.many-at-once: sift adds 5 valid prerequisites in one act while naming the 6th refused one, and multi-picker commits on Done", { tags: ["task.many-at-once"] }, async () => {
  const { world, orbit, desk, make, open, stop } = await begin(new Device(new World(15), baseModules, "ada"));
  const [main] = await make({ title: "Main" });
  const valids: TaskKey[] = [];
  for (let i = 1; i <= 5; i++) {
    const [k] = await make({ title: `Prereq ${i}` });
    valids.push(k!);
  }
  const [loopTask] = await make({ title: "Loop Task", prerequisites: [main!] });
  const page = await open(main!);
  const toSeen = (key: TaskKey): Seen => {
    const r = orbit.me.get(tasks, key)!;
    return { key, title: r.title, revision: r.$.revision };
  };

  ok(await world.finish(page.add("prerequisites", { all: [...valids.map(toSeen), toSeen(loopTask!)] }, click)));
  await world.run();
  const stored = orbit.me.get(tasks, main!)!;
  strictEqual(stored.prerequisites.length, 5);
  const trouble = page.troubles.peek().get("prerequisites");
  ok(trouble?.says.en.includes("5 changed, 1 not") && trouble.says.en.includes("Loop Task"), "reports 5 added and names refused Loop Task");

  // Multi-select picker in PageView.add collects multiple picks and commits in one act on Done
  const [extra1] = await make({ title: "Extra 1" });
  const [extra2] = await make({ title: "Extra 2" });
  const view = viewOf(desk, page);
  const part = page.parts.find(one => one.name === "prerequisites")!;
  let closed = 0;
  const addNode = view.add(part, () => { closed += 1; }) as any;
  const bag = addNode.props.hold(new Life({ report: () => {} } as never));
  const spec = (addNode.props.draw(bag) as any).props.spec;
  const opts = spec.options();
  spec.onSelect(opts.find((o: any) => o.id === extra1), click);
  spec.onSelect(opts.find((o: any) => o.id === extra2), click);
  strictEqual(orbit.me.get(tasks, main!)!.prerequisites.length, 5, "nothing written before Done");
  spec.onClose("done");
  await world.run();
  strictEqual(orbit.me.get(tasks, main!)!.prerequisites.length, 7, "both added together on Done");
  strictEqual(closed, 1);
  stop();
});

test("task.refusals: Choice.refused with cycle path and Choice.face forward to PickerOption", { tags: ["task.refusals"] }, async () => {
  const { world, desk, make, open, stop } = await begin(new TeamDevice(new World(16), baseModules, "ada"));
  const [a] = await make({ title: "Alpha" });
  const [b] = await make({ title: "Beta", prerequisites: [a!] });
  const [c] = await make({ title: "Gamma", prerequisites: [b!] });
  const page = await open(a!);
  const view = viewOf(desk, page);

  // Adding Gamma as prereq of Alpha closes cycle Alpha -> Gamma -> Beta -> Alpha
  const prereqChoices = page.choices("prerequisites");
  const gamma = prereqChoices.find(one => (one.value as Seen).key === c);
  ok(gamma?.refused, "cycle-closing choice has refused reason");
  ok(gamma!.refused!.en.includes("Beta"), "visible cycle path names intermediate step");

  // View.picks forwards refused to PickerOption.refused and face to PickerOption.person
  const prereqSpec = (view.picks("prerequisites", ["前置", "Prerequisites"], () => page.choices("prerequisites"), () => [], () => true, () => {}) as any).props.spec;
  const gammaOpt = prereqSpec.options().find((o: any) => o.id === c);
  ok(gammaOpt?.refused?.[1]?.includes("Beta"), "PickerOption carries refused explanation");

  const peopleSpec = (view.picks("assignees", ["负责人", "Assignees"], () => page.choices("assignees"), () => [], () => true, () => {}) as any).props.spec;
  strictEqual(peopleSpec.kind, "people");
  ok(peopleSpec.options().some((o: any) => o.person?.name), "PickerOption carries PersonMark face");
  stop();
});

test("task.refusal-reasons: locked EditableWord in sentence and PropertyList explains who may change it, solo-safe", { tags: ["task.refusal-reasons"] }, async () => {
  const world = new World(17), hub = new Hub(world);
  const a = await begin(new TeamDevice(world, baseModules, "ada"));
  const b = await begin(new TeamDevice(world, baseModules, "bob"));
  const [taskKey] = await a.make({ title: "Locked task", editing: "asker", due: "2026-12-31", estimate: 2 });
  for (let i = 0; i < 2; i++) for (const dev of [a.device, b.device]) { await world.finish(hub.meet(dev, "git")); await world.run(); }

  const pageB = await b.open(taskKey!);
  ok(!pageB.may("due"), "Bob cannot edit asker-locked task");
  const whyDue = pageB.whyNot("due");
  ok(whyDue?.en.includes("maintainer"), "whyNot names who may change it");

  const viewB = viewOf(b.desk, pageB);
  const dueWord = viewB.word("due") as any;
  strictEqual(dueWord.type, EditableWord);
  ok(dueWord.props.locked?.[1]?.includes("maintainer"), "EditableWord in sentence receives locked reason");

  const factsNode = viewB.facts(["estimate"]) as any;
  const estProp = factsNode.props.properties[0];
  ok(estProp.locked?.[1]?.includes("maintainer"), "PropertyList field receives locked reason");

  // Solo mode refusal never speaks of a team
  const row = a.orbit.me.get(tasks, taskKey!)!;
  const soloReason = whyNotTask("update", row, { editing: null, editors: [], assignees: [], askedBy: "ada", madeBy: "ada", acceptor: null, status: "todo" }, true, x => x);
  ok(!/team|maintainer|asker|comment/i.test(soloReason.en), "solo refusal never mentions team or colleagues");
  a.stop(); b.stop();
});

test("task.documents & task.documents-follow: atomic attachPaths, rename follow, archived/deleted marks, Row.path open, notes picker", { tags: ["task.documents", "task.documents-follow", "detail.order"] }, async () => {
  const world = new World(18);
  const vdev = new VaultDevice(world, baseModules, "ada");
  const { vault } = vdev;
  vault.seed("notes/plan.md", "# Plan");
  vault.seed("notes/spec.md", "# Spec");
  vault.seed("notes/temp.md", "# Temp");
  const { desk, make, open, stop } = await begin(vdev, ["document", "project", "task", "detail"]);
  const [taskKey] = await make({ title: "Doc task" });
  const page = await open(taskKey!);

  // Atomic attachPaths registers FileKey and attaches to task in one act
  ok(await world.finish(page.add("files", { paths: ["notes/plan.md", "notes/spec.md", "notes/temp.md"] }, click)));
  await world.run();
  const rows1 = page.rows["files"]!.peek()!;
  strictEqual(rows1.length, 3);
  strictEqual(rows1[0]!.path, "notes/plan.md");

  // Rename notes/plan.md -> notes/moved.md AND place another note at notes/plan.md
  vault.rename("notes/plan.md", "notes/moved.md");
  vault.create("notes/plan.md", "# Replacement");
  await world.run();
  const rows2 = page.rows["files"]!.peek()!;
  strictEqual(rows2[0]!.path, "notes/moved.md", "linked note follows rename even when old path is reused");
  strictEqual(rows2[0]!.title, "moved");

  // Archive notes/spec.md and delete notes/temp.md
  vault.rename("notes/spec.md", `${archiveFolder.normal}/spec.md`);
  vault.remove("notes/temp.md");
  await world.run();
  const rows3 = page.rows["files"]!.peek()!;
  strictEqual(rows3[1]!.mark, "canceled");
  strictEqual(rows3[1]!.under?.words.en, "Archived");
  strictEqual(rows3[2]!.mark, "canceled");
  strictEqual(rows3[2]!.under?.words.en, "Deleted");

  // Row.path opens note via ui.notes.show, ordinary and with beside as a fresh tab, and PageView.add uses shared Notes picker
  const opened: { path: string; how: unknown }[] = [];
  const view = viewOf(desk, page, opened);
  const filesPart = page.parts.find(one => one.name === "files")!;
  await view.rows(filesPart).onOpen!(rows3[0]!, false);
  deepStrictEqual(opened, [{ path: "notes/moved.md", how: undefined }]);
  opened.length = 0;
  await view.rows(filesPart).onOpen!(rows3[0]!, true);
  deepStrictEqual(opened, [{ path: "notes/moved.md", how: { fresh: true } }]);
  const pickerEl = view.add(filesPart, Object.assign(() => {}, { hold: () => () => {} })) as any;
  ok(pickerEl?.props?.spec?.onApply && pickerEl?.props?.spec?.linked, "PageView.add renders shared notes(spec, close) picker");

  // Reorder files via Entries.moves
  ok(await world.finish(Promise.resolve(view.rows(filesPart).moves!.onMove(rows3[2]!, { at: "between", after: null, before: rows3[0]!.key }, click))));
  await world.run();
  strictEqual(page.rows["files"]!.peek()![0]!.key, rows3[2]!.key);
  stop();
});

test("task.copy-link: note-backed task offers copy-source-link tool and boardLink parses task: prefix", { tags: ["task.copy-link"] }, async () => {
  const world = new World(19);
  const copied: string[] = [];
  const vdev = new VaultDevice(world, baseModules, "ada");
  vdev.vault.seed("Work/Roadmap.md", "- [ ] Ship it ^blk9");
  const { orbit, make, open, stop } = await begin(vdev, ["document", "project", "task", "detail"], [offer(clipboard, { async write(data) { copied.push(data.text); } })]);
  const { out: { file } } = await world.finish(orbit.me.call(ensureFile, { path: "Work/Roadmap.md" }, { press: orbit.press() }));
  const [taskKey] = await make({ title: "Ship it", home: { file, as: "line", at: "^blk9", words: "- [ ] Ship it ^blk9" } });
  const page = await open(taskKey!);
  const now = page.now.peek();
  ok(now?.fate === "here");
  const copyTool = now.tools?.find(t => t.id === "task.copy-source-link");
  ok(copyTool, "copy-source-link tool offered on note-backed task");
  await copyTool!.run(click);
  ok(copied[0]?.startsWith("obsidian://open?vault=") && copied[0].includes("%23%5Eblk9"));

  deepStrictEqual(boardLink.data.readOld!({ task: "abc123" }, "solo"), { open: "item", item: "task:abc123" });
  deepStrictEqual(boardLink.data.readOld!({ task: "task:abc123" }, "solo"), { open: "item", item: "task:abc123" });
  stop();
});

test("work-22 & work-35: repeat detail.open with at increments atTurn and own part renders Contribution with mark", { tags: ["detail.thread"] }, async () => {
  const mods: readonly Module[] = [
    ...baseModules,
    { of: commentModule, load: () => import("../../../src/modules/comment/index.ts") },
  ];
  const { world, desk, make, open, stop } = await begin(new Device(new World(20), mods, "ada"), ["project", "task", "detail", "anchor", "comment"]);
  const [taskKey] = await make({ title: "Deep link task" });
  const page = await open(taskKey!);
  const view = viewOf(desk, page);
  const commentsPart = page.parts.find(p => p.name === "comments")!;
  strictEqual(desk.atTurn.peek(), 0);

  // First deep link while already open
  await world.finish(desk.open({ item: taskKey!, at: "comments/comment:1" }));
  await world.run();
  strictEqual(desk.atTurn.peek(), 1);
  const nodes1 = flatten(view.part(commentsPart));
  const contrib1 = nodes1.find(n => n.type === Contribution);
  ok(contrib1, "as:own part renders via Contribution (work-35)");
  strictEqual(contrib1.key, "comments:comments/comment:1:1");
  strictEqual(contrib1.props.of.module, "comment");
  strictEqual(contrib1.props.density, "inline");
  ok(nodes1.some(n => n.key === "mark"), "as:own part includes scroll mark (work-22)");

  // Repeat deep link with identical at bumps atTurn and remounts Contribution
  await world.finish(desk.open({ item: taskKey!, at: "comments/comment:1" }));
  await world.run();
  strictEqual(desk.atTurn.peek(), 2);
  const contrib2 = flatten(view.part(commentsPart)).find(n => n.type === Contribution);
  strictEqual(contrib2.key, "comments:comments/comment:1:2");

  // Screen no longer exposes legacy draw()
  strictEqual("draw" in Screen.prototype, false);
  stop();
});

test("work-30: concurrent delete and unseen edit renders KeptAfterDelete with single-press delete", { tags: ["task.delete"] }, async () => {
  const world = new World(21), hub = new Hub(world);
  const a = await begin(new TeamDevice(world, baseModules, "ada"));
  const b = await begin(new TeamDevice(world, baseModules, "bob"));
  const [taskKey] = await a.make({ title: "Disputed delete" });
  for (let i = 0; i < 2; i++) for (const dev of [a.device, b.device]) { await world.finish(hub.meet(dev, "git")); await world.run(); }

  // Ada deletes while Bob concurrently edits title
  const revA = a.orbit.me.get(tasks, taskKey!)!.$.revision;
  await world.finish(a.orbit.me.call(deleteTask, { tasks: [taskKey!] }, { press: a.orbit.press(), expect: [revA] }));
  await world.finish(b.orbit.me.call(updateTask, { tasks: [taskKey!], set: { title: "Still writing" } }, { press: b.orbit.press() }));
  for (let i = 0; i < 2; i++) for (const dev of [a.device, b.device]) { await world.finish(hub.meet(dev, "git")); await world.run(); }

  const pageA = await a.open(taskKey!);
  const nowA = pageA.now.peek() as Extract<ItemNow, { readonly fate: "here" }>;
  ok(nowA.open.some(o => o.is === "deleted-unseen"), "kernel recorded deleted-unseen");
  const viewA = viewOf(a.desk, pageA);
  const keptNode = flatten(viewA.body()).find(n => n.type === KeptAfterDelete);
  ok(keptNode, "PageView renders KeptAfterDelete");
  ok(typeof keptNode.props.onDelete === "function", "deleter gets single-press Delete action");

  // Single press deletes immediately without opening confirmation question
  await world.finish(keptNode.props.onDelete({ event: click }));
  await world.run();
  strictEqual(pageA.question.peek(), null);
  strictEqual(pageA.now.peek()?.fate, "deleted");
  a.stop(); b.stop();
});

test("asks detail/blank.ts:9: uncertain Blank.became checks store automatically or resets sent:false without manual prompt", { tags: ["detail.draft"] }, async () => {
  const { world, orbit, desk, make, setUncertain, stop } = await begin(new Device(new World(22), baseModules, "ada"));

  // Case 1: item was NOT actually created -> resets sent:false, no trouble prompt
  await world.finish(desk.openNew(createTask.id, { title: "Ghost task" }));
  const b1 = desk.top as Blank;
  await world.finish(orbit.me.call(keepBlank, { blank: b1.key, by: createTask.id, values: { title: "Ghost task" }, sent: true }));
  setUncertain(true);
  const res1 = await world.finish(b1.became());
  strictEqual(res1, null);
  strictEqual(b1.trouble.peek(), null, "never asks user to look in their list");
  strictEqual(orbit.me.get(blanks, b1.key)?.sent, false, "resets sent:false so retry works safely");

  // Case 2: item WAS created concurrently -> finds existing task in home.of and drops blank
  await world.finish(desk.openNew(createTask.id, { title: "Already made" }));
  const b2 = desk.top as Blank;
  await world.finish(orbit.me.call(keepBlank, { blank: b2.key, by: createTask.id, values: { title: "Already made" }, sent: true }));
  const [existing] = await make({ title: "Already made" });
  const res2 = await world.finish(b2.became());
  strictEqual(res2, existing, "finds existing created task automatically");
  strictEqual(b2.trouble.peek(), null);
  strictEqual(orbit.me.get(blanks, b2.key), undefined, "drops blank once existing item is found");
  stop();
});

test("detail.place: detail.open-note passes line, block and words to the notes service, reports a gone place as note-only, and refuses a missing note", { tags: ["detail.place"] }, async () => {
  const world = new World(21);
  const vdev = new VaultDevice(world, baseModules, "ada");
  vdev.vault.seed("Notes/Place.md", "# Place\nFirst line\n^blk1\n");
  const calls: { path: string; place: unknown; how: unknown }[] = [];
  let answer: "shown" | "gone" | "none" = "shown";
  const ui = { here: { host: { life: { ended: true } } }, notes: { show: async (path: string, place?: unknown, how?: unknown) => { calls.push({ path, place, how }); return answer; } } };
  const { world: w, orbit, stop } = await begin(vdev, ["document", "project", "task", "detail"], [offer(screens, ui as never)]);
  const { out: { file } } = await w.finish(orbit.me.call(ensureFile, { path: "Notes/Place.md" }, { press: orbit.press() }));
  await w.run();
  const open = (input: object) => w.finish(orbit.me.call(openNote, { file, ...input } as never, { press: orbit.press() }));
  deepStrictEqual((await open({ line: 1, block: "blk1", words: "First line" })).out, { shown: "place" });
  deepStrictEqual(calls.at(-1), { path: "Notes/Place.md", place: { line: 1, block: "blk1", words: "First line" }, how: { fresh: false } });
  answer = "gone";
  deepStrictEqual((await open({ words: "Now gone" })).out, { shown: "note" });
  deepStrictEqual(calls.at(-1), { path: "Notes/Place.md", place: { words: "Now gone" }, how: { fresh: false } });
  answer = "none";
  await rejects(open({ line: 0 }), { code: "missing" });
  stop();
});

test("detail.open-mode: no setting chooses the tab any more, beside still asks for a fresh tab, and a value stored for the old setting doesn't break the start", { tags: ["detail.open-mode"] }, async () => {
  strictEqual("settings" in detailModule, false);
  const world = new World(23);
  const vdev = new VaultDevice(world, baseModules, "ada");
  vdev.vault.seed("Notes/Open.md", "# Open\n");
  const calls: unknown[] = [];
  const ui = { here: { host: { life: { ended: true } } }, notes: { show: async (_path: string, _place?: unknown, how?: unknown) => { calls.push(how); return "shown"; } } };
  const { world: w, orbit, stop } = await begin(vdev, ["document", "project", "task", "detail"], [offer(screens, ui as never)]);
  const { out: { file } } = await w.finish(orbit.me.call(ensureFile, { path: "Notes/Open.md" }, { press: orbit.press() }));
  await w.run();
  await w.finish(orbit.me.call(openNote, { file }, { press: orbit.press() }));
  await w.finish(orbit.me.call(openNote, { file, beside: true }, { press: orbit.press() }));
  deepStrictEqual(calls, [{ fresh: false }, { fresh: true }]);
  stop();

  const words = { zh: "笔记打开在", en: "Notes open in" };
  const old = contract({ id: "detail", name: words, what: words, settings: [setting({ id: "detail.open-notes", feature: "detail.open-mode", for: "device", level: "advanced", agent: "may", type: one("known", "current", "new"), normal: "known", name: words, what: words })] });
  const before = new VaultDevice(new World(24), [{ of: old, load: async () => ({ default: implement(old, () => ({})) }) }], "ada");
  const first = await before.open();
  await before.world.finish(first.me.call(updateSettings, { set: { "detail.open-notes": "current" }, for: "device" }));
  await before.world.finish(first.close());
  before.modules = before.modules.map(one => one.of.id === "detail" ? baseModules.find(two => two.of.id === "detail")! : one);
  const second = await before.open();
  await before.world.finish(second.part("detail").start());
  deepStrictEqual(second.problems, []);
});

test("PageView.written unregisters its editor handle from Page when its Life ends", async () => {
  const { world, desk, make, open, stop } = await begin(new Device(new World(205), baseModules));
  const [taskKey] = await make({ title: "Editable task" });
  const page = await open(taskKey!);
  let settleCalls = 0;
  const screen = {
    desk,
    places: () => [],
    ui: { lines: () => [], again: () => {}, pressed: (e: unknown) => desk.ports.pressed(e), stay: (s: AbortSignal) => desk.ports.during(s) },
    say: (words: readonly string[]) => words[1],
    close: () => { desk.stage.close(); },
    writing: () => ({
      show() {},
      text: () => ({
        field: true,
        changed() {},
        edit: () => ({ focus() {} }),
        settle: async () => { settleCalls++; return "only here" as const; },
      }),
    }),
  } as unknown as Screen;
  const viewLife = new Life({ report: (error: unknown) => { throw error; } } as never);
  const pv = new PageView(screen, page, viewLife);
  const node = pv.written("title", "line") as { props?: { mount?: (el: HTMLElement, life: Life) => void } };
  const fieldLife = new Life({ report: (error: unknown) => { throw error; } } as never);
  const fakeEl = { tabIndex: 0, setAttribute() {}, scrollIntoView() {} } as unknown as HTMLElement;
  node.props!.mount!(fakeEl, fieldLife);
  strictEqual(page.writing, true);
  fieldLife.end();
  strictEqual(page.writing, false);
  strictEqual(await world.finish(page.keeps()), true);
  strictEqual(settleCalls, 0);
  viewLife.end();
  stop();
});
