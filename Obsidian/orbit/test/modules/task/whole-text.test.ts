import assert from "node:assert/strict";
import { test } from "node:test";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import {
  createTask, editDescription, getDescription, getTask, limits, taskModule, tasks, updateTask,
  type TaskKey,
} from "../../../src/contracts/task.ts";
import { contract, digest, implement, undo, type Speaker } from "../../../src/kernel/index.ts";
import { Desk } from "../../../src/modules/detail/desk.ts";
import { Page } from "../../../src/modules/detail/page.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as Team, only, people, taskModules, two } from "./fixture.ts";

test("work-36: 4,001-char Chinese and emoji-at-border descriptions give a safe named preview and require whole-text proof to replace", async () => {
  const cases = [
    { name: "ascii-4001", text: "x".repeat(limits.firstWords) + "!", expectedStartLen: limits.firstWords },
    { name: "chinese-4001", text: "中".repeat(limits.firstWords) + "尾", expectedStartLen: limits.firstWords },
    { name: "surrogate-emoji-border", text: "a".repeat(limits.firstWords - 1) + "🙂", expectedStartLen: limits.firstWords - 1 },
    { name: "zwj-emoji-border", text: "a".repeat(limits.firstWords - 2) + "👨‍👩‍👧‍👦", expectedStartLen: limits.firstWords - 2 },
  ];
  for (const one of cases) {
    const { alice, bob, key } = await two({ description: one.text });
    try {
      const profile = (await alice.agent(getTask, { task: key })).out;
      assert.equal(profile.fields.description, null, one.name);
      assert.ok(profile.fields.descriptionPreview, one.name);
      assert.equal(profile.fields.descriptionPreview.length, one.text.length, one.name);
      assert.equal(profile.fields.descriptionPreview.start.length, one.expectedStartLen, one.name);
      assert.ok(!profile.fields.descriptionPreview.start.includes("\uFFFD"), one.name);
      assert.ok(profile.fields.descriptionPreview.start.isWellFormed(), one.name);

      await assert.rejects(
        alice.agent(updateTask, { tasks: [key], set: { description: profile.fields.descriptionPreview.start + "\n- [ ] extra" } }, { expect: profile.revision }),
        (error: any) => {
          assert.equal(error.code, "unread", one.name);
          assert.match(error.says.en, /task.get-description/);
          assert.match(error.says.en, /task.edit-description/);
          assert.match(error.says.zh, /task.get-description/);
          return true;
        },
      );
      await assert.rejects(
        alice.agent(updateTask, { tasks: [key], set: { description: "forged" }, descriptionDigest: "00000000000000000000" }, { expect: profile.revision }),
        (error: any) => {
          assert.equal(error.code, "changed", one.name);
          assert.match(error.says.en, /task.get-description/);
          return true;
        },
      );
      assert.equal((await alice.me(getDescription, { task: key })).out.text, one.text, one.name);

      const whole = (await alice.agent(getDescription, { task: key })).out;
      assert.equal(whole.text, one.text, one.name);
      assert.ok(whole.digest.length >= 16, one.name);
      const updated = whole.text + "\n- [ ] checked";
      await alice.agent(updateTask, { tasks: [key], set: { description: updated }, descriptionDigest: whole.digest }, { expect: whole.revision });
      assert.equal((await alice.me(getDescription, { task: key })).out.text, updated, one.name);
    } finally {
      await bob.device.close();
      await alice.device.close();
    }
  }
});

test("work-36: descriptions up to 4,000 characters come whole in task.get and replace without a digest", async () => {
  const exactEmoji = "🙂".repeat(limits.firstWords / 2);
  assert.equal(exactEmoji.length, limits.firstWords);
  const { alice, bob, key } = await two({ description: exactEmoji });
  try {
    const profile = (await alice.agent(getTask, { task: key })).out;
    assert.equal(profile.fields.description, exactEmoji);
    assert.equal(profile.fields.descriptionPreview, null);
    await alice.agent(updateTask, { tasks: [key], set: { description: exactEmoji + "!" } }, { expect: profile.revision });
    assert.equal((await alice.me(getDescription, { task: key })).out.text, exactEmoji + "!");
  } finally {
    await bob.device.close();
    await alice.device.close();
  }
});

test("work-36: 60,000-character description supports add-step, tick-step and passage replace without reading whole text, and supports undo", async () => {
  const tail = "\n- [ ] Count pages\n- [ ] Print cover\nFinal sentinel: 验收条目 60000.";
  const head = "段落内容😀".repeat(Math.floor((60_000 - tail.length) / 6));
  const original = head + "x".repeat(60_000 - head.length - tail.length) + tail;
  assert.equal(original.length, 60_000);

  const { alice, bob, key } = await two({ description: original });
  try {
    const profile = (await alice.agent(getTask, { task: key })).out;
    assert.equal(profile.fields.description, null);
    assert.equal(profile.fields.descriptionPreview.length, 60_000);
    assert.ok(profile.fields.descriptionPreview.start.length <= limits.firstWords);
    assert.ok(profile.fields.descriptionPreview.start.isWellFormed());

    await alice.agent(editDescription, {
      task: key,
      edits: [
        { do: "add-step", text: "Bind spine" },
        { do: "tick-step", step: "Count pages", done: true },
        { do: "replace", find: "验收条目 60000.", text: "验收条目 60000（已核对）。" },
      ],
    }, { expect: profile.revision });

    const after = (await alice.me(getDescription, { task: key })).out.text;
    assert.ok(after.includes("- [x] Count pages"));
    assert.ok(after.includes("- [ ] Print cover"));
    assert.ok(after.includes("- [ ] Bind spine"));
    assert.ok(after.includes("验收条目 60000（已核对）。"));
    assert.ok(after.startsWith(head));

    const rev2 = alice.get(key).$.revision;
    const ticked = await alice.agent(editDescription, { task: key, edits: [{ do: "tick-step", step: "Print cover" }] }, { expect: rev2 });
    assert.ok((await alice.me(getDescription, { task: key })).out.text.includes("- [x] Print cover"));

    await alice.me(undo, { act: ticked.act });
    assert.ok((await alice.me(getDescription, { task: key })).out.text.includes("- [ ] Print cover"));

    await assert.rejects(
      alice.agent(editDescription, { task: key, edits: [{ do: "tick-step", step: "Does not exist" }] }),
      only("step-changed"),
    );
    await assert.rejects(
      alice.agent(editDescription, { task: key, edits: [{ do: "replace", find: "段落内容😀", text: "X" }] }),
      only("passage-not-found"),
    );
    await assert.rejects(
      alice.agent(editDescription, { task: key, edits: [{ do: "replace", find: "Never appears here", text: "X" }] }),
      only("passage-not-found"),
    );
  } finally {
    await bob.device.close();
    await alice.device.close();
  }
});

test("work-36: two agents cannot clobber each other across one device, two devices, or restart", async () => {
  const original = "A".repeat(60_000) + "\n- [ ] Initial step";
  const { all: [alice, bob], meet, world } = await people("gh-alice", "gh-bob");
  const { out: { tasks: [key] } } = await alice!.me(createTask, { title: "Long plan", description: original });
  await meet();

  const agent2 = alice!.orbit.as({ person: "gh-alice", agent: { id: "reviewer" } }, "agent");
  const call2 = (op: any, input: any, opts: any = {}): Promise<any> => world.finish(agent2.call(op, input, opts));
  try {
    const readA = (await alice!.agent(getDescription, { task: key })).out;
    const readB = (await call2(getDescription, { task: key })).out;
    assert.equal(readA.digest, readB.digest);

    const nextA = readA.text + "\nAgent A note.";
    await alice!.agent(updateTask, { tasks: [key], set: { description: nextA }, descriptionDigest: readA.digest }, { expect: readA.revision });

    await assert.rejects(
      call2(updateTask, { tasks: [key], set: { description: readB.text + "\nAgent B overwrite." }, descriptionDigest: readB.digest }),
      only("changed"),
    );
    assert.equal((await alice!.me(getDescription, { task: key })).out.text, nextA);

    await meet();
    const bobProfile = (await bob!.agent(getTask, { task: key })).out;
    await assert.rejects(
      bob!.agent(updateTask, { tasks: [key], set: { description: bobProfile.fields.descriptionPreview.start } }, { expect: bobProfile.revision }),
      only("unread"),
    );
    await bob!.agent(editDescription, { task: key, edits: [{ do: "add-step", text: "From Bob agent" }] }, { expect: bobProfile.revision });
    await meet();

    await bob!.device.close();
    const orbit = await bob!.device.open();
    try {
      await world.finish(orbit.part("task").start());
      const persisted = ((await world.finish(orbit.me.call(getDescription, { task: key as TaskKey }))) as { out: { text: string } }).out.text;
      assert.ok(persisted.startsWith("A".repeat(60_000)));
      assert.ok(persisted.includes("Agent A note."));
      assert.ok(persisted.includes("- [ ] From Bob agent"));
    } finally {
      await bob!.device.close();
    }
  } finally {
    await alice!.device.close();
  }
});

test("work-36: a person in the detail dialog edits a 60,000-char task seamlessly, and invalidates an agent's stale read", async () => {
  const original = "文".repeat(60_000) + "\n- [ ] Check proof";
  const world = new World(11);
  const device = new Device(world, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  ], "ada");
  const orbit = await device.open();
  const end = new AbortController();
  try {
    for (const id of ["project", "task", "detail"]) await world.finish(orbit.part(id).start());
    const key = (await world.finish(orbit.me.call(createTask, { title: "Dialog edit", description: original }))).out.tasks[0]! as TaskKey;
    const agent = orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
    const agentRead = (await world.finish(agent.call(getDescription, { task: key }))).out;

    const desk = new Desk({
      stay: orbit.stay(orbit.me, end.signal),
      during: signal => orbit.stay(orbit.me, AbortSignal.any([end.signal, signal])),
      pressed: () => orbit.press(),
      tell: () => {},
      report: error => { throw error; },
      say: () => {},
      wait: (ms, run) => world.later(ms, run),
      random: () => String(world.below(1e9)),
    }, { leaves: async () => true, show: () => {}, close: () => {}, back: () => {} });
    await world.finish(desk.open({ item: key }));
    await world.run();
    const page = desk.top as Page;
    const base = page.text("description")!;
    assert.equal(base.text, original);

    const personText = original + "\nPerson added this line.";
    const saved = await world.finish(page.save("description", personText, base));
    assert.deepEqual("done" in saved && saved.done, true);
    assert.equal((await world.finish(orbit.me.call(getDescription, { task: key }))).out.text, personText);

    await assert.rejects(
      world.finish(agent.call(updateTask, { tasks: [key], set: { description: agentRead.text + "\nStale agent" }, descriptionDigest: agentRead.digest })),
      only("changed"),
    );
    await assert.rejects(
      world.finish(agent.call(updateTask, { tasks: [key], set: { description: agentRead.text + "\nStale agent" }, descriptionDigest: agentRead.digest }, { expect: agentRead.revision })),
      only("changed"),
    );
    assert.equal((await world.finish(orbit.me.call(getDescription, { task: key }))).out.text, personText);

    const shortKey = (await world.finish(orbit.me.call(createTask, { title: "Short then long", description: "短".repeat(3_000) }))).out.tasks[0]! as TaskKey;
    const shortProfile = (await world.finish(agent.call(getTask, { task: shortKey }))).out;
    assert.equal(shortProfile.fields!.description!.length, 3_000);
    await world.finish(orbit.me.call(updateTask, { tasks: [shortKey], set: { description: "长".repeat(5_000) } }));
    await assert.rejects(
      world.finish(agent.call(updateTask, { tasks: [shortKey], set: { description: shortProfile.fields!.description! + "!" } })),
      only("unread"),
    );
    assert.equal((await world.finish(orbit.me.call(getDescription, { task: shortKey }))).out.text.length, 5_000);
  } finally {
    end.abort();
    await device.close();
  }
});

test("work-36: unauthorized caller gets not-allowed without leaking description length, and skill names the rule", async () => {
  const { alice, bob, key } = await two({ editing: "asker", description: "长".repeat(5_000) });
  try {
    await assert.rejects(
      bob.me(updateTask, { tasks: [key], set: { description: "sneak" } }),
      only("not-allowed"),
    );
    for (const words of [taskModule.skill!.en, taskModule.skill!.zh]) {
      assert.match(words, /descriptionPreview/);
      assert.match(words, /task.get-description/);
      assert.match(words, /digest/);
      assert.match(words, /task.edit-description/);
    }
  } finally {
    await bob.device.close();
    await alice.device.close();
  }
});

async function openDialog(pair: Awaited<ReturnType<typeof two>>, hold?: { sent: PromiseWithResolvers<void>; release: PromiseWithResolvers<void> }) {
  const { alice: { orbit }, world, key } = pair, end = new AbortController();
  for (const id of ["project", "detail"]) await world.finish(orbit.part(id).start());
  const stay = orbit.stay(orbit.me, end.signal);
  let pending = hold;
  const call = async (...args: Parameters<typeof stay.call>) => {
    const result = await stay.call(...args);
    if (pending && args[0] === updateTask) {
      const current = pending;
      pending = undefined;
      current.sent.resolve();
      await current.release.promise;
    }
    return result;
  };
  const desk = new Desk({
    stay: Object.create(stay, { call: { value: call } }),
    during: signal => orbit.stay(orbit.me, AbortSignal.any([signal, end.signal])),
    pressed: () => orbit.press(),
    tell() {},
    report(error) { throw error; },
    say() {},
    wait: (ms, run) => world.later(ms, run),
    random: () => String(world.below(1e9)),
  }, { leaves: async () => true, show() {}, close() {}, back() {} });
  await world.finish(desk.open({ item: key }));
  await world.run();
  return { page: desk.top as Page, end };
}

test("work-36 / work-57: sequential autosaves across a title save carry forward the confirmed description", async () => {
  const longText = "文".repeat(3998) + "👨‍👩‍👧‍👦" + "末".repeat(5000);
  const pair = await two({ description: longText });
  const { world, key, alice } = pair, { page, end } = await openDialog(pair);
  try {
    const base = page.text("description")!;
    const save = (suffix: string) => page.save("description", base.text + suffix, base);
    assert.equal("done" in (await world.finish(save("A"))), true);
    assert.equal("done" in (await world.finish(save("AB"))), true);
    assert.equal("done" in (await world.finish(page.save("title", "Renamed", page.text("title")!))), true);
    const afterTitle = await world.finish(save("ABC"));
    assert.equal("done" in afterTitle && afterTitle.done, true);
    assert.equal((await alice.me(getDescription, { task: key })).out.text.endsWith("ABC"), true);
  } finally {
    end.abort();
    await pair.bob.device.close();
    await pair.alice.device.close();
  }
});

test("work-36: queued autosave never signs with a synced remote revision/digest while an earlier reply is pending", async () => {
  const longText = "文".repeat(3998) + "👨‍👩‍👧‍👦" + "末".repeat(5000);
  const pair = await two({ description: longText });
  const { world, key, alice, bob, meet } = pair;
  const hold = { sent: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
  const { page, end } = await openDialog(pair, hold);
  try {
    const base = page.text("description")!;
    const save = (suffix: string) => page.save("description", base.text + suffix, base);
    const first = save("A"), second = save("AB");
    await world.finish(hold.sent.promise);
    await meet();
    assert.equal((await bob.me(getDescription, { task: key })).out.text.endsWith("A"), true);
    await bob.me(editDescription, { task: key, edits: [{ do: "add-step", text: "Bob" }] });
    await meet();
    assert.equal(page.text("description")!.text.endsWith("Bob"), true);
    hold.release.resolve();
    const [, secondResult] = await world.finish(Promise.all([first, second]));
    assert.equal("changed" in secondResult, true);
    const final = (await alice.me(getDescription, { task: key })).out;
    assert.equal(final.text.includes("Bob") || final.clashes.some((c: { theirs: string }) => c.theirs.includes("Bob")), true);
  } finally {
    hold.release.resolve();
    end.abort();
    await pair.bob.device.close();
    await pair.alice.device.close();
  }
});

test("work-36: edit-restricted member cannot undo another member's editDescription and hidden descriptions never leak", async () => {
  const longText = "文".repeat(3998) + "👨‍👩‍👧‍👦" + "末".repeat(5000);
  const pair = await two({ description: longText, editing: "asker" });
  const { alice, bob, key, meet } = pair;
  try {
    const body = { task: key, edits: [{ do: "add-step" as const, text: "only owner" }] };
    const { act } = await alice.me(editDescription, body);
    await meet();
    assert.equal((await bob.me(getDescription, { task: key })).out.text.endsWith("only owner"), true);
    await assert.rejects(bob.me(editDescription, body), only("not-allowed"));
    await assert.rejects(bob.me(undo, { act }, { expect: bob.get(key).$.revision, press: bob.orbit.press() }), only("not-allowed|forbidden"));
    await meet();
    assert.equal((await alice.me(getDescription, { task: key })).out.text.endsWith("only owner"), true);
  } finally {
    await bob.device.close();
    await alice.device.close();
  }
  const world = new World(), hidden = new Set<string>();
  const of = contract({ id: "test-access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (by, _, id) => by.person !== "bob" || !hidden.has(id), may: () => ({ yes: true }) } })) }) };
  const dev = new Team(world, [...taskModules, guard], "ada"), orbit = await dev.open();
  try {
    const bob = orbit.as({ person: "bob" }, "window");
    const call = (who: Speaker, op: any, input: any): Promise<any> => world.finish(who.call(op, input, { press: orbit.press() }));
    const taskKey = (await call(orbit.me, createTask, { title: "secret", description: longText, editing: "asker" })).out.tasks[0]! as TaskKey;
    const { act } = await call(orbit.me, editDescription, { task: taskKey, edits: [{ do: "add-step", text: "only owner" }] });
    hidden.add(taskKey);
    orbit.rightsChanged();
    const noLeak = (error: any) => {
      const payload = JSON.stringify(error);
      for (const word of [String(longText.length), digest(longText), "文文", "descriptionPreview"]) assert.equal(payload.includes(word), false);
      return /missing|not-allowed|forbidden|private/.test(String(error.code));
    };
    await assert.rejects(call(bob, undo, { act }), noLeak);
    await assert.rejects(call(bob, editDescription, { task: taskKey, edits: [{ do: "add-step", text: "nope" }] }), noLeak);
  } finally {
    await dev.close();
  }
});
