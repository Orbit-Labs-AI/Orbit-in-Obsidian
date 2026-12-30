import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { commentModule, comments, createComment, deleteComment, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { copyLink, copyLinkMenu, detailModule, itemLink, type Place } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTask, deleteTask, taskModule, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { offer, Orbit, Refusal, ways, type Draw, type Json, type Key, type Module, type Stay } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Desk } from "../../../src/modules/detail/desk.ts";
import { itemAddress } from "../../../src/modules/detail/link.ts";
import { Page, shownOf } from "../../../src/modules/detail/page.ts";
import { readLink } from "../../../src/ui/index.ts";
import { linesOf } from "../../../src/ui/shell/ways.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Device as TeamDevice, proven } from "../task/fixture.ts";

interface DrawnComment {
  readonly on?: Key;
  readonly embedded?: true;
  readonly thread?: ThreadKey;
  readonly comment?: CommentKey;
  readonly missingComment?: true;
}

async function openMember(world: World, person: string, options: { readonly withClipboard?: boolean } = {}) {
  const copied: string[] = [];
  const drawn: DrawnComment[] = [];
  const drawComment: Draw = screen => { drawn.push(screen.input as DrawnComment); };
  const mods: readonly Module[] = [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ draw: drawComment, privacy: () => "shared" }) }) },
    proven(person),
  ];
  const device = new TeamDevice(world, mods, person, { privacy: { tell() {} } });
  const setup = device.setup();
  const services = [
    ...setup.services ?? [],
    ...options.withClipboard === false ? [] : [offer(clipboard, { async write(data) { copied.push(data.text); } })],
  ];
  const orbit = await world.finish(Orbit.open(device.host(), mods, { ...setup, services }));
  for (const name of ["project", "task", "detail", "comment"]) await world.finish(orbit.part(name).start());
  const end = new AbortController();
  const stay = orbit.stay(orbit.me, end.signal);
  const desk = new Desk({
    stay,
    during: signal => orbit.stay(orbit.me, AbortSignal.any([end.signal, signal])),
    pressed: () => orbit.press(),
    tell() {},
    report(error) { throw error; },
    say() {},
    wait: (ms, run) => world.later(ms, run),
    random: () => String(world.below(1e9)),
  }, { leaves: async () => true, show() {}, close() { void desk.closed(desk.top!); }, back() { void desk.closed(desk.top!); } });
  return { device, orbit, me: orbit.me, stay, desk, copied, drawn, close: () => end.abort() };
}

test("detail.copy-link writes obsidian://orbit links via ui-links and copyLinkMenu follows clipboard capability", async () => {
  const world = new World(31);
  const alice = await openMember(world, "ada", { withClipboard: true });
  const [taskKey] = (await world.finish(alice.me.call(createTask, { title: "Print labels" }))).out.tasks as [TaskKey];

  const { out: personOut } = await world.finish(alice.me.call(copyLink, { item: taskKey }, { press: alice.orbit.press() }));
  strictEqual(alice.copied.length, 1);
  const link = alice.copied[0]!;
  strictEqual(personOut.link, link);
  ok(link.startsWith("obsidian://orbit?open=item&"));
  deepStrictEqual(readLink(itemLink, link), { item: taskKey });
  strictEqual(link, itemAddress({ item: taskKey }, alice.orbit.me.workspace.name));

  const placeLink = itemAddress({ item: taskKey, at: "comments/comment:c1" }, alice.orbit.me.workspace.name);
  deepStrictEqual(readLink(itemLink, placeLink), { item: taskKey, at: "comments/comment:c1" });

  const declaredWays = [{ module: detailModule.id, id: copyLinkMenu.id, data: copyLinkMenu.data, code: undefined as never, load: async () => undefined as never }];
  const offers = { orbit: alice.orbit, dialogs: [], async open() {} };
  const pressed: unknown[] = [];
  const withClip = linesOf(offers, declaredWays, "item", { item: taskKey }, async (way, about) => { pressed.push({ id: way.id, about }); });
  ok(withClip.some(line => line.id === copyLinkMenu.id && line.section === "share" && line.icon === "link"));

  const agent = alice.orbit.as({ person: "ada", agent: { id: "claude", model: "test" } }, "agent");
  const { out: agentOut } = await world.finish(agent.call(copyLink, { item: taskKey, at: "comments/comment:c1" }));
  strictEqual(agentOut.link, placeLink);
  strictEqual(alice.copied.length, 1, "agent copyLink returns the link and never writes to the local clipboard");
  alice.close();

  const noClip = await openMember(world, "ada", { withClipboard: false });
  const withoutClip = linesOf({ orbit: noClip.orbit, dialogs: [], async open() {} }, declaredWays, "item", { item: taskKey }, async () => {});
  strictEqual(withoutClip.some(line => line.id === copyLinkMenu.id), false);
  noClip.close();
});

test("comment link opens the exact comment on a second device, while missing, deleted, private or cross-item targets reveal nothing", async () => {
  const world = new World(37), hub = new Hub(world);
  const alice = await openMember(world, "ada"), bob = await openMember(world, "bob");
  const meet = async () => {
    for (let turn = 0; turn < 2; turn++) {
      await world.finish(hub.meet(alice.device, "git"));
      await world.finish(hub.meet(bob.device, "git"));
      await world.run();
    }
  };

  const [sharedTask] = (await world.finish(alice.me.call(createTask, { title: "Shared task" }))).out.tasks as [TaskKey];
  const [otherTask] = (await world.finish(alice.me.call(createTask, { title: "Other task" }))).out.tasks as [TaskKey];

  const first = (await world.finish(alice.me.call(createComment, { on: { item: sharedTask }, text: "Check page 3" }))).out;
  const gone = (await world.finish(alice.me.call(createComment, { on: { item: sharedTask }, text: "Will vanish" }))).out;
  await world.finish(alice.me.call(deleteComment, { comment: gone.comment }, { expect: [alice.me.get(comments, gone.comment)!.$.revision, alice.me.get(threads, gone.thread)!.$.revision] }));
  const other = (await world.finish(alice.me.call(createComment, { on: { item: otherTask }, text: "On another task" }))).out;

  await world.finish(alice.me.call(copyLink, { item: sharedTask, at: `comments/${first.comment}` }, { press: alice.orbit.press() }));
  const copied = alice.copied.at(-1)!;
  await meet();

  const [unseenTask] = (await world.finish(alice.me.call(createTask, { title: "Only on Alice device" }))).out.tasks as [TaskKey];
  const [deletedUnseen] = (await world.finish(alice.me.call(createTask, { title: "Deleted before sync" }))).out.tasks as [TaskKey];
  await world.finish(alice.me.call(deleteTask, { tasks: [deletedUnseen] }, { expect: [alice.me.get(tasks, deletedUnseen)!.$.revision] }));

  const parsed = readLink(itemLink, copied)!;
  deepStrictEqual(parsed, { item: sharedTask, at: `comments/${first.comment}` });
  await world.finish(bob.desk.open(parsed));
  await world.run();
  const openPage = bob.desk.top as Page;
  strictEqual(openPage.key, sharedTask);
  strictEqual(bob.desk.at.peek(), `comments/${first.comment}`);
  const commentsPart = openPage.parts.find(part => part.name === "comments")!;
  ok(commentsPart?.code?.draw);

  const invokeComments = (item: Key, at: string) => {
    bob.drawn.length = 0;
    commentsPart.code!.draw!({ input: { item, at } as Place } as never, bob.stay as Stay);
    return bob.drawn.at(-1)!;
  };
  deepStrictEqual(invokeComments(sharedTask, `comments/${first.comment}`), { on: sharedTask, embedded: true, thread: first.thread, comment: first.comment });
  deepStrictEqual(invokeComments(sharedTask, `comments/${gone.comment}`), { on: sharedTask, embedded: true, missingComment: true });
  deepStrictEqual(invokeComments(sharedTask, `comments/${other.comment}`), { on: sharedTask, embedded: true, missingComment: true });
  deepStrictEqual(invokeComments(sharedTask, "comments/comment:doesnotexist"), { on: sharedTask, embedded: true, missingComment: true });

  const inspectHidden = async (item: TaskKey) => {
    await world.finish(bob.desk.open({ item }));
    await world.run();
    const page = bob.desk.top as Page;
    const now = page.now.peek();
    return { fate: now?.fate, shown: shownOf(now), title: page.title };
  };
  const missingState = await inspectHidden("task:neverexisted" as TaskKey);
  const unseenState = await inspectHidden(unseenTask);
  const deletedState = await inspectHidden(deletedUnseen);
  deepStrictEqual(missingState, { fate: "unknown", shown: null, title: "" });
  deepStrictEqual(unseenState, missingState, "unseen item looks identical to a nonexistent item");
  deepStrictEqual(deletedState, missingState, "deleted unseen item looks identical to a nonexistent item");

  alice.close();
  bob.close();
});

test("detail.copy-link refuses private items for the owner and refuses as missing for colleagues, agents, and deleted items without touching clipboard", { tags: ["detail.link", "task.copy-link"] }, async () => {
  const world = new World(41);
  const alice = await openMember(world, "ada", { withClipboard: true });
  const [privTask] = (await world.finish(alice.me.call(createTask, { title: "Only mine", private: true }))).out.tasks as [TaskKey];
  const [sharedTask] = (await world.finish(alice.me.call(createTask, { title: "For team" }))).out.tasks as [TaskKey];

  await rejects(world.finish(alice.me.call(copyLink, { item: privTask }, { press: alice.orbit.press() })), (err: unknown) => err instanceof Refusal && err.code === "private");
  strictEqual(alice.copied.length, 0);

  const bob = alice.orbit.as({ person: "bob" }, "window");
  const bobAgent = alice.orbit.as({ person: "bob", agent: { id: "claude", model: "test" } }, "agent");
  await rejects(world.finish(bob.call(copyLink, { item: privTask }, { press: alice.orbit.press() })), (err: unknown) => err instanceof Refusal && err.code === "missing");
  await rejects(world.finish(bobAgent.call(copyLink, { item: privTask })), (err: unknown) => err instanceof Refusal && err.code === "missing");
  await rejects(world.finish(bobAgent.call(copyLink, { item: "task:doesnotexist" as TaskKey })), (err: unknown) => err instanceof Refusal && err.code === "missing");
  strictEqual(alice.copied.length, 0);

  await world.finish(alice.me.call(deleteTask, { tasks: [sharedTask] }, { expect: [alice.me.get(tasks, sharedTask)!.$.revision] }));
  await rejects(world.finish(alice.me.call(copyLink, { item: sharedTask }, { press: alice.orbit.press() })), (err: unknown) => err instanceof Refusal && err.code === "missing");
  strictEqual(alice.copied.length, 0);

  alice.close();
});
