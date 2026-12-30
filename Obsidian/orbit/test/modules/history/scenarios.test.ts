import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, type TestContext } from "node:test";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import {
  getAuthors, getVersion, historyModule, historyView, keepLook, listVersions, noteVersions, openHistory, restoreVersion, versionMarks,
  type VersionMark,
} from "../../../src/contracts/history.ts";
import { tasks } from "../../../src/contracts/task.ts";
import {
  contract, files, give, implement, offer, operation, pages, Refusal, shape, text, writes,
  type FileInfo, type Files, type Module, type Setup,
} from "../../../src/kernel/index.ts";
import { diffPassages, highlightChange, locateChangeInNow } from "../../../src/modules/history/place.ts";
import { textVersionOf } from "../../../src/modules/history/texts.ts";
import { createNoteVersions } from "../../../src/platform/history/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { lab } from "../../platform/desktop/git/lab.ts";

class RealWorld extends World {
  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    let result: { value: T } | { error: unknown } | undefined;
    work.then(value => { result = { value }; }, (error: unknown) => { result = { error }; });
    for (let i = 0; !result && i < 300_000; i++) {
      await super.run(this.now + 1);
      if (!result) await new Promise(done => setTimeout(done, 2));
    }
    if (!result) throw new Error("the work did not end in time");
    if ("error" in result) throw result.error;
    return result.value;
  }
  async breathe(): Promise<void> {
    await super.run(this.now + 1);
    await new Promise(done => setTimeout(done, 5));
  }
}

const run = promisify(execFile);
const day = (days: number, hour = 9) => Math.floor(Date.UTC(2026, 11, 20 + days, hour) / 1000);

async function commitAt(disk: Awaited<ReturnType<typeof lab>>, message: string, author: string, epochSeconds: number) {
  await disk.git("add", "-A");
  const date = epochSeconds + " +0000";
  await run("git", ["commit", "-qm", message, "--author", author + " <author@example.invalid>"], {
    cwd: disk.root, env: { ...disk.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, timeout: 15_000,
  });
  return disk.git("rev-parse", "HEAD");
}

function fakeObsidian() {
  const snapshots = new Map<string, { path: string; ts: number; data: string }[]>();
  const synced = new Map<string, { uid: number; ts: number; path: string }[]>();
  const texts = new Map<number, string>();
  const app = {
    internalPlugins: {
      getEnabledPluginById: (id: string) => id === "file-recovery" ? {
        db: { transaction: () => ({ store: { index: () => ({ getAll: async (path: string) => snapshots.get(path) ?? [] }) } }) },
      } : id === "sync" ? {
        getRemoteVaultId: () => "remote-vault",
        getHistory: async (path: string) => ({ items: synced.get(path) ?? [], more: false }),
        getContentForVersion: async (uid: number) => new TextEncoder().encode(texts.get(uid) ?? "").buffer,
      } : null,
    },
  };
  return {
    app,
    snapshot(path: string, ts: number, data: string) { snapshots.set(path, [...(snapshots.get(path) ?? []), { path, ts, data }]); },
    sync(path: string, uid: number, ts: number, text: string) {
      synced.set(path, [...(synced.get(path) ?? []), { uid, ts, path }]);
      texts.set(uid, text);
    },
  };
}

async function startHistory(t: TestContext, options: {
  readonly root: string;
  readonly obsidian: ReturnType<typeof fakeObsidian>;
  readonly files: Readonly<Record<string, string>>;
  readonly extra?: readonly Module[];
}) {
  const world = new RealWorld();
  const opened: { readonly view: string; readonly input: unknown }[] = [];
  const versions = createNoteVersions({ app: options.obsidian.app, desktop: true, root: options.root, versions: () => undefined, now: () => Date.now() });
  const mods: Module[] = [
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: historyModule, load: () => import("../../../src/modules/history/index.ts") },
    ...(options.extra ?? []),
  ];
  let engine!: MemoryPages;
  class HistoryDevice extends Device {
    override setup(): Setup {
      engine = new MemoryPages({ clock: this.clock, restMs: 10 });
      for (const [path, body] of Object.entries(options.files)) engine.seed(path, body);
      const vault: Files = {
        all: () => [...engine.files.entries()].map(([path, raw]): FileInfo => ({ path, bytes: raw.length, changed: 1, folder: false })),
        get: path => {
          const raw = engine.files.get(path);
          return raw === undefined ? undefined : { path, bytes: raw.length, changed: 1, folder: false };
        },
        read: async path => {
          const raw = engine.files.get(path);
          if (raw === undefined) throw new Error("ENOENT");
          return raw;
        },
        bytes: async path => new TextEncoder().encode(engine.files.get(path) ?? ""),
        write: async (path, seen, text) => {
          if (seen !== null || engine.files.has(path)) return false;
          engine.files.set(path, text);
          return true;
        },
        move: async () => false,
        trash: async () => {},
      };
      const fakeScreens = {
        here: { host: { life: { ended: true } } },
        notes: { text: async (path: string) => engine.files.get(path) ?? null },
        async open(what: { readonly id: string }, input?: unknown) { opened.push({ view: what.id, input }); },
      } as unknown as Screens;
      const base = super.setup();
      return {
        ...base,
        workspace: { kind: "solo", name: "" },
        services: [
          ...base.services!,
          offer(files, { for: () => vault }),
          offer(pages, engine.service),
          offer(screens, fakeScreens),
          offer(noteVersions, versions.provider),
        ],
      };
    }
  }
  const device = new HistoryDevice(world, mods, "ada");
  const orbit = await device.open();
  for (const mod of mods) await world.finish(orbit.part(mod.of.id).start());
  await world.finish(orbit.still());
  t.after(async () => { await device.close(); await versions.dispose(); });
  return { world, orbit, engine, opened };
}

test("a note edited in Git, synced and snapshotted lists as one timeline newest first, and a late commit is new since the last look", {
  tags: ["history.note-timeline", "history.git-source", "history.sync-and-recovery-source", "history.since-last-look"],
}, async t => {
  const disk = await lab(t), path = "Projects/Plan.md";
  const v1 = "# Plan\n\nAlpha line.\n", v2 = "# Plan\n\nAlpha line.\nGamma line.\n", v3 = "# Plan\n\nAlpha line.\nGamma line.\nSynced line.\n";
  await disk.write(path, v1);
  const c1 = await commitAt(disk, "first draft", "Ada", day(1));
  await disk.write(path, v2);
  const c2 = await commitAt(disk, "second draft", "Ada", day(2));
  const obsidian = fakeObsidian();
  obsidian.snapshot(path, day(2, 12) * 1000, v2 + "Recovered line.\n");
  obsidian.sync(path, 7, day(3) * 1000, v3);

  const h = await startHistory(t, { root: disk.root, obsidian, files: { [path]: v2 + "Uncommitted line.\n" } });
  const me = h.orbit.me;
  const first = (await h.world.finish(me.call(listVersions, { path }))).out;
  assert.deepEqual(first.versions.map(version => version.source), ["obsidian-sync", "recovery", "git", "git"]);
  assert.equal(first.versions[0]!.id, "obsidian-sync:7");
  assert.ok(first.versions[1]!.id.startsWith("recovery:"));
  assert.deepEqual(first.versions.slice(2).map(version => version.id), ["git:" + c2, "git:" + c1]);
  const times = first.versions.map(version => Date.parse(version.at));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  assert.deepEqual(first.sources.map(entry => entry.source + ":" + entry.state).sort(), ["git:ready", "kept:off", "obsidian-sync:ready", "recovery:ready"]);
  assert.ok(first.versions.every(version => version.isNew === false));

  const old = (await h.world.finish(me.call(getVersion, { path, version: "git:" + c1 }))).out;
  assert.equal(old.text, v1);
  assert.equal(old.version, textVersionOf(v1));
  const synced = (await h.world.finish(me.call(getVersion, { path, version: "obsidian-sync:7" }))).out;
  assert.equal(synced.text, v3);
  const recovered = (await h.world.finish(me.call(getVersion, { path, version: first.versions[1]!.id }))).out;
  assert.equal(recovered.text, v2 + "Recovered line.\n");

  const authors = (await h.world.finish(me.call(getAuthors, { requests: [{ file: path, version: textVersionOf(v2), from: 1, to: 4 }] }))).out;
  const answer = authors.answers[0]!;
  assert.equal(answer.is, "authors");
  if (answer.is === "authors") {
    assert.deepEqual(answer.lines.map(line => line.line), [1, 2, 3, 4]);
    assert.ok(answer.lines.every(line => line.by?.name === "Ada"));
  }

  await h.world.finish(me.call(keepLook, {
    path,
    marks: [{ source: "git", mark: "git:" + c2 }, { source: "obsidian-sync", mark: "obsidian-sync:7" }, { source: "recovery", mark: first.versions[1]!.id }],
  }, { press: h.orbit.press() }));
  await disk.write(path, "# Plan\n\nAlpha line.\nGamma line.\nLate line.\n");
  const c3 = await commitAt(disk, "late offline edit", "Bob", day(1, 10));
  const second = (await h.world.finish(me.call(listVersions, { path }))).out;
  assert.deepEqual(second.versions.filter(version => version.isNew).map(version => version.id), ["git:" + c3]);
  assert.equal(second.versions.find(version => version.id === "git:" + c3)?.by?.name, "Bob");

  const tool = h.orbit.as({ person: "ada", agent: { id: "helper" } }, "tool");
  const seen = (await h.world.finish(tool.call(listVersions, { path }))).out;
  assert.equal(seen.sources.find(entry => entry.source === "kept")?.state, "person-only");
});

test("an earlier version comes back passage by passage and whole, refuses a note that changed meanwhile, and its change is located in the note of today", {
  tags: ["history.restore", "history.highlight-diff"],
}, async t => {
  const disk = await lab(t), path = "Projects/Plan.md";
  const v1 = "# Plan\n\nAlpha line.\n\nBeta line.\n", v2 = "# Plan\n\nAlpha line.\n\nGamma updated line.\n";
  const now = "# Plan\n\nAdded intro.\n\nAlpha line.\n\nGamma updated line.\n\nTail line.\n";
  await disk.write(path, v1);
  const c1 = await commitAt(disk, "first draft", "Ada", day(1));
  await disk.write(path, v2);
  const c2 = await commitAt(disk, "second draft", "Ada", day(2));
  const h = await startHistory(t, { root: disk.root, obsidian: fakeObsidian(), files: { [path]: now } });
  const me = h.orbit.me;
  const listed = (await h.world.finish(me.call(listVersions, { path }))).out;
  assert.deepEqual(listed.versions.map(version => version.id), ["git:" + c2, "git:" + c1]);
  const earlier = (await h.world.finish(me.call(getVersion, { path, version: "git:" + c1 }))).out;
  assert.equal(earlier.text, v1);

  const [passage] = diffPassages(earlier.text, v2);
  assert.ok(passage);
  const located = locateChangeInNow(earlier.text, v2, now, passage);
  assert.equal(located.is, "here");
  if (located.is !== "here") return;
  assert.equal(now.slice(located.span.from, located.span.to).trim(), "Gamma updated line.");
  const shown: { path: string; span: { from: number; to: number } | undefined; verified: boolean }[] = [];
  const highlighted = await highlightChange({
    async show(where, place, how) {
      const span = place && "from" in place && "to" in place ? place : place && "span" in place ? place.span : undefined;
      const check = typeof how === "function" ? how : how?.current;
      shown.push({ path: where, span, verified: check ? check(now) : false });
    },
  }, path, now, located);
  assert.equal(highlighted.highlighted, true);
  assert.deepEqual(shown, [{ path, span: located.span, verified: true }]);

  const nowFrom = now.indexOf("Gamma updated line."), thenFrom = v1.indexOf("Beta line.");
  const afterPassage = now.replace("Gamma updated line.", "Beta line.");
  const restored = (await h.world.finish(me.call(restoreVersion, {
    path,
    version: "git:" + c1,
    since: textVersionOf(now),
    passage: {
      now: { from: nowFrom, to: nowFrom + "Gamma updated line.".length },
      then: { from: thenFrom, to: thenFrom + "Beta line.".length },
    },
  }))).out;
  assert.equal(restored.version, textVersionOf(afterPassage));
  assert.equal(h.engine.files.get(path), afterPassage);

  await assert.rejects(h.world.finish(me.call(restoreVersion, { path, version: "git:" + c1, since: textVersionOf(now) })),
    (error: unknown) => error instanceof Refusal && error.code === "changed");
  assert.equal(h.engine.files.get(path), afterPassage);

  const whole = (await h.world.finish(me.call(restoreVersion, { path, version: "git:" + c1, since: textVersionOf(afterPassage) }))).out;
  assert.ok(whole.version.startsWith(textVersionOf(v1)), whole.version);
  assert.equal(h.engine.files.get(path), v1);
});

test("the timeline shows the mark its provider gives for the selected version and offers the task history of a task note, not of a task line", {
  tags: ["history.note-timeline"],
}, async t => {
  const disk = await lab(t), path = "Projects/Plan.md";
  const v1 = "# Plan\n\nAlpha line.\n", v2 = "# Plan\n\nAlpha line.\nBeta line.\n";
  await disk.write(path, v1);
  const c1 = await commitAt(disk, "first draft", "Ada", day(1));
  await disk.write(path, v2);
  await commitAt(disk, "second draft", "Ada", day(2));

  const mark: VersionMark = {
    version: textVersionOf(v1),
    at: "2026-12-21T09:01:00.000Z",
    icon: "message-circle",
    words: { zh: "核对这一段的数字", en: "Check the numbers in this passage" },
    opens: { by: openHistory, input: { path } },
  };
  const comments = contract({
    id: "comment", name: { zh: "评论", en: "Comments" }, what: { zh: "写在一个版本上的评论。", en: "Comments written on a version." },
    points: [versionMarks],
    gives: [give(versionMarks, { id: "comment.version-marks", feature: "history.comment-versions", data: {} })],
  });
  const commentMarks: Module = {
    of: comments,
    load: async () => ({ default: implement(comments, () => ({
      gives: { "comment.version-marks": async (asked: string) => asked === path ? [mark] : [] },
    })) }),
  };
  const seedTask = operation({
    id: "task.seed", feature: "task.record", does: "write", agent: "may",
    name: { zh: "放一条任务记录", en: "Put one task row" },
    what: { zh: "直接在任务集合里放一条记录。", en: "Puts one row into the task collection." },
    says: (_input, language) => language === "zh" ? "放一条任务记录" : "Put one task row",
    input: shape({ key: text(80), title: text(200), home: tasks.fields.home }),
    output: shape({ key: text(80) }),
    writes: [writes(tasks, { create: true })],
  });
  const taskRows = contract({
    id: "task", name: { zh: "任务", en: "Tasks" }, what: { zh: "任务记录。", en: "Task rows." },
    collections: [tasks], operations: { seedTask },
  });
  const taskWriter: Module = {
    of: taskRows,
    load: async () => ({ default: implement(taskRows, () => ({
      operations: {
        seedTask(tx, input) {
          tx.create(tasks, { title: input.title, status: "todo", priority: "none", rank: "a", archived: false, home: input.home ?? null }, { key: input.key as `task:${string}` });
          return { key: input.key };
        },
      },
    })) }),
  };

  const h = await startHistory(t, { root: disk.root, obsidian: fakeObsidian(), files: { [path]: v2 }, extra: [commentMarks, taskWriter] });
  const me = h.orbit.me;
  const { file: key } = (await h.world.finish(me.call(ensureFile, { path }))).out;
  await h.world.finish(me.call(seedTask, { key: "task:linehere", title: "Check the numbers", home: { file: key, as: "line", at: key + "/3", words: "- [ ] Check the numbers" } }));

  const ui = domHost();
  t.after(() => ui.dispose());
  const open = async (el: HTMLElement) => {
    await h.world.finish(me.call(openHistory, { path, version: "git:" + c1 }));
    const input = h.opened.at(-1)!.input;
    assert.equal(h.opened.at(-1)!.view, historyView.id);
    const pages = new Pages(h.orbit, ui.host);
    pages.open(el, historyModule, historyView, { input });
    for (let i = 0; i < 400; i++) {
      await h.world.breathe();
      ui.flushFrames();
      if ((el.textContent ?? "").includes("Ada")) return pages;
      await new Promise(done => setTimeout(done, 25));
    }
    assert.fail("the timeline never listed the versions: " + (el.textContent ?? "").slice(0, 600));
  };
  const first = ui.win.document.createElement("div");
  ui.win.document.body.appendChild(first);
  const pages = await open(first);
  const markedRow = first.querySelector<HTMLElement>(`.orbit-list-line[data-id="git:${c1}"]`);
  assert.ok(markedRow, "the version with a comment mark is listed");
  assert.equal(markedRow.querySelector(".orbit-list-after"), null, "a mark count stands in no row without words");
  assert.doesNotMatch(first.textContent ?? "", /Task history/, "a task line in this note is not the note's task");
  pages.end();

  await h.world.finish(me.call(seedTask, { key: "task:notehere", title: "Ship the plan", home: { file: key, as: "note", at: key, words: "" } }));
  const second = ui.win.document.createElement("div");
  ui.win.document.body.appendChild(second);
  const again = await open(second);
  for (let i = 0; i < 400 && !/Comments written on this version \(1\)/.test(second.textContent ?? ""); i++) {
    await h.world.breathe();
    ui.flushFrames();
    await new Promise(done => setTimeout(done, 25));
  }
  assert.match(second.textContent ?? "", /Task history/);
  assert.match(second.textContent ?? "", /Comments written on this version \(1\)/);
  assert.equal(ui.errors.length, 0, String(ui.errors[0]));
  again.end();
});
