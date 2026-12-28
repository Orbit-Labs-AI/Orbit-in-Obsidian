import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOTIFY_SRC = path.join(OBSIDIAN_ROOT, "orbit-notify/src");

const { addDays, dayKey, dayStart, scoreOf } = require("../stats");
const { StatsEngine, STATS_IDENTITY_WAIT_MS, STATS_PARTIAL_INTERVAL_MS, STATS_READ_IDLE_DEADLINE_MS, STATS_TIMEOUT_CODE } = require(path.join(NOTIFY_SRC, "stats-engine.js"));
const { STATS_CACHE_VERSION, STATS_CACHE_SAVE_DELAY_MS, rulesDigest, legacyRulesDigest, createStatsCache } = require(path.join(NOTIFY_SRC, "stats-cache.js"));
const { createStatsLock, STATS_PREEMPTED_CODE } = require(path.join(NOTIFY_SRC, "stats-lock.js"));
const { createDayIndex } = require(path.join(NOTIFY_SRC, "stats-index.js"));
const records = require(path.join(NOTIFY_SRC, "stats-records.js"));
const { buildStats } = require(path.join(NOTIFY_SRC, "stats-build.js"));

const HOUR_MS = 3600000;
const FIXED_AFTERNOON = new Date(2026, 4, 16, 15, 0, 0).getTime();
const IDENTITY_NOTE = "Comments, decisions and tasks follow once Orbit Identity has started.";
const DAYS_NOTE = "Some days could not be read from Git.";
const READ_FAILED = "Statistics could not be read from Git.";
let shaSerial = 0;
const nextSha = () => (++shaSerial).toString(16).padStart(40, "0");

function fakeGit({ start = FIXED_AFTERNOON } = {}) {
  const commits = [];
  const calls = { head: 0, dayIndex: 0, log: 0, isAncestor: 0, commitBefore: 0, fileEvents: 0, addedFiles: 0, patchLog: 0, patchCommits: 0, blobs: 0, ignored: 0 };
  const git = {
    calls,
    commits,
    ignoredAnswers: [],
    patchDelay: null,
    commit({ at = start, path: page = "Notes/Page.md", login = "alice", text = "Some words here.", message = "Edit", blob = "" } = {}) {
      const sha = nextSha();
      commits.push({
        sha, at, login, email: `1+${login}@users.noreply.github.com`, message,
        files: [{ path: page, oldPath: page, status: "M", oldBlob: "", newBlob: blob, hunks: [{ start: 1, oldStart: 1, removed: [], added: [text] }] }],
      });
      return sha;
    },
    blobSpecs: [],
    headSha() { return commits.at(-1)?.sha || null; },
    async head() { calls.head++; return git.headSha(); },
    async isAncestor(a, b) {
      calls.isAncestor++;
      const ia = commits.findIndex(c => c.sha === a), ib = commits.findIndex(c => c.sha === b);
      return ia >= 0 && ib >= 0 && ia <= ib;
    },
    async log(base, head) {
      calls.log++;
      const ia = commits.findIndex(c => c.sha === base), ib = commits.findIndex(c => c.sha === head);
      return commits.slice(ia + 1, ib + 1).map(c => ({ sha: c.sha, email: c.email, login: c.login, at: c.at, paths: c.files.map(f => ({ status: f.status, path: f.path, oldPath: f.oldPath })) }));
    },
    async dayIndex({ since = 0, until = 0, head }) {
      calls.dayIndex++;
      const ib = commits.findIndex(c => c.sha === head);
      return commits.slice(0, ib + 1).reverse()
        .filter(c => c.at >= since && (!until || c.at <= until) && c.files.some(f => /\.md$/i.test(f.path) && !/^[Cc]ollaboration\//.test(f.path)))
        .map(c => ({ sha: c.sha, at: c.at }));
    },
    async commitBefore(head, atMs) {
      calls.commitBefore++;
      const ib = commits.findIndex(c => c.sha === head);
      return commits.slice(0, ib + 1).reverse().find(c => c.at < atMs)?.sha || null;
    },
    async fileEvents() { calls.fileEvents++; return []; },
    async addedFiles() { calls.addedFiles++; return []; },
    async patchLog({ commits: listed }, onCommit) {
      calls.patchLog++;
      if (git.patchDelay) await git.patchDelay();
      for (const sha of listed) {
        const commit = commits.find(c => c.sha === sha);
        if (!commit || !commit.files.some(f => /\.md$/i.test(f.path) && !/^[Cc]ollaboration\//.test(f.path))) continue;
        calls.patchCommits++;
        await onCommit(structuredClone(commit));
      }
      return { commits: listed.length };
    },
    async blobs(specs) {
      calls.blobs++;
      git.blobSpecs.push(...specs);
      return new Map(specs.map(spec => [spec, { text: "---\norigin: member\n---\nBody\n" }]));
    },
    async ignored() { calls.ignored++; return git.ignoredAnswers.length ? git.ignoredAnswers.shift() : true; },
    gate() {
      const gate = Promise.withResolvers(), reached = Promise.withResolvers();
      return { reached: reached.promise, wait: () => { reached.resolve(); return gate.promise; }, open: gate.resolve };
    },
  };
  return git;
}

function fakeTimers(startMs = FIXED_AFTERNOON) {
  let clock = startMs, serial = 0;
  const pending = new Map();
  return {
    now: () => clock,
    setTimer(callback, ms) { const id = ++serial; pending.set(id, { at: clock + ms, callback }); return id; },
    clearTimer(id) { pending.delete(id); },
    advance(ms) {
      clock += ms;
      for (const [id, timer] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > clock) continue;
        pending.delete(id);
        timer.callback();
      }
    },
    get pending() { return pending.size; },
  };
}

function fakeScheduler() {
  const reached = new Set(), waiters = new Map();
  return {
    reached: name => reached.has(name),
    when(name) {
      if (reached.has(name)) return Promise.resolve(true);
      return new Promise(resolve => { if (!waiters.has(name)) waiters.set(name, []); waiters.get(name).push(resolve); });
    },
    signal(name) {
      reached.add(name);
      for (const resolve of waiters.get(name) || []) resolve(true);
      waiters.delete(name);
    },
  };
}

function vaultFolder({ cacheFolder = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-stats-engine-"));
  if (cacheFolder) fs.mkdirSync(path.join(dir, ".obsidian/plugins/orbit-notify"), { recursive: true });
  return dir;
}

const cacheFileOf = dir => path.join(dir, ".obsidian/plugins/orbit-notify/stats-cache/days-v1.json");

function identityApi({ members = [{ id: "alice", label: "Alice" }], actor = "alice", lists = {}, journal = () => "1" } = {}) {
  const api = {
    version: 1,
    build: "0.1.0-test",
    members,
    getActor: () => actor,
    getMembers: () => api.members.map(member => ({ ...member })),
    journalRevision: () => journal(),
    list: kind => lists[kind] || [],
    team: () => null,
  };
  return api;
}

function makeHost({ dir = vaultFolder(), git = fakeGit(), api = null, timers = fakeTimers(), scheduler = fakeScheduler(), fsModule = fs, logs = [] } = {}) {
  const host = {
    active: true,
    epoch: 0,
    statsVersion: 0,
    api,
    app: {
      vault: {
        configDir: ".obsidian",
        adapter: { getBasePath: () => dir },
        getConfig: key => (key === "userIgnoreFilters" ? host.ignoreFilters : undefined),
        getAbstractFileByPath: () => null,
        getMarkdownFiles: () => [],
        getRoot: () => ({ children: [] }),
      },
      metadataCache: { getFileCache: () => null },
    },
    ignoreFilters: [],
    provider: () => host.api,
    sameIdentity: (actor, target) => target?.getActor?.() === actor,
    gitReader: async () => git,
    releases: async () => [],
    logger: {
      warn: (event, data) => logs.push({ level: "warn", event, data }),
      span: (event, data) => ({ end: extra => logs.push({ level: "perf", event, data: { ...data, ...extra } }) }),
    },
    logs,
  };
  const engine = new StatsEngine(host, { now: timers.now, setTimer: timers.setTimer, clearTimer: timers.clearTimer, scheduler, fs: fsModule, yieldTo: () => Promise.resolve() });
  return { host, engine, git, timers, scheduler, dir, logs };
}

function seed(git, { days = 14, perDay = 2, now = FIXED_AFTERNOON, login = "alice" } = {}) {
  const today = dayKey(now);
  for (let back = days - 1; back >= 0; back--) {
    const day = addDays(today, -back);
    for (let i = 0; i < perDay; i++) git.commit({ at: Math.min(now - 1000, dayStart(day) + (9 + i) * HOUR_MS), path: `Notes/Day ${back}.md`, login });
  }
}

const settle = async (count = 5) => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)); };
const cleanup = dir => fs.rmSync(dir, { recursive: true, force: true });

describe("statistics engine: the day cache", () => {
  it("a roster that is empty while Identity starts neither recounts nor rewrites the day cache", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git);
      const first = makeHost({ dir, git, api: identityApi() });
      await first.engine.load({ days: 7 });
      await first.engine.cache.save();
      first.engine.dispose();
      const saved = JSON.parse(fs.readFileSync(cacheFileOf(dir), "utf8"));
      assert.equal(saved.version, STATS_CACHE_VERSION);

      const starting = identityApi({ members: [] });
      const second = makeHost({ dir, git, api: starting });
      const before = git.calls.patchLog;
      const transient = await second.engine.load({ days: 7 });
      assert.equal(git.calls.patchLog, before, "no day is counted again while the roster is empty");
      assert.ok(transient.totals.total.commits > 0);
      starting.members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }];
      await second.engine.load({ days: 7 });
      assert.equal(git.calls.patchLog, before, "the full roster recounts nothing either");
      await second.engine.cache.save();
      second.engine.dispose();
      assert.equal(JSON.parse(fs.readFileSync(cacheFileOf(dir), "utf8")).rules, saved.rules, "the file's rules never change with the roster");
    } finally { cleanup(dir); }
  });

  it("the rules digest follows the user's ignore filters and the live agent folders, not the source text of Obsidian's isUserIgnored", () => {
    const app = filters => ({ vault: { getConfig: key => (key === "userIgnoreFilters" ? filters : undefined) }, metadataCache: { isUserIgnored: () => false } });
    const a = app([]), b = app([]);
    b.metadataCache.isUserIgnored = function rewritten(path) { return path === "never"; };
    assert.equal(rulesDigest(a), rulesDigest(b));
    assert.notEqual(rulesDigest(a), rulesDigest(app(["Drafts/"])));
    assert.match(rulesDigest(a), /^[0-9a-f]{64}$/);
  });

  it("days counted under rules that changed during the read are never stored as fresh", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 7 });
      const { engine, host } = makeHost({ dir, git, api: null });
      const gate = git.gate();
      git.patchDelay = () => gate.wait();
      const stale = engine.backfill();
      await gate.reached;
      const oldGeneration = engine.cache.current;
      host.ignoreFilters = ["Drafts/"];
      git.patchDelay = null;
      const fresh = engine.load({ days: 7 });
      gate.open();
      await Promise.all([fresh, stale.catch(() => null)]);
      const current = engine.cache.current;
      assert.notEqual(current, oldGeneration, "a rules change starts a new generation");
      assert.equal(current.rules, rulesDigest(host.app));
      for (const [day, record] of current.days) assert.ok(record.key, `${day} carries its key`);
      assert.ok([...current.days.keys()].length > 0);
      assert.ok(![...oldGeneration.days.values()].some(record => [...current.days.values()].includes(record)), "no record of the old generation reaches the new one");
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("unloading while a save is in flight never writes a second, older snapshot", async () => {
    const dir = vaultFolder();
    try {
      let releaseRename = null, syncWrites = 0, renames = 0, renameReached;
      const reachedRename = new Promise(resolve => { renameReached = resolve; });
      const guarded = {
        ...fs,
        writeFileSync: (...args) => { syncWrites++; return fs.writeFileSync(...args); },
        renameSync: (...args) => { renames++; return fs.renameSync(...args); },
        promises: {
          ...fs.promises,
          rename: async (from, to) => { await new Promise(resolve => { releaseRename = resolve; renameReached(); }); renames++; return fs.promises.rename(from, to); },
        },
      };
      const git = fakeGit();
      seed(git, { days: 7 });
      const { engine } = makeHost({ dir, git, api: null, fsModule: guarded });
      await engine.load({ days: 7 });
      const saving = engine.cache.save();
      await reachedRename;
      assert.equal(typeof releaseRename, "function", "the asynchronous write waits on its rename");
      engine.cache.current.dirty = true;
      engine.dispose();
      assert.equal(syncWrites, 0, "dispose does not write while an asynchronous write is pending");
      releaseRename();
      await saving;
      assert.equal(renames, 1);
      assert.ok(fs.existsSync(cacheFileOf(dir)));
    } finally { cleanup(dir); }
  });

  it("a failed rename leaves no temporary file after the next write, and old temporaries are removed", async () => {
    const dir = vaultFolder();
    try {
      fs.mkdirSync(path.dirname(cacheFileOf(dir)), { recursive: true });
      fs.writeFileSync(`${cacheFileOf(dir)}.lmn1-3.tmp`, "{}");
      let failOnce = true;
      const flaky = { ...fs, promises: { ...fs.promises, rename: async (from, to) => { if (failOnce) { failOnce = false; throw Object.assign(new Error("busy"), { code: "EBUSY" }); } return fs.promises.rename(from, to); } } };
      const git = fakeGit();
      seed(git, { days: 7 });
      const { engine, logs } = makeHost({ dir, git, api: null, fsModule: flaky });
      await engine.load({ days: 7 });
      await engine.cache.save();
      assert.ok(logs.some(entry => entry.event === "notify.stats-cache-write-failed"));
      await engine.cache.save();
      const left = fs.readdirSync(path.dirname(cacheFileOf(dir))).filter(name => name.endsWith(".tmp"));
      assert.deepEqual(left, []);
      assert.ok(fs.existsSync(cacheFileOf(dir)));
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a cache path that Git did not ignore at the first check is checked again at the next save", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 7 });
      git.ignoredAnswers = [false, true];
      const { engine, logs } = makeHost({ dir, git, api: null });
      await engine.load({ days: 7 });
      assert.equal(fs.existsSync(cacheFileOf(dir)), false);
      await engine.cache.save();
      assert.ok(fs.existsSync(cacheFileOf(dir)), "the second check lets the cache persist");
      assert.equal(logs.filter(entry => entry.event === "notify.stats-cache-not-ignored").length, 1);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("the day cache written by the installed build is adopted when its rules still hold, and kept unwritten while Identity starts", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 60, perDay: 1 });
      const writer = makeHost({ dir, git, api: identityApi() });
      await writer.engine.load({ days: 30 });
      const days = Object.fromEntries(writer.engine.cache.current.days);
      await writer.engine.cache.save();
      writer.engine.dispose();
      const members = [{ id: "alice", label: "Alice" }];
      const legacyApp = writer.host.app;
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      fs.mkdirSync(path.dirname(cacheFileOf(dir)), { recursive: true });
      const legacy = { version: 3, tz: -new Date().getTimezoneOffset(), zone, rules: legacyRulesDigest(legacyApp, members), days };
      fs.writeFileSync(cacheFileOf(dir), JSON.stringify(legacy));

      const scheduler = fakeScheduler();
      scheduler.signal("identity:actor");
      const timers = fakeTimers();
      const starting = makeHost({ dir, git, api: identityApi({ members: [] }), scheduler, timers });
      const reading = starting.engine.load({ days: 7 });
      await settle(10);
      timers.advance(STATS_IDENTITY_WAIT_MS);
      const early = await reading;
      assert.equal(early.coverage.note, IDENTITY_NOTE);
      await starting.engine.cache.save();
      assert.equal(JSON.parse(fs.readFileSync(cacheFileOf(dir), "utf8")).version, 3, "the installed build's file stays while the decision waits for Identity");
      starting.host.api.members = members;
      scheduler.signal("identity:journal");
      const before = git.calls.patchLog;
      await starting.engine.load({ days: 30 });
      await starting.engine.cache.save();
      assert.equal(JSON.parse(fs.readFileSync(cacheFileOf(dir), "utf8")).version, STATS_CACHE_VERSION);
      assert.equal(git.calls.patchLog, before, "adopted days are not counted again");
      starting.engine.dispose();
    } finally { cleanup(dir); }
  });
});

describe("statistics engine: the day index", () => {
  it("a HEAD move appends only the new commits, walks nothing and recounts only the touched day", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit({ start: FIXED_AFTERNOON });
      seed(git, { now: FIXED_AFTERNOON });
      const { engine } = makeHost({ dir, git, api: null, timers: fakeTimers(FIXED_AFTERNOON) });
      await engine.load({ days: 7 });
      assert.equal(git.calls.dayIndex, 1, "the first read walks the window once");
      const walks = git.calls.dayIndex, patches = git.calls.patchCommits;
      git.commit({ at: FIXED_AFTERNOON - 500, path: "Notes/New.md" });
      const after = await engine.load({ days: 7 });
      assert.equal(git.calls.dayIndex, walks, "no walk after a HEAD move");
      assert.equal(git.calls.log, 1);
      assert.equal(git.calls.patchCommits - patches, 3, "only today's commits are read again");
      assert.ok(after.totals.total.commits >= 15);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a page version's front matter is read once per session, not again when today is counted after the next commit", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      const now = FIXED_AFTERNOON;
      git.commit({ at: now - 3000, path: "Notes/A.md", blob: "a".repeat(40) });
      git.commit({ at: now - 2000, path: "Notes/B.md", blob: "b".repeat(40) });
      const { engine } = makeHost({ dir, git, api: null });
      await engine.load({ days: 7 });
      assert.deepEqual([...git.blobSpecs].sort(), ["a".repeat(40), "b".repeat(40)]);
      git.commit({ at: now - 1000, path: "Notes/C.md", blob: "c".repeat(40) });
      await engine.load({ days: 7 });
      assert.deepEqual(git.blobSpecs.slice(2), ["c".repeat(40)], "only the new version is read");
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a commit that changes only the store recounts nothing and builds nothing", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git);
      const { engine } = makeHost({ dir, git, api: null });
      const first = await engine.load({ days: 7 });
      const builds = engine.counters.builds, patches = git.calls.patchLog;
      git.commit({ at: FIXED_AFTERNOON - 500, path: "Collaboration/events/x.json" });
      const second = await engine.load({ days: 7 });
      assert.equal(second, first, "the same result is served");
      assert.equal(engine.counters.builds, builds);
      assert.equal(git.calls.patchLog, patches);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a restart with the persisted index spawns no Git walk when HEAD did not move", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git);
      const first = makeHost({ dir, git, api: null });
      await first.engine.load({ days: 30 });
      await first.engine.cache.save();
      first.engine.dispose();
      const calls = { ...git.calls };
      const second = makeHost({ dir, git, api: null });
      const result = await second.engine.load({ days: 30 });
      for (const name of ["dayIndex", "log", "isAncestor", "commitBefore", "fileEvents", "addedFiles", "patchLog"]) {
        assert.equal(git.calls[name], calls[name], `${name} is not called again`);
      }
      assert.ok(result.totals.total.commits > 0);
      second.engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a backfill after a first read reuses the index and walks only the older window once", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 20 });
      const { engine } = makeHost({ dir, git, api: null });
      await engine.load({ days: 7 });
      const walks = git.calls.dayIndex;
      const first = await engine.backfill();
      assert.ok(first.computed > 0);
      assert.ok(git.calls.dayIndex - walks <= 1);
      const again = await engine.backfill();
      assert.equal(again.computed, 0, "a second backfill finds nothing stale");
      assert.ok(git.calls.dayIndex - walks <= 1);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  async function restoredYear(run) {
    const now = new Date(2026, 4, 16, 18).getTime(), today = dayKey(now), first = addDays(today, -370);
    const { git, engine, dir, logs } = makeHost({ timers: fakeTimers(now) });
    try {
      seed(git, { days: 371, perDay: 1, now });
      await engine.load({ days: 7 });
      const gen = engine.cache.current;
      await gen.index.cover(git, git.headSha(), first);
      gen.index = createDayIndex({ restored: gen.index.snapshot(), now: () => now });
      assert.ok(!gen.days.has(first));
      await run({ now, today, first, engine, git, gen, logs });
    } finally { engine.dispose(); cleanup(dir); }
  }

  it("a new commit during the history lookup still lets the backfill count every restored day", () => restoredYear(async ({ now, git, engine }) => {
    const walk = git.dayIndex, files = [];
    git.dayIndex = async options => {
      git.dayIndex = walk;
      const rows = await walk(options);
      git.commit({ at: now, path: "Notes/New.md" });
      await engine.load({ days: 7 });
      return rows;
    };
    git.addedFiles = async ({ head }) => { files.push(head); return []; };
    const result = await engine.backfill();
    assert.equal(result.days, 371);
    assert.equal(files.at(-1), git.headSha(), "the file history belongs to the same commit as the day lists");
    assert.equal((await engine.load({ days: 7 })).heat.length, 371);
  }));

  it("an incomplete backfill fails with diagnostics and the next attempt can finish", () => restoredYear(async ({ now, first, git, engine, gen, logs }) => {
    const walk = git.dayIndex;
    let attempts = 0;
    git.dayIndex = async options => {
      const rows = await walk(options);
      if (++attempts <= 5) await gen.index.cover(git, git.commit({ at: now }), first);
      return rows;
    };
    await assert.rejects(engine.backfill(), error => error.message === READ_FAILED);
    assert.ok(attempts > 1 && attempts <= 3, "bounded retries");
    assert.ok(logs.some(e => e.event === "notify.stats-failed" && e.data.phase === "backfill-days"));
    git.dayIndex = walk;
    assert.equal((await engine.backfill()).days, 371);
  }));

  const DAY_MS = 24 * HOUR_MS;
  for (const [title, { active, cards = {}, days }] of Object.entries({
    "quiet weeks count as quiet days": { active: { alice: [50, 49, 1, 0], bob: [50, 0] }, cards: { alice: 51, bob: 51 }, days: { alice: 7, bob: 7 } },
    "quiet weeks count as quiet days for members without a card": { active: { alice: [50, 49, 1, 0], bob: [50, 0] }, days: { alice: 7, bob: 7 } },
    "days before the vault's first commit do not count": { active: { alice: [3, 1, 0], bob: [0] }, cards: { alice: 3, bob: 3 }, days: { alice: 4, bob: 4 } },
    "days before a new member's card do not count": { active: { alice: [50, 0], bob: [2, 0] }, cards: { alice: 51, bob: 2 }, days: { alice: 7, bob: 3 } },
    "a member who wrote before the card was made counts from the first commit": { active: { alice: [50, 0], bob: [40, 5, 0] }, cards: { alice: 51, bob: 2 }, days: { alice: 7, bob: 7 } },
  })) it(`${title}, before the past year is counted as after it`, async () => {
    const now = new Date(2026, 4, 16, 18).getTime(), logins = Object.keys(active), scheduler = fakeScheduler(), git = fakeGit();
    const member = login => ({ id: login, history: [{ at: new Date(now - cards[login] * DAY_MS).toISOString() }] });
    const api = identityApi({ members: logins.map(id => ({ id, label: id })), lists: { member: Object.keys(cards).map(member) } });
    const written = logins.flatMap(login => active[login].map(back => ({ login, at: now - back * DAY_MS, path: `Notes/${login}.md`, text: `${login} `.repeat(900) })));
    for (const change of written.sort((a, b) => a.at - b.at)) git.commit(change);
    const { engine, dir } = makeHost({ git, api, scheduler, timers: fakeTimers(now) });
    scheduler.reached = () => true;
    try {
      const read = async () => {
        const result = await engine.load({ days: 7 });
        const own = login => [result.scores.series[login].score, scoreOf(result.days.slice(-days[login]).map(day => day.series[login]), records.SCORE).score];
        return { scores: logins.map(own), team: result.scores.total, previous: result.scores.previous };
      };
      const before = await read();
      for (const [score, expected] of before.scores) assert.equal(score, expected);
      assert.ok(before.team > 0);
      await engine.backfill();
      assert.deepEqual(await read(), before);
    } finally { engine.dispose(); cleanup(dir); }
  });

  it("a commit already dated tomorrow is counted after midnight and after restoring the index", async () => {
    const midnight = new Date(2026, 4, 17).getTime(), tomorrow = dayKey(midnight), first = addDays(tomorrow, -3);
    const git = fakeGit();
    let now = midnight - 120000;
    git.commit({ at: now });
    const early = git.commit({ at: midnight + 180000 });
    const index = createDayIndex({ now: () => now });
    await index.cover(git, early, first);
    now = midnight + HOUR_MS;
    const head = git.commit({ at: now });
    await index.cover(git, head, first);
    assert.deepEqual(index.entry(tomorrow).shas, [head, early]);
    const restored = createDayIndex({ restored: index.snapshot(), now: () => now });
    assert.equal(restored.entry(tomorrow).commits, 2);
    await restored.shasFor(git, head, [tomorrow]);
    assert.deepEqual(restored.entry(tomorrow).shas, [head, early]);
  });

  it("restored keys need one narrow walk before a stale day is counted", async () => {
    const git = fakeGit();
    const now = FIXED_AFTERNOON, today = dayKey(now);
    seed(git, { days: 3, now });
    const head = git.headSha();
    const index = createDayIndex({ restored: { head, from: addDays(today, -5), history: "", keys: { [today]: `2:${head}` } }, now: () => now });
    assert.equal(index.entry(today).shas, null);
    await index.cover(git, head, addDays(today, -2));
    assert.equal(git.calls.dayIndex, 0);
    await index.shasFor(git, head, [today]);
    assert.equal(git.calls.dayIndex, 1);
    assert.equal(index.entry(today).shas.length, 2);
  });
});

describe("statistics engine: the host contract", () => {
  it("load takes { days, refresh, onProgress, signal }, and an aborted read rejects at once and drops its queued chunks", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 60, perDay: 1 });
      const { engine } = makeHost({ dir, git, api: null });
      const gate = git.gate();
      git.patchDelay = () => gate.wait();
      const controller = new AbortController();
      const reading = engine.load({ days: 30, signal: controller.signal });
      await gate.reached;
      const chunksStarted = git.calls.patchLog;
      controller.abort();
      await assert.rejects(reading, error => error.name === "AbortError");
      gate.open();
      git.patchDelay = null;
      await settle(30);
      assert.equal(git.calls.patchLog, chunksStarted, "no queued chunk of the aborted read runs");
      assert.equal(engine.lock.waiting, 0);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("an aborted read hands its abort to the Git reads it started, so their processes end with it", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 30, perDay: 1 });
      const signals = [];
      const patchLog = git.patchLog, fileEvents = git.fileEvents, blobs = git.blobs;
      git.patchLog = (options, onCommit) => { signals.push(["patchLog", options?.signal]); return patchLog(options, onCommit); };
      git.fileEvents = options => { signals.push(["fileEvents", options?.signal]); return fileEvents(options); };
      git.blobs = (specs, options) => { signals.push(["blobs", options?.signal]); return blobs(specs, options); };
      const { engine } = makeHost({ dir, git, api: null });
      const gate = git.gate();
      git.patchDelay = () => gate.wait();
      const controller = new AbortController();
      const reading = engine.load({ days: 30, signal: controller.signal });
      await gate.reached;
      assert.ok(signals.some(([name]) => name === "patchLog"), "a chunk's patch log is running");
      assert.ok(signals.some(([name]) => name === "fileEvents"));
      for (const [name, signal] of signals) assert.equal(signal?.aborted, false, `${name} runs under a live signal`);
      controller.abort();
      await assert.rejects(reading, error => error.name === "AbortError");
      for (const [name, signal] of signals) assert.equal(signal.aborted, true, `${name} ends with the read`);
      gate.open();
      git.patchDelay = null;
      await settle(30);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a foreground read never waits behind a background chunk: the backfill gives the lock up and counts its chunk again later", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 40, perDay: 1 });
      const { engine } = makeHost({ dir, git, api: null });
      await engine.load({ days: 7 });
      const order = [];
      const gate = git.gate();
      let paused = 0;
      git.patchDelay = async () => { if (paused++ === 0) await gate.wait(); };
      const backfill = engine.backfill().then(result => { order.push("backfill"); return result; });
      await gate.reached;
      assert.equal(engine.lock.running, "background");
      git.patchDelay = null;
      const read = engine.load({ days: 30 }).then(result => { order.push("read"); return result; });
      gate.open();
      await Promise.all([read, backfill]);
      assert.equal(order[0], "read", "the member's read ends first");
      const result = await backfill;
      assert.ok(result.computed > 0);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a locked task that is aborted while queued never runs, and a foreground task is preferred to a queued background one", async () => {
    const lock = createStatsLock();
    const order = [];
    let release;
    const hold = lock.run(() => new Promise(resolve => { release = resolve; }), { priority: "foreground" });
    const controller = new AbortController();
    const dropped = lock.run(() => order.push("dropped"), { priority: "foreground", signal: controller.signal });
    const background = lock.run(() => order.push("background"), { priority: "background" });
    const foreground = lock.run(() => order.push("foreground"), { priority: "foreground" });
    controller.abort();
    await assert.rejects(dropped, error => error.name === "AbortError");
    release();
    await Promise.all([hold, background, foreground]);
    assert.deepEqual(order, ["foreground", "background"]);
  });

  it("a running background task is preempted when a foreground task arrives", async () => {
    const lock = createStatsLock();
    let seen = null;
    const background = lock.run(signal => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => { seen = signal.reason; reject(signal.reason); });
    }), { priority: "background" });
    const foreground = lock.run(() => "done", { priority: "foreground" });
    await assert.rejects(background, error => error.code === STATS_PREEMPTED_CODE);
    assert.equal(await foreground, "done");
    assert.equal(seen.code, STATS_PREEMPTED_CODE);
  });

  it("partial results arrive newest days first while days are counted, and progress never follows the settled promise", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 60, perDay: 1 });
      const timers = fakeTimers();
      const { engine } = makeHost({ dir, git, api: null, timers });
      git.patchDelay = async () => { timers.advance(STATS_PARTIAL_INTERVAL_MS + 1); };
      const events = [];
      let settled = false, late = 0;
      const result = await engine.load({ days: 30, onProgress: event => { if (settled) late++; events.push(event); } });
      settled = true;
      await settle(10);
      assert.equal(late, 0, "no progress after the promise settled");
      const partials = events.filter(event => event.partial);
      assert.ok(partials.length >= 1, "a long read streams partial results");
      const today = dayKey(timers.now());
      const firstPartial = partials[0].partial;
      assert.ok(!firstPartial.coverage.missing.includes(today), "the newest day is counted first");
      assert.ok(firstPartial.coverage.missing.length > 0, "older days follow later");
      assert.deepEqual(result.coverage.missing, []);
      const phases = events.map(event => event.phase);
      assert.ok(phases.indexOf("index") < phases.indexOf("days"));
      assert.ok(phases.includes("facts") && phases.includes("build"));
      const counted = events.filter(event => event.phase === "days" && Number.isFinite(event.done)).map(event => event.done);
      assert.deepEqual(counted, [...counted].sort((a, b) => a - b), "done never decreases");
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a listener that throws harms no other listener and the read still resolves", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 14 });
      const { engine } = makeHost({ dir, git, api: null });
      const heard = [];
      const failing = engine.load({ days: 7, onProgress: () => { throw new Error("listener fault"); } });
      const listening = engine.load({ days: 7, onProgress: event => heard.push(event.phase) });
      const [a, b] = await Promise.all([failing, listening]);
      assert.equal(a, b, "both callers share one read");
      assert.ok(heard.includes("days"));
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("the promise settles with the unloading message when the plugin unloads mid-read, and dispose leaves no timer", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 14 });
      const timers = fakeTimers();
      const { engine } = makeHost({ dir, git, api: null, timers });
      const gate = git.gate();
      git.patchDelay = () => gate.wait();
      const reading = engine.load({ days: 7 });
      await gate.reached;
      engine.dispose();
      await assert.rejects(reading, /Orbit Notify is unloading\./);
      gate.open();
      await settle(10);
      assert.equal(timers.pending, 0);
    } finally { cleanup(dir); }
  });

  it("a read that stops making progress settles after the idle deadline, also for a caller without a signal", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 14 });
      const timers = fakeTimers();
      const { engine, logs } = makeHost({ dir, git, api: null, timers });
      const gate = git.gate();
      git.patchDelay = () => gate.wait();
      const reading = engine.load({ days: 7 });
      await gate.reached;
      timers.advance(STATS_READ_IDLE_DEADLINE_MS - 1);
      await settle(5);
      let settledEarly = false;
      reading.then(() => { settledEarly = true; }, () => { settledEarly = true; });
      await settle(5);
      assert.equal(settledEarly, false, "the read is still running before its deadline");
      timers.advance(STATS_READ_IDLE_DEADLINE_MS);
      await assert.rejects(reading, error => error.code === STATS_TIMEOUT_CODE && error.message === READ_FAILED);
      assert.ok(logs.some(entry => entry.event === "notify.stats-timeout"));
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a save is scheduled on the injected clock and dispose clears it", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 7 });
      const timers = fakeTimers();
      const { engine } = makeHost({ dir, git, api: null, timers });
      await engine.load({ days: 7 });
      engine.cache.changed(engine.cache.current);
      assert.equal(timers.pending, 1, "the debounced save waits on the injected timer");
      engine.dispose();
      assert.equal(timers.pending, 0);
      assert.ok(STATS_CACHE_SAVE_DELAY_MS > 0);
    } finally { cleanup(dir); }
  });
});

describe("statistics engine: Identity and failures", () => {
  it("a read while Identity is starting returns the Git numbers with a note instead of an error, and the next read adds the records", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 7 });
      const scheduler = fakeScheduler();
      scheduler.signal("identity:actor");
      const timers = fakeTimers();
      const lists = { comment: [{ id: "c1", values: { documentId: "c1", text: "hello", anchor: { path: "Notes/Page.md" } }, history: [{ at: new Date(timers.now() - HOUR_MS).toISOString(), actor: "alice" }] }] };
      const api = identityApi({ actor: "", lists });
      const { engine } = makeHost({ dir, git, api, scheduler, timers });
      const reading = engine.load({ days: 7 });
      await settle(10);
      timers.advance(STATS_IDENTITY_WAIT_MS);
      const early = await reading;
      assert.ok(early.totals.total.commits > 0);
      assert.equal(early.coverage.note, IDENTITY_NOTE);
      assert.equal(early.totals.total.comments, 0);
      scheduler.signal("identity:journal");
      const later = await engine.load({ days: 7 });
      assert.equal(later.coverage.note, "");
      assert.equal(later.totals.total.comments, 1);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a new journal revision builds the result again without counting a day", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 14 });
      let revision = 1;
      const { engine } = makeHost({ dir, git, api: identityApi({ journal: () => String(revision) }) });
      const first = await engine.load({ days: 7 });
      const patches = git.calls.patchLog;
      assert.equal(await engine.load({ days: 7 }), first);
      revision = 2;
      const second = await engine.load({ days: 7 });
      assert.notEqual(second, first);
      assert.equal(git.calls.patchLog, patches);
      engine.dispose();
    } finally { cleanup(dir); }
  });

  it("an index failure builds from the cached days with a note, and a failed read reaches the member as catalog text with a diagnostics record", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 14 });
      const { engine, logs } = makeHost({ dir, git, api: null });
      await engine.load({ days: 7 });
      git.commit({ at: FIXED_AFTERNOON - 500 });
      git.isAncestor = async () => { throw new Error("git merge-base timed out: fatal"); };
      git.dayIndex = async () => { throw new Error("git log timed out: fatal: bad object"); };
      const degraded = await engine.load({ days: 7 });
      assert.equal(degraded.coverage.note, DAYS_NOTE);
      assert.ok(degraded.totals.total.commits > 0, "the cached days still count");
      assert.ok(logs.some(entry => entry.event === "notify.stats-index"));
      engine.dispose();

      const broken = fakeGit();
      seed(broken, { days: 3 });
      broken.head = async () => { throw new Error("git rev-parse timed out: something raw"); };
      const failing = makeHost({ dir, git: broken, api: null });
      await assert.rejects(failing.engine.load({ days: 7 }), error => error.message === READ_FAILED);
      const failed = failing.logs.find(entry => entry.event === "notify.stats-failed");
      assert.equal(failed?.data.phase, "identity");
      const span = failing.logs.find(entry => entry.event === "notify.stats");
      assert.equal(span?.data.ok, false);
      failing.engine.dispose();
    } finally { cleanup(dir); }
  });

  it("a Git reader disposed under a running read is replaced once and the read succeeds", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 7 });
      const { engine, host } = makeHost({ dir, git, api: null });
      let failures = 1;
      const realIndex = git.dayIndex;
      git.dayIndex = async (...args) => {
        if (failures-- > 0) throw Object.assign(new Error("The Git history reader was disposed."), { code: "ORBIT_GIT_DISPOSED" });
        return realIndex(...args);
      };
      const result = await engine.load({ days: 7 });
      assert.ok(result.totals.total.commits > 0);
      assert.ok(host.active);
      engine.dispose();
    } finally { cleanup(dir); }
  });
});

describe("statistics engine: records and builds", () => {
  it("a braced mention with spaces inside the braces counts for the member it names, as the scanner reads it", () => {
    assert.deepEqual(records.mentionKeys("Ask @{ Bob Smith } and @{carol}."), [records.mentionKeyOf("bob smith"), records.mentionKeyOf("carol")]);
    assert.deepEqual(records.mentionKeys("Tell @all and `@{ Bob Smith }` in code."), ["all"]);
  });

  it("day records keep mention keys, so a member who joins later is counted from the same records", async () => {
    const today = dayKey(FIXED_AFTERNOON);
    const at = dayStart(today) + 10 * HOUR_MS;
    const built = await records.dayRecords([{
      sha: "f".repeat(40), at, login: "alice", message: "Edit\n\nOrbit-Editing: Notes/Plan.md",
      files: [{ path: "Notes/Plan.md", status: "M", oldBlob: "", newBlob: "", hunks: [{ start: 3, oldStart: 3, removed: [], added: ["Ask @{Bob Smith} and @carol about it."] }] }],
    }], { skip: () => false, skipFile: () => false, days: new Set([today]) });
    const record = built[today];
    assert.deepEqual(record.series.alice.mentions.map(entry => entry[1]).sort(), [records.mentionKeyOf("bob smith"), records.mentionKeyOf("carol")].sort());
    assert.doesNotMatch(JSON.stringify(record), /bob smith|carol/i, "the day record holds no @-name as written");
    const roster = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob Smith" }];
    const before = buildStats({ records: { [today]: record }, roster, range: { days: 7, to: today }, now: FIXED_AFTERNOON });
    assert.equal(before.totals.series.bob?.mentioned, 1);
    assert.equal(before.totals.series.carol, undefined, "a login outside the roster is not counted");
    const after = buildStats({ records: { [today]: record }, roster: [...roster, { id: "carol", label: "Carol" }], range: { days: 7, to: today }, now: FIXED_AFTERNOON });
    assert.equal(after.totals.series.carol?.mentioned, 1);
    const legacy = { ...record, series: { alice: { ...record.series.alice, mentions: [["Notes/Plan.md", "bob", 1, 0, 0]] } } };
    const fromLegacy = buildStats({ records: { [today]: legacy }, roster, range: { days: 7, to: today }, now: FIXED_AFTERNOON });
    assert.equal(fromLegacy.totals.series.bob?.mentioned, 1, "a record of the installed build names the login itself");
  });

  it("a name two members share, an @all and an unknown name resolve as the inbox resolves them", async () => {
    const today = dayKey(FIXED_AFTERNOON);
    const at = dayStart(today) + 10 * HOUR_MS;
    const built = await records.dayRecords([{
      sha: "e".repeat(40), at, login: "alice", message: "Edit\n\nOrbit-Editing: Notes/Plan.md",
      files: [{ path: "Notes/Plan.md", status: "M", oldBlob: "", newBlob: "", hunks: [{ start: 3, oldStart: 3, removed: [], added: ["@{ all } please, and @sam and @nobody too"] }] }],
    }], { skip: () => false, skipFile: () => false, days: new Set([today]) });
    const roster = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Sam" }, { id: "dan", label: "Sam" }, { id: "erin", label: "Erin" }];
    const result = buildStats({ records: built, roster, range: { days: 7, to: today }, now: FIXED_AFTERNOON });
    assert.equal(result.totals.series.bob?.mentioned, 1, "@all reaches bob");
    assert.equal(result.totals.series.dan?.mentioned, 1, "@all reaches dan, and the shared name Sam adds nothing");
    assert.equal(result.totals.series.erin?.mentioned, 1);
    assert.equal(result.links.length, 0, "a broadcast or an ambiguous name links no pair");
  });

  it("mention keys resolved when the result is built name the members the inbox's own parser names", async () => {
    const { mentionSpans } = require("../../orbit-core/collab/mentions");
    const rosters = [
      [],
      [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob Smith", aliases: ["鲍勃"] }],
      [{ id: "alice", label: "Alice" }, { id: "bob", label: "Sam" }, { id: "dan", label: "Sam" }, { id: "erin", label: "ＥＲＩＮ" }],
      [{ id: "alice", label: "bob" }, { id: "bob", label: "Robert" }],
    ];
    const texts = [
      "Ask @{Bob Smith} and @alice.", "@鲍勃 看一下", "Hi @Sam, @erin and @ERIN", "@{ all } and @everyone", "mail me at a@b.co",
      "`@alice` in code", "@bob-smith @{bob smith} @Robert", "@所有人 请看", "@{Alice} @{ Alice }", "@nobody @alice.md",
    ];
    const today = dayKey(FIXED_AFTERNOON);
    const at = dayStart(today) + 10 * HOUR_MS;
    for (const roster of rosters) {
      for (const text of texts) {
        const ids = new Set(roster.map(member => member.id));
        const expected = new Map();
        for (const span of mentionSpans(text, roster)) {
          const target = span.all ? "all" : ids.has(span.login) ? span.login : "";
          if (target && target !== "alice") expected.set(target, (expected.get(target) || 0) + 1);
        }
        const built = await records.dayRecords([{
          sha: "d".repeat(40), at, login: "alice", message: "Edit\n\nOrbit-Editing: Notes/Plan.md",
          files: [{ path: "Notes/Plan.md", status: "M", oldBlob: "", newBlob: "", hunks: [{ start: 3, oldStart: 3, removed: [], added: [text] }] }],
        }], { skip: () => false, skipFile: () => false, days: new Set([today]) });
        const result = buildStats({ records: built, roster: roster.map(member => ({ ...member })), range: { days: 7, to: today }, now: FIXED_AFTERNOON });
        const named = new Map();
        for (const link of result.links) named.set(link.a === "alice" ? link.b : link.a, link.kinds.mention);
        const direct = new Map([...expected].filter(([target]) => target !== "all"));
        assert.deepEqual(Object.fromEntries([...named].sort()), Object.fromEntries([...direct].sort()), `${JSON.stringify(text)} with ${roster.length} members`);
        const reachedAll = expected.get("all") || 0;
        for (const member of roster.filter(item => item.id !== "alice")) {
          assert.equal(result.totals.series[member.id]?.mentioned || 0, (direct.get(member.id) || 0) + reachedAll, `${member.id} in ${JSON.stringify(text)}`);
        }
      }
    }
  });

  it("adjacent commits by one author in the same second count as one commit and one hour tick while keeping every page's words, whereas another author or a non-adjacent repeat still counts", async () => {
    const today = dayKey(FIXED_AFTERNOON);
    const at = FIXED_AFTERNOON;
    const hour = new Date(at).getHours();
    const commit = (sha, login, page, text, when = at) => ({
      sha, at: when, login, message: `Edit\n\nOrbit-Editing: ${page}`,
      files: [{ path: page, status: "M", oldBlob: "", newBlob: "", hunks: [{ start: 1, oldStart: 1, removed: [], added: [text] }] }],
    });
    const adjacent = await records.dayRecords([
      commit("1".repeat(40), "alice", "Notes/First.md", "alpha beta gamma"),
      commit("2".repeat(40), "alice", "Notes/Second.md", "delta epsilon"),
      commit("3".repeat(40), "bob", "Notes/Third.md", "zeta eta"),
    ], { skip: () => false, skipFile: () => false, days: new Set([today]) });
    assert.equal(adjacent[today].series.alice.commits, 1, "two adjacent commits by the same author with the same timestamp count as one commit");
    assert.equal(adjacent[today].series.alice.hours[hour], 1, "two adjacent commits by the same author with the same timestamp add one hour tick");
    assert.deepEqual(Object.keys(adjacent[today].series.alice.pages).sort(), ["Notes/First.md", "Notes/Second.md"], "both pages of the same-second commits are still recorded");
    assert.equal(adjacent[today].series.bob.commits, 1, "another author in the same second is counted in her own series");
    const roster = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }];
    const built = buildStats({ records: adjacent, roster, range: { days: 7, to: today }, now: FIXED_AFTERNOON });
    assert.equal(built.totals.series.alice.commits, 1);
    assert.equal(built.totals.series.alice.pages, 2);
    assert.equal(built.totals.series.alice.words, 5, "words from both same-second commits still enter the totals");
    assert.equal(built.totals.series.bob.commits, 1);
    assert.equal(built.totals.total.commits, 2);

    const nonAdjacent = await records.dayRecords([
      commit("4".repeat(40), "alice", "Notes/First.md", "alpha", at),
      commit("5".repeat(40), "alice", "Notes/Second.md", "beta", at + 1000),
      commit("6".repeat(40), "alice", "Notes/Third.md", "gamma", at),
    ], { skip: () => false, skipFile: () => false, days: new Set([today]) });
    assert.equal(nonAdjacent[today].series.alice.commits, 3, "a commit with the same timestamp separated by another timestamp is counted again because only the previous commit's timestamp is checked");
    assert.equal(nonAdjacent[today].series.alice.hours[hour], 3);
  });

  it("unchanged day records are measured once across builds with the same stamp", () => {
    const today = dayKey(FIXED_AFTERNOON);
    const recordsByDay = {};
    for (let back = 0; back < 30; back++) {
      const day = addDays(today, -back);
      recordsByDay[day] = { day, key: `1:${day}`, commits: 1, series: { alice: { commits: 1, files: 0, hours: new Array(24).fill(0), pages: { [`Notes/${back}.md`]: [10, 0, 0, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } };
    }
    let placed = 0;
    const marks = { agentPage: () => false, kept: () => false, place: path => { placed++; return path; } };
    const input = { records: recordsByDay, roster: [{ id: "alice", label: "Alice" }], range: { days: 7, to: today }, now: FIXED_AFTERNOON, marks, measureStamp: "stamp-a" };
    const first = buildStats(input);
    const afterFirst = placed;
    assert.ok(afterFirst >= 30);
    const second = buildStats(input);
    assert.equal(placed, afterFirst, "no page of an unchanged record is placed again");
    assert.deepEqual(second.totals, first.totals);
    buildStats({ ...input, measureStamp: "stamp-b" });
    assert.ok(placed > afterFirst, "a new stamp measures again");
  });

  it("the statistics modules load in Node without Obsidian", () => {
    for (const name of ["stats-records.js", "stats-build.js", "stats-index.js", "stats-cache.js", "stats-lock.js", "stats-engine.js", "stats-data.js"]) {
      assert.doesNotThrow(() => require(path.join(NOTIFY_SRC, name)), name);
    }
  });

  it("the plugin's mixin evaluates no statistics module until the first read", async () => {
    const { loadLocal } = require("./load.cjs");
    const touched = [];
    const overrides = {};
    for (const [name, file] of [["./stats-engine", "stats-engine.js"], ["./stats-build", "stats-build.js"], ["./stats-records", "stats-records.js"]]) {
      Object.defineProperty(overrides, name, { enumerable: true, get() { touched.push(name); return require(path.join(NOTIFY_SRC, file)); } });
    }
    const { Stats } = loadLocal(path.join(NOTIFY_SRC, "stats-data.js"), {}, { overrides });
    assert.deepEqual(touched, [], "loading the mixin evaluates no statistics module");
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 3 });
      const { host } = makeHost({ dir, git });
      const timers = fakeTimers();
      const plugin = Object.assign(Object.create(Stats.prototype), host, { statsOptions: { now: timers.now, setTimer: timers.setTimer, clearTimer: timers.clearTimer, scheduler: fakeScheduler() } });
      const result = await plugin.statsData({ days: 7 });
      assert.ok(result.totals.total.commits > 0);
      assert.deepEqual(touched, ["./stats-engine"]);
      plugin.dropStats();
      await assert.rejects(Object.assign(plugin, { active: false }).statsData({ days: 7 }), /Orbit Notify is unloading\./);
    } finally { cleanup(dir); }
  });

  it("the cache store exposes no writer that runs beside a pending one", async () => {
    const dir = vaultFolder();
    try {
      const git = fakeGit();
      seed(git, { days: 3 });
      const timers = fakeTimers();
      const store = createStatsCache({ app: { vault: { configDir: ".obsidian", adapter: { getBasePath: () => dir }, getConfig: () => [] } }, gitReader: async () => git, now: timers.now, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
      const generation = await store.open({ identity: "absent" });
      generation.days.set(dayKey(timers.now()), { day: dayKey(timers.now()), key: "0:", commits: 0, series: {} });
      store.changed(generation);
      assert.equal(store.timerPending, true);
      const first = store.save(), second = store.save();
      await Promise.all([first, second]);
      assert.equal(store.stats.writes, 1, "a second save with nothing new writes nothing");
      store.dispose();
    } finally { cleanup(dir); }
  });
});
