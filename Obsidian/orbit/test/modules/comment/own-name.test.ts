import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import {
  commentModule,
  comments,
  createComment,
  replyTo,
  type ThreadKey,
} from "../../../src/contracts/comment.ts";
import {
  identityModule,
  identityReads,
  identitySeed,
  thisDevice,
  trustDevice,
  updateAgent,
  type Card,
  type IdentityReads,
  type ThisDevice,
} from "../../../src/contracts/identity.ts";
import { dialogs, give, offer, Orbit, type Draw, type Key } from "../../../src/kernel/index.ts";
import { boardModule, listBoard } from "../../../src/contracts/board.ts";
import { detailModule, items as detailItems, type ItemCode } from "../../../src/contracts/detail.ts";
import { fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule, fields, triggers, type FieldsService } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTask, deleteTask, taskModule, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, flag, implement, setting, updateSettings } from "../../../src/kernel/index.ts";
import { foreignEditWords, lockWords } from "../../../src/modules/config/sentence.ts";
import { explained } from "../../../src/modules/config/stay.ts";
import { rows as identityRows } from "../../../src/modules/identity/rules.ts";
import { authorLabel, nameAuthor } from "../../../src/shared/author.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { checkDeleteRight, creditFor } from "../../../src/modules/comment/rules.ts";
import * as wireModule from "../../../src/modules/comment/wire.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import { drawWindow, type Around } from "../../../src/modules/comment/window/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { device as thisDeviceOf, logKeys, person as personOf, random as hexRandom } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import type { Ground } from "../../../src/ui/component.ts";
import type { Host } from "../../../src/ui/host.ts";
import { Life, type Win } from "../../../src/ui/life.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { fakeClock, fakeKeep, fakeFrame } from "../../ui/fakes.ts";

let seq = 0;

interface KernelPeer {
  readonly name: string;
  readonly disk: Disk;
  readonly local: Disk;
  readonly host: ThisDevice;
  readonly orbit: Orbit;
  readonly identity: IdentityReads;
  readonly person: string;
  rest(): Promise<void>;
}

async function openPeer(
  t: TestContext,
  options: {
    readonly name: string;
    readonly workspace: "solo" | "team";
    readonly unsigned?: boolean;
    readonly called?: string;
    readonly form?: Card["form"];
    readonly language?: "zh" | "en";
    readonly full?: boolean;
  },
): Promise<KernelPeer> {
  const disk = new Disk();
  const local = new Disk();
  const secrets = projection();
  const rng = random(++seq * 7919);
  const language = options.language ?? "en";
  let host: ThisDevice;
  if (options.unsigned) {
    const id = hexRandom(32);
    host = {
      id,
      key: null,
      async sign() {
        throw new Error("This device cannot sign");
      },
      async renew() {},
    };
  } else {
    host = await thisDeviceOf(secrets);
  }
  const person = (await personOf(secrets, options.called || undefined, language)).id;
  assert.match(person, /^[0-9a-f]{32}$/);
  const keys = options.unsigned ? undefined : logKeys(host, person);
  const modules = [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    ...(options.full ? [
      { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
      { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
      { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
      { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
      { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
      { of: testSettingModule, load: async () => ({ default: implement(testSettingModule, () => ({})) }) },
    ] : []),
  ];
  const orbit = await Orbit.open(
    {
      disk,
      local,
      clock: new Time(),
      device: { id: host.id },
      ...(keys && { keys }),
      hash: async text => hash(text),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[rng(36)]).join(""),
    },
    modules,
    {
      workspace: { kind: options.workspace, name: "Harbour" },
      language,
      person,
      services: [
        offer(thisDevice, host),
        offer(identitySeed, { name: options.name, form: options.form ?? "computer", called: options.called ?? "" }),
      ],
    },
  );
  t.after(async () => {
    assert.deepEqual(orbit.problems, [], options.name);
    await orbit.close();
  });
  await orbit.caughtUp();
  const identity = await new Promise<IdentityReads>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("identity did not start")), 2000);
    timer.unref();
    orbit.me.items(identityReads, ([item]) => {
      if (item?.code) {
        clearTimeout(timer);
        resolve(item.code);
      }
    });
  });
  const rest = async () => {
    for (let n = 0; n < 4; n += 1) {
      await orbit.still();
      await new Promise(resolve => setTimeout(resolve, 2));
    }
  };
  await rest();
  return { name: options.name, disk, local, host, orbit, identity, person, rest };
}

async function syncPeers(...peers: readonly KernelPeer[]): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    for (const from of peers) {
      for (const to of peers) {
        if (from === to) continue;
        for (const [path, bytes] of from.disk.data) {
          if (to.disk.data.get(path) !== bytes) {
            to.disk.data.set(path, bytes);
          }
        }
      }
    }
    for (const peer of peers) {
      peer.disk.notify();
      await peer.rest();
    }
  }
}

function mountThreadWindow(peer: KernelPeer, thread: ThreadKey, lang: "zh" | "en" = "en") {
  const dom = createDom({ language: lang });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = {
      get: (name: string) => registry.get(name),
      define: (name: string, ctor: unknown) => {
        registry.set(name, ctor);
      },
    };
  }
  const frames = new Map<number, (t: number) => void>();
  let frameSeq = 0;
  mutable["requestAnimationFrame"] = (fn: (t: number) => void) => {
    const id = ++frameSeq;
    frames.set(id, fn);
    queueMicrotask(() => {
      const cb = frames.get(id);
      if (cb) {
        frames.delete(id);
        cb(0);
      }
    });
    return id;
  };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const clock = fakeClock();
  const keep = fakeKeep();
  const language = signal<"zh" | "en">(lang);
  const errors: unknown[] = [];
  const aroundLife = { win: signal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(aroundLife);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    keys: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...aroundLife, host, view: life };
  const el = dom.document.createElement("div") as unknown as HTMLElement;
  dom.document.body.appendChild(el as unknown as Node);
  const stop = new AbortController();
  const stay = peer.orbit.stay(peer.orbit.me, stop.signal);
  const around: Around = {
    passages: { watch: () => () => {} },
    choose: async () => {},
    show: async () => {},
    privacy: () => "shared",
    release: () => {},
    picks: selectionsFor(host.keep, stay, () => "shared", (a, b) => a === b),
    snapshot: async () => null,
    versionOf: async () => null,
    host,
    fields: () => ({
      composer: (parent: HTMLElement) => {
        const box = parent.ownerDocument.createElement("div");
        parent.appendChild(box);
        return { field: { focus: () => {} }, state: "empty" };
      },
      show: (parent: HTMLElement, opts: { readonly text: string }) => {
        const box = parent.ownerDocument.createElement("div");
        box.textContent = opts.text;
        parent.appendChild(box);
      },
    }) as never,
    about: on => ({ name: "Harbour", path: "Harbour.md", key: on, keys: [on], scope: "shared" }),
    same: (a, b) => a === b,
    asker: signal(null),
    fileOf: async path => path as Key<"file">,
  };
  drawWindow(around)(
    {
      el,
      signal: stop.signal,
      input: { thread },
      title: () => {},
      close: () => {},
      pressed: () => undefined,
      host,
    } as never,
    stay,
  );
  const authors = () =>
    [...el.querySelectorAll("[data-entry]")].map(entry => ({
      id: entry.getAttribute("data-entry") ?? "",
      who: entry.querySelector(".orbit-thread-who")?.textContent?.trim() ?? "",
      kind: entry.getAttribute("data-author") ?? "",
      text: entry.textContent ?? "",
    }));
  const flush = () => new Promise(resolve => setTimeout(resolve, 10));
  const dispose = () => {
    stop.abort();
    life.end();
    dom.dispose?.();
  };
  return { el, language, authors, errors, flush, dispose };
}

const NOTE = "file:harbour01" as Key<"file">;
const testFlag = setting({
  id: "own-name.flag",
  feature: "own-name.flag", agent: "asks",
  type: flag(),
  normal: false,
  for: "person",
  level: "main",
  at: "general/everyday",
  order: 1,
  name: { zh: "测试开关", en: "Test flag" },
  what: { zh: "测试用设置。", en: "Test setting." },
  says: { on: { zh: "开", en: "On" }, off: { zh: "关", en: "Off" } },
});
const testSettingModule = contract({
  id: "own-name",
  version: "0.1.0-dev.24",
  name: { zh: "测试", en: "Test" },
  settings: [testFlag],
});

test("solo two-kernel unsigned: another device's comment reads Me, on another device and never a 32-char ID, without granting edit rights", async t => {
  const a = await openPeer(t, { name: "Mac", workspace: "solo", unsigned: true });
  const b = await openPeer(t, { name: "Laptop", workspace: "solo", unsigned: true });
  assert.notEqual(a.person, b.person);

  const { thread, comment: first } = (await a.orbit.me.call(createComment, { on: { item: NOTE }, text: "Is the tide high?" })).out;
  await syncPeers(a, b);
  const { comment: second } = (await b.orbit.me.call(replyTo, { thread, text: "Yes, at noon." })).out;
  await syncPeers(a, b);

  const view = mountThreadWindow(a, thread, "en");
  t.after(() => view.dispose());
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(view.errors, []);
  const rowsEn = view.authors();
  assert.equal(rowsEn.length, 2, view.el.innerHTML);
  assert.ok(!rowsEn.some(row => row.text.includes(a.person) || row.text.includes(b.person) || row.text.includes(b.host.id)), JSON.stringify(rowsEn));
  assert.equal(rowsEn.find(row => row.id === first)?.who.includes("Me"), true, JSON.stringify(rowsEn));
  assert.equal(rowsEn.find(row => row.id === second)?.who.includes("Me, on another device"), true, JSON.stringify(rowsEn));
  assert.equal(rowsEn.find(row => row.id === second)?.kind, "me");

  view.language.value = "zh";
  await view.flush();
  const rowsZh = view.authors();
  assert.equal(rowsZh.find(row => row.id === first)?.who.includes("我"), true, JSON.stringify(rowsZh));
  assert.equal(rowsZh.find(row => row.id === second)?.who.includes("我（另一台设备）"), true, JSON.stringify(rowsZh));

  const secondRow = a.orbit.me.get(comments, second)!;
  assert.equal(a.identity.author(secondRow.$.made), null);
  assert.equal(checkDeleteRight(secondRow, a.orbit.me.by, creditFor(a.orbit.me.by, a.host.id, a.identity)), "not-yours");
});

test("solo two-kernel signed: another device shows its device name before trust, updates to Me after trust, and rights stay gated by trust", async t => {
  const a = await openPeer(t, { name: "Mac", workspace: "solo" });
  const b = await openPeer(t, { name: "iPad", form: "tablet", workspace: "solo" });
  assert.notEqual(a.person, b.person);

  const { thread } = (await a.orbit.me.call(createComment, { on: { item: NOTE }, text: "From Mac" })).out;
  await syncPeers(a, b);
  const { comment: fromPad } = (await b.orbit.me.call(replyTo, { thread, text: "From iPad" })).out;
  await syncPeers(a, b);

  const view = mountThreadWindow(a, thread, "en");
  t.after(() => view.dispose());
  await new Promise(resolve => setTimeout(resolve, 10));
  const beforeEn = view.authors().find(row => row.id === fromPad)!;
  assert.equal(beforeEn.who.includes("Me, on iPad"), true, JSON.stringify(beforeEn));
  assert.equal(beforeEn.kind, "me");
  assert.ok(!beforeEn.text.includes(b.person) && !beforeEn.text.includes(b.host.id) && !beforeEn.text.includes(b.host.key!));

  view.language.value = "zh";
  await view.flush();
  const beforeZh = view.authors().find(row => row.id === fromPad)!;
  assert.equal(beforeZh.who.includes("我（iPad）"), true, JSON.stringify(beforeZh));

  const padRow = a.orbit.me.get(comments, fromPad)!;
  assert.equal(a.identity.author(padRow.$.made), null);

  await a.orbit.me.call(trustDevice, { key: b.host.key! }, { press: a.orbit.press() });
  await a.rest();

  view.language.value = "en";
  await view.flush();
  const afterEn = view.authors().find(row => row.id === fromPad)!;
  assert.equal(afterEn.who.includes("Me"), true, JSON.stringify(afterEn));
  assert.equal(afterEn.who.includes("on iPad"), false, JSON.stringify(afterEn));
  assert.equal(a.identity.author(padRow.$.made), a.person);
});

test("team two-kernel: unknown person reads Somebody not known yet and never leaks person ID or unconfirmed device name; confirmed colleague shows their name", async t => {
  const a = await openPeer(t, { name: "Mac", called: "Ada", workspace: "team" });
  const b = await openPeer(t, { name: "iPad", called: "Lin", form: "tablet", workspace: "team" });

  const { thread } = (await a.orbit.me.call(createComment, { on: { item: NOTE }, text: "Team note" })).out;
  await syncPeers(a, b);
  const { comment: fromLin } = (await b.orbit.me.call(replyTo, { thread, text: "Colleague reply" })).out;
  const { comment: fromLinAgent } = (await b.orbit.as({ person: b.person, agent: { id: "agent-deadbeef0123456789abcdef01234567" } }, "agent").call(replyTo, { thread, text: "Agent note" })).out;
  await syncPeers(a, b);

  const view = mountThreadWindow(a, thread, "en");
  t.after(() => view.dispose());
  await new Promise(resolve => setTimeout(resolve, 10));
  const beforeEn = view.authors();
  const unknownEn = beforeEn.find(row => row.id === fromLin)!;
  assert.equal(unknownEn.who.includes("Somebody not known yet"), true, JSON.stringify(unknownEn));
  assert.equal(unknownEn.kind, "person");
  assert.ok(!unknownEn.text.includes(b.person) && !unknownEn.text.includes("iPad") && !unknownEn.text.includes("Lin"));

  const agentEn = beforeEn.find(row => row.id === fromLinAgent)!;
  assert.equal(agentEn.kind, "agent");
  assert.ok(!agentEn.text.includes("agent-deadbeef0123456789abcdef01234567") && !agentEn.text.includes(b.person), JSON.stringify(agentEn));
  assert.ok(agentEn.who.includes("Agent") && agentEn.who.includes("Somebody not known yet"), JSON.stringify(agentEn));

  view.language.value = "zh";
  await view.flush();
  const beforeZh = view.authors();
  assert.equal(beforeZh.find(row => row.id === fromLin)!.who.includes("尚未识别的人"), true, JSON.stringify(beforeZh));
  assert.equal(beforeZh.find(row => row.id === fromLinAgent)!.who.includes("尚未识别的人"), true, JSON.stringify(beforeZh));
  assert.ok(!beforeZh.find(row => row.id === fromLinAgent)!.who.includes("智能体"));

  await a.orbit.me.call(trustDevice, { key: b.host.key!, person: b.person }, { press: a.orbit.press() });
  await a.rest();

  view.language.value = "en";
  await view.flush();
  const afterEn = view.authors();
  assert.equal(afterEn.find(row => row.id === fromLin)!.who.includes("Lin"), true, JSON.stringify(afterEn));
  assert.equal(afterEn.find(row => row.id === fromLinAgent)!.who.includes("Lin"), true, JSON.stringify(afterEn));
});

test("non-comment surfaces (tasks, version stamps, board, settings, identity rows) never show 32-char person, device or agent IDs", async t => {
  const soloA = await openPeer(t, { name: "Mac", workspace: "solo", unsigned: true, full: true });
  const soloB = await openPeer(t, { name: "Laptop", workspace: "solo", unsigned: true, full: true });
  await soloA.orbit.part("task").start();
  await soloB.orbit.part("task").start();
  await soloA.orbit.part("board").start();

  const { tasks: [taskKey] } = (await soloA.orbit.me.call(createTask, { title: "Check harbour" })).out;
  await syncPeers(soloA, soloB);
  const revA = soloA.orbit.me.get(tasks, taskKey!)!.$.revision;
  const revB = soloB.orbit.me.get(tasks, taskKey!)!.$.revision;
  await soloA.orbit.me.call(updateTask, { tasks: [taskKey!], set: { title: "Check harbour north" } }, { expect: revA });
  await soloB.orbit.me.call(updateTask, { tasks: [taskKey!], set: { title: "Check harbour south" } }, { expect: revB });
  await syncPeers(soloA, soloB);

  const conflictStamp = soloA.orbit.me.wrote(tasks, taskKey!, "title");
  assert.ok(conflictStamp);
  const versionNamed = nameAuthor(conflictStamp, { me: soloA.person, workspace: "solo", device: soloA.host.id, identity: soloA.identity });
  assert.ok(versionNamed.name[1] === "Me" || versionNamed.name[1] === "Me, on another device");
  const openRivals = soloA.orbit.me.get(tasks, taskKey!)!.$.open;
  let otherValueCount = 0;
  for (const rival of openRivals) {
    if (rival.is !== "other-value") continue;
    otherValueCount += 1;
    const rivalNamed = nameAuthor(rival.wrote, { me: soloA.person, workspace: "solo", device: soloA.host.id, identity: soloA.identity });
    assert.ok(rivalNamed.name[1] === "Me" || rivalNamed.name[1] === "Me, on another device", JSON.stringify(rivalNamed));
    assert.ok(!rivalNamed.name[0].includes(soloB.person) && !rivalNamed.name[1].includes(soloB.person));
    assert.ok(!rivalNamed.name[0].includes(soloB.host.id) && !rivalNamed.name[1].includes(soloB.host.id));
  }
  assert.ok(otherValueCount > 0, JSON.stringify(openRivals));

  let taskItemRef: { readonly code?: ItemCode | undefined; load(): Promise<ItemCode> } | undefined;
  soloA.orbit.me.items(detailItems, all => { taskItemRef = all.find(one => one.data.kind === "task"); });
  await soloA.rest();
  const taskCode = taskItemRef?.code ?? (taskItemRef ? await taskItemRef.load() : undefined);
  assert.ok(taskCode);
  const { tasks: [delKey] } = (await soloA.orbit.me.call(createTask, { title: "Temp task" })).out;
  await syncPeers(soloA, soloB);
  const delRev = soloB.orbit.me.get(tasks, delKey!)!.$.revision;
  await soloB.orbit.me.call(deleteTask, { tasks: [delKey!] }, { expect: [delRev], press: soloB.orbit.press() });
  await syncPeers(soloA, soloB);
  let deletedNow: unknown;
  const stopWatch = taskCode.watch(delKey!, soloA.orbit.me, now => { deletedNow = now; });
  await soloA.rest();
  stopWatch();
  const deletedJson = JSON.stringify(deletedNow);
  assert.ok(deletedJson.includes("Me, on another device"), deletedJson);
  assert.ok(!deletedJson.includes(soloB.person) && !deletedJson.includes(soloB.host.id), deletedJson);

  const fakeExplain = {
    value: false,
    from: "team" as const,
    locked: true,
    wrote: { act: "a.1", at: Date.parse("2026-12-29T00:00:00Z"), device: soloB.host.id, by: { kind: "person" as const, id: soloB.person, name: soloB.person } },
  };
  const lockText = lockWords(fakeExplain);
  const foreignText = foreignEditWords(testFlag as never, fakeExplain);
  assert.ok(lockText && !lockText[0].includes(soloB.person) && !lockText[1].includes(soloB.person));
  assert.ok(!foreignText[0].includes(soloB.person) && !foreignText[1].includes(soloB.person));

  await soloB.orbit.me.call(updateSettings, { set: { "own-name.flag": true }, for: "person" });
  await syncPeers(soloA, soloB);
  const explainedRow = explained<boolean>(soloA.orbit.me, testFlag as never, false, soloA.identity);
  assert.equal(explainedRow.wrote?.by.name, "Me, on another device");
  const realForeignText = foreignEditWords(testFlag as never, explainedRow);
  assert.ok(realForeignText[1].includes("Me, on another device") && !realForeignText[1].includes(soloB.person), realForeignText[1]);

  const teamA = await openPeer(t, { name: "Mac", called: "Ada", workspace: "team", full: true });
  const teamB = await openPeer(t, { name: "iPad", called: "Lin", form: "tablet", workspace: "team", full: true });
  await teamA.orbit.part("task").start();
  await teamA.orbit.part("board").start();
  await teamB.orbit.part("task").start();

  const opaqueAgent = "agent-0123456789abcdef0123456789abcdef";
  await teamB.orbit.me.call(createTask, {
    title: "Team task",
    assignees: [{ to: "person", person: teamB.person }, { to: "agent", person: teamB.person, agent: opaqueAgent }],
  });
  await syncPeers(teamA, teamB);

  let teamTaskRef: { readonly code?: ItemCode | undefined; load(): Promise<ItemCode> } | undefined;
  teamA.orbit.me.items(detailItems, all => { teamTaskRef = all.find(one => one.data.kind === "task"); });
  await teamA.rest();
  const teamTaskCode = teamTaskRef?.code ?? (teamTaskRef ? await teamTaskRef.load() : undefined);
  assert.ok(teamTaskCode);
  assert.equal(teamTaskCode.nameOf("person", teamB.person, teamA.orbit.me), "Somebody not known yet");
  assert.equal(teamTaskCode.nameOf("assignees", { to: "agent", person: teamB.person, agent: opaqueAgent }, teamA.orbit.me), "Somebody not known yet’s Agent");

  const boardBefore = (await teamA.orbit.me.call(listBoard, { start: "all" })).out;
  const boardBeforeJson = JSON.stringify(boardBefore);
  assert.ok(!boardBeforeJson.includes(teamB.host.key!));

  await teamA.orbit.me.call(trustDevice, { key: teamB.host.key!, person: teamB.person }, { press: teamA.orbit.press() });
  await teamA.rest();
  assert.equal(teamTaskCode.nameOf("person", teamB.person, teamA.orbit.me), "Lin");
  assert.equal(teamTaskCode.nameOf("assignees", { to: "agent", person: teamB.person, agent: opaqueAgent }, teamA.orbit.me), "Lin’s Agent");

  const cardlessKey = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk012345";
  const builtRows = identityRows(
    new Map([[cardlessKey, { source: cardlessKey, self: false, answer: null, whose: null, gone: false, card: null, said: null, kept: null, conflict: null, $: { made: { act: "a.1", n: 1, device: cardlessKey }, last: { act: "a.1", n: 1, device: cardlessKey }, revision: "r1", open: [], private: false } } as never]]),
    { key: "k1", device: "k1", person: teamA.person },
    { name: "Mac", form: "computer", called: "Ada" },
    [],
  );
  assert.equal(builtRows.some(r => r.name.includes(cardlessKey)), false, JSON.stringify(builtRows));
});

test("talk-32: wired comment window names a colleague's agent from identity.byline() alone, never reader's @ trigger or raw person ID", async t => {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = { get: (n: string) => registry.get(n), define: (n: string, c: unknown) => { registry.set(n, c); } };
  }
  const frames = new Map<number, (ts: number) => void>();
  let frameSeq = 0;
  mutable["requestAnimationFrame"] = (fn: (ts: number) => void) => {
    const id = ++frameSeq;
    frames.set(id, fn);
    queueMicrotask(() => { const cb = frames.get(id); if (cb) { frames.delete(id); cb(0); } });
    return id;
  };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const clock = fakeClock();
  const keep = fakeKeep();
  const language = signal<"zh" | "en">("en");
  const errors: unknown[] = [];
  const aroundLife = { win: signal(win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(aroundLife);
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    keys: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...aroundLife, host, view: life };
  const fakeFields: FieldsService = (() => ({
    composer: (parent: HTMLElement) => {
      const box = parent.ownerDocument.createElement("div");
      parent.appendChild(box);
      return { field: { focus: () => {} }, state: "empty", unload: () => box.remove() };
    },
    show: (parent: HTMLElement, opts: { readonly text: string }) => {
      const box = parent.ownerDocument.createElement("div");
      box.textContent = opts.text;
      parent.appendChild(box);
      return { unload: () => box.remove(), async update() {} };
    },
  })) as never;

  const regContract = contract({ id: "fake-reg", gives: [give(fileRegister, { id: "fake.reg", feature: "document.files", data: {} })] });
  const fakeReg: FileRegister = {
    privacy: () => "shared",
    keyOf: path => path === "Harbour.md" ? NOTE : undefined,
    about: key => key === NOTE
      ? { is: "here", path: "Harbour.md", key: NOTE, keys: [NOTE], file: { path: "Harbour.md", size: 0, mtime: 0 } as never }
      : { is: "unknown", key },
    canonical: key => key as Key<"file">,
    keysOf: key => [key as Key<"file">],
    same: (a, b) => a === b,
    watch: () => () => {},
  };
  const triggerContract = contract({
    id: "fake-mention",
    gives: [give(triggers, { id: "fake.at", feature: "mention.at", data: { opens: "@", title: { zh: "@", en: "@" } } })],
  });
  const localTrigger = {
    find: () => [
      { name: "Bob’s helper", id: "alphaino" },
      { name: "Bob’s scout", id: "scout-x" },
    ],
    text: (row: { name: string }) => "@" + row.name,
    value: (row: { id: string }) => JSON.stringify({ target: { to: "agent", agent: row.id } }),
  };

  const bobDisk = new Disk(), bobLocal = new Disk(), bobSecrets = projection();
  const bobHost = await thisDeviceOf(bobSecrets);
  const bobPerson = (await personOf(bobSecrets, "Bob", "en")).id;
  const bobKeys = bobHost.key ? logKeys(bobHost, bobPerson) : undefined;
  const rng = random(++seq * 7919);
  let bobOrbitRef: Orbit | undefined;
  const front: Screens = {
    host,
    here: ground,
    note: signal(null),
    lines: () => [],
    stay: (sig: AbortSignal) => bobOrbitRef!.stay(bobOrbitRef!.me, sig),
    pressed: () => bobOrbitRef!.press(),
    open: async () => {},
    notes: {
      text: async () => "",
      picked: () => null,
      show: async () => {},
    },
  } as never;
  const bobOrbit = await Orbit.open(
    {
      disk: bobDisk,
      local: bobLocal,
      clock: new Time(),
      device: { id: bobHost.id },
      ...(bobKeys && { keys: bobKeys }),
      hash: async text => hash(text),
      random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[rng(36)]).join(""),
    },
    [
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
      { of: regContract, load: async () => ({ default: implement(regContract, () => ({ gives: { "fake.reg": fakeReg } })) }) },
      { of: triggerContract, load: async () => ({ default: implement(triggerContract, () => ({ gives: { "fake.at": localTrigger as never } })) }) },
      { of: commentModule, load: async () => ({ default: wireModule.wireCommentModule }) },
    ],
    {
      workspace: { kind: "team", name: "Harbour" },
      language: "en",
      person: bobPerson,
      services: [
        offer(thisDevice, bobHost),
        offer(identitySeed, { name: "Bob Mac", form: "computer", called: "Bob" }),
        offer(screens, front),
        offer(fields, fakeFields),
      ],
    },
  );
  bobOrbitRef = bobOrbit;
  t.after(async () => { assert.deepEqual(bobOrbit.problems, []); await bobOrbit.close(); });
  await bobOrbit.caughtUp();
  let stopBobIdentity: (() => void) | undefined;
  const bobIdentity = await new Promise<IdentityReads>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("identity did not start")), 2000);
    timer.unref();
    stopBobIdentity = bobOrbit.me.items(identityReads, ([item]) => { if (item?.code) { clearTimeout(timer); resolve(item.code); } });
  });
  stopBobIdentity?.();
  const bobRest = async () => { for (let n = 0; n < 4; n += 1) { await bobOrbit.still(); await new Promise(r => setTimeout(r, 2)); } };
  await bobRest();
  const bob: KernelPeer = { name: "Bob Mac", disk: bobDisk, local: bobLocal, host: bobHost, orbit: bobOrbit, identity: bobIdentity, person: bobPerson, rest: bobRest };

  const alice = await openPeer(t, { name: "Alice Mac", called: "Alice", workspace: "team" });
  await bob.orbit.me.call(updateAgent, { agent: "alphaino", name: "Bob’s helper" }, { press: bob.orbit.press() });
  await bob.orbit.me.call(updateAgent, { agent: "scout-x", name: "Bob’s scout" }, { press: bob.orbit.press() });
  await alice.orbit.me.call(updateAgent, { agent: "alphaino", name: "Alice’s helper", answers: true }, { press: alice.orbit.press() });
  await syncPeers(bob, alice);
  await bob.orbit.me.call(trustDevice, { key: alice.host.key!, person: alice.person }, { press: bob.orbit.press() });
  await bob.rest();

  const { thread, comment: humanId } = (await alice.orbit.me.call(createComment, { on: { item: NOTE }, text: "Alice human question" })).out;
  const { comment: namedAgentId } = (await alice.orbit.as({ person: alice.person, agent: { id: "alphaino" } }, "agent").call(replyTo, { thread, text: "Alice named agent answer" })).out;
  const { comment: unlistedAgentId } = (await alice.orbit.as({ person: alice.person, agent: { id: "scout-x" } }, "agent").call(replyTo, { thread, text: "Alice unlisted agent answer" })).out;
  await syncPeers(bob, alice);

  await bob.orbit.part("comment").start();
  let windowDraw: Draw | undefined;
  let loadDraw: Promise<Draw> | undefined;
  const stopDialogs = bob.orbit.me.items(dialogs, items => {
    const found = items.find(one => one.id === "comment.window");
    if (found?.code) windowDraw = found.code;
    else if (found) loadDraw ??= found.load();
  });
  await bob.rest();
  stopDialogs();
  windowDraw ??= loadDraw ? await loadDraw : undefined;
  assert.ok(windowDraw, "wired comment.window dialog should be registered");

  const el = dom.document.createElement("div") as unknown as HTMLElement;
  dom.document.body.appendChild(el as unknown as Node);
  const stop = new AbortController();
  t.after(() => { stop.abort(); life.end(); el.remove(); dom.dispose?.(); });
  const stay = bob.orbit.stay(bob.orbit.me, stop.signal);
  windowDraw!(
    { el, signal: stop.signal, input: { thread }, title: () => {}, close: () => {}, pressed: () => undefined, host } as never,
    stay,
  );
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(errors, []);

  const readAuthors = () =>
    [...el.querySelectorAll("[data-entry]")].map(entry => ({
      id: entry.getAttribute("data-entry") ?? "",
      who: entry.querySelector(".orbit-thread-who")?.textContent?.trim() ?? "",
      kind: entry.getAttribute("data-author") ?? "",
      text: entry.textContent ?? "",
    }));

  const enRows = readAuthors();
  const humanEn = enRows.find(r => r.id === humanId)!;
  const namedAgentEn = enRows.find(r => r.id === namedAgentId)!;
  const unlistedAgentEn = enRows.find(r => r.id === unlistedAgentId)!;
  assert.ok(humanEn.who.includes("Alice") && !humanEn.text.includes(alice.person), JSON.stringify(humanEn));
  assert.ok(namedAgentEn.who.includes("Alice’s helper") && !namedAgentEn.who.includes("Alice’s Alice"), JSON.stringify(namedAgentEn));
  assert.equal(namedAgentEn.who.includes("Bob’s helper"), false, JSON.stringify(namedAgentEn));
  assert.equal(namedAgentEn.text.includes(alice.person), false, JSON.stringify(namedAgentEn));
  assert.ok(unlistedAgentEn.who.includes("Alice") && unlistedAgentEn.who.includes("Agent"), JSON.stringify(unlistedAgentEn));
  assert.equal(unlistedAgentEn.who.includes("Bob’s scout"), false, JSON.stringify(unlistedAgentEn));
  assert.equal(unlistedAgentEn.text.includes("scout-x"), false, JSON.stringify(unlistedAgentEn));

  language.value = "zh";
  await new Promise(r => setTimeout(r, 20));
  const zhRows = readAuthors();
  const namedAgentZh = zhRows.find(r => r.id === namedAgentId)!;
  assert.ok(namedAgentZh.who.includes("Alice’s helper") && !namedAgentZh.who.includes("Alice的 Alice"), JSON.stringify(namedAgentZh));
  assert.equal(zhRows.find(r => r.id === unlistedAgentId)!.who.includes("Bob’s scout"), false, JSON.stringify(zhRows));

  const sameIdAsName = nameAuthor(
    { by: { person: "Alice", agent: { id: "alphaino" } }, device: alice.host.id },
    {
      me: "Bob",
      workspace: "team",
      device: bob.host.id,
      identity: {
        byline: () => ({ you: false, name: "Alice", person: "Alice", agent: { name: "Alice’s helper", model: null, mine: false }, sure: "known" }),
      },
    },
  );
  assert.deepEqual(sameIdAsName.name, ["Alice’s helper", "Alice’s helper"]);
  assert.deepEqual(sameIdAsName.behalf, ["Alice", "Alice"]);
  assert.deepEqual(authorLabel(sameIdAsName), ["Alice’s helper", "Alice’s helper"]);
  assert.equal("agentNameFrom" in wireModule, false, "agentNameFrom must be removed from comment/wire.ts");
});
