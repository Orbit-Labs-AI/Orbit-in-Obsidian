import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseYaml } from "../obsidian/yaml.mjs";
import * as oldStores from "../old-stores/index.mjs";
const { openUnpackedObsidian, readExpected, readStore, unpackStoreToDisk } = oldStores;
import { createBuildHost } from "../old-stores/lib/env.mjs";
import { readTeamStore } from "../old-stores/lib/read-team.mjs";

const TRUNK_OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = "2026-09-15T12:00:00.000Z";

describe("old-stores blocker fidelity checks (blockers 1-8)", () => {
  it("detects isolated mutations to rights, quorum, links, receipt ID, baseline, and half-move (blocker 1)", async () => {
    const name = "team-dev23";
    const ref = readExpected(name);
    const baseBundle = readStore(name);
    const c = ref.collections;
    const targetDec = c.decisions.find(d => d.oldId === "40000000-0000-4000-8000-000000000001");
    assert.ok(targetDec, "open decision must exist");
    const deliveryFile = c.deviceState.delivery[0].oldFile;
    const baselineFile = ".obsidian/plugins/orbit-identity/index/linwei.json";
    const halfMovesFile = ".git/orbit-sync/half-moves.json";

    const mutations = [
      ["eligible-voter", targetDec.oldFile, obj => { obj.patch.eligible = obj.patch.eligible.filter(x => x !== "chenmo"); }],
      ["decision-editors", targetDec.oldFile, obj => { obj.patch.editors = []; }],
      ["decision-quorum", targetDec.oldFile, obj => { obj.patch.quorum = 1; }],
      ["decision-links", targetDec.oldFile, obj => { obj.patch.links = []; }],
      ["delivery-receipt-id", deliveryFile, obj => {
        const actor = obj.actors?.linwei;
        if (actor?.receipts) {
          const firstKey = Object.keys(actor.receipts)[0];
          const val = actor.receipts[firstKey];
          delete actor.receipts[firstKey];
          actor.receipts["f".repeat(64)] = val;
        }
      }],
      ["history-baseline", baselineFile, obj => { obj.items = []; }],
      ["half-move-path", halfMovesFile, obj => {
        if (obj.moves) {
          const firstKey = Object.keys(obj.moves)[0];
          obj.moves[firstKey] = "Archive/2026-09-13-归档/Docs/另一不同页面.md";
        } else if (Array.isArray(obj.places) && obj.places[0]) {
          obj.places[0].from = "Docs/另一不同页面.md";
        }
      }],
    ];

    for (const [label, file, mutate] of mutations) {
      const b = {
        ...baseBundle,
        files: new Map(baseBundle.files),
        localStorage: { ...baseBundle.localStorage },
        secretStorage: { ...baseBundle.secretStorage },
      };
      const before = b.files.get(file);
      assert.ok(before, `missing file for mutation ${label}: ${file}`);
      const obj = JSON.parse(before.toString("utf8"));
      mutate(obj);
      const after = Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8");
      assert.notEqual(Buffer.compare(before, after), 0, `mutation ${label} did not change bytes`);
      b.files.set(file, after);
      const projected = await readTeamStore({
        obsidianRoot: TRUNK_OBSIDIAN_ROOT,
        bundle: b,
        now: NOW,
        description: ref.description,
        peopleMustStillSee: ref.peopleMustStillSee,
        knownReaderDefects: ref.knownReaderDefects,
      });
      assert.notDeepEqual(projected, ref, `mutation ${label} must change expected projection`);
    }
  });

  it("opens team-dev23 delivery with real NotificationDelivery and agrees with visibleNotices read marks (blocker 2)", async () => {
    const bundle = readStore("team-dev23");
    const expected = readExpected("team-dev23");
    const env = createBuildHost({ obsidianRoot: TRUNK_OBSIDIAN_ROOT, now: NOW, seed: 502 });
    try {
      unpackStoreToDisk("team-dev23", env.disk);
      const req = env.requireFromBuild;
      const layout = req("orbit-core/collab/store-layout.js");
      layout.setStoreRoot("Collaboration");
      layout.setLayout(2);
      const { NotificationDelivery, initialState } = req("orbit-core/collab/notifications.js");
      const { DeliveryStore } = req("orbit-notify/src/delivery-store.js");
      const { Notices } = req("orbit-notify/src/notices.js");
      const { Lists } = req("orbit-notify/src/todos.js");

      const deliveryFile = expected.collections.deviceState.delivery[0].oldFile;
      const notifyData = JSON.parse(bundle.files.get(".obsidian/plugins/orbit-notify/data.json").toString("utf8"));
      const dStore = new DeliveryStore({
        folder: env.disk.at(path.dirname(deliveryFile)),
        initial: initialState,
        readData: () => notifyData,
        writeData: async () => {},
      });
      const loaded = await dStore.load();
      const delivery = new NotificationDelivery({ state: loaded });
      assert.ok(delivery.state.actors.linwei, "linwei delivery bucket must exist");

      const acctFile = expected.collections.accountState.find(a => a.who === "linwei" && a.namespace === "notify").oldFile;
      const acctEntries = JSON.parse(bundle.files.get(acctFile).toString("utf8")).entries;
      const store = new Map(Object.entries(acctEntries).map(([k, [v]]) => [k, v]));
      const readMsg = expected.collections.messages.find(m => m.oldId === "70000000-0000-4000-8000-000000000002");
      const rec = JSON.parse(bundle.files.get(readMsg.oldFile).toString("utf8"));
      const api = {
        noticeRowOf: Notices.prototype.noticeRowOf,
        activityRead: Lists.prototype.activityRead,
        deletedSubject: () => null,
        noticesMemo: { list: [{ record: rec, path: readMsg.oldFile }] },
      };
      const vis = Notices.prototype.visibleNotices.call(api, "linwei", store, Date.parse(NOW))[0];
      assert.equal(vis.read, true, "tagged visibleNotices must see linwei read mark as true");
      assert.equal(readMsg.readBy.includes("linwei"), true);
    } finally {
      await env.host.dispose();
    }
  });

  it("connects Personal notify read mark to an actual delivery notice ID (blocker 2)", () => {
    for (const name of ["personal-0.0.11", "personal-0.0.12"]) {
      const expected = readExpected(name);
      const notifyAccount = expected.collections.accountState.find(a => a.namespace === "notify");
      const delivery = expected.collections.deviceState.delivery[0];
      assert.ok(Array.isArray(delivery.notices) && delivery.notices.length >= 1, `${name} delivery must list notices`);
      const noticeId = delivery.notices[0].id;
      assert.equal(notifyAccount.entries[`r:${noticeId}`]?.value, 1, `${name} accountState read mark must match delivery notice ID`);
    }
  });

  it("keeps people free of unstored agent IDs and leaves missing-address recipients open (blocker 3)", () => {
    const teamExpected = readExpected("team-dev23");
    const serialized = JSON.stringify(teamExpected.collections.people);
    for (const unstored of ["chenmo-bot", "linwei-bot", "maya-agent"]) {
      assert.equal(serialized.includes(unstored), false, `people must not fabricate unstored agent ID ${unstored}`);
    }

    const core06 = readExpected("accident-notice-missing-address");
    const missingMsg = core06.collections.messages.find(m => m.oldId === "92000000-0000-4000-8000-000000000002");
    assert.ok(missingMsg, "missing-address notice must be preserved");
    assert.equal(missingMsg.recipientsStatus, "open");
    assert.deepEqual(missingMsg.to, []);
    assert.deepEqual(missingMsg.unreadBy, []);
    assert.equal(JSON.stringify(missingMsg).includes("Synthetic-Lite"), false, "core-06 must not guess unstored agent model");
    assert.ok(Array.isArray(missingMsg.missing) && missingMsg.missing.length > 0, "core-06 must name what is missing");
  });

  it("never guesses winner x in pack-deletions-first stage 1 and exposes ended phase (blocker 4)", () => {
    const core07 = readExpected("accident-pack-deletions-first");
    const dec3 = core07.collections.decisions.find(d => d.oldId === "90000000-0000-4000-8000-000000000003");
    assert.ok(dec3, "decThird must exist");
    assert.equal(dec3.outcome, null, "stage 1 must not fabricate winner x");
    assert.equal(dec3.phase, "ended");
    assert.equal(dec3.state, "ended");
    assert.equal(dec3.waiting, "owner");
    assert.equal(dec3.resolution, "open");
  });

  it("records moved pages as aliases of one live document and exposes archive destination (blocker 5)", () => {
    for (const name of ["team-dev23", "team-mixed-dev20-dev23"]) {
      const expected = readExpected(name);
      const pages = expected.collections.pages;
      assert.equal(pages.some(p => p.oldFile === "Drafts/草稿.md" && p.state === "deleted"), false);
      assert.equal(pages.some(p => p.oldFile === "Docs/原名页面.md" && p.state === "deleted"), false);
      const liveMoved = pages.find(p => p.oldFile === "Docs/更名后页面.md");
      assert.ok(liveMoved, `${name} must have live renamed page`);
      assert.equal(liveMoved.state, "active");
      assert.deepEqual(liveMoved.previousPaths, ["Drafts/草稿.md", "Docs/原名页面.md"]);
      const archived = pages.find(p => p.oldFile === "Archive/2026-09-12-归档/Docs/已归档页面.md");
      assert.ok(archived, `${name} must expose archived page destination`);
      assert.equal(archived.state, "archived");
      assert.equal(archived.archivedFrom, "Docs/已归档页面.md");
    }
  });

  it("reads clean team-dev23 device records cleanly with every real tagged reader (blocker 6)", async () => {
    const bundle = readStore("team-dev23");
    const env = createBuildHost({ obsidianRoot: TRUNK_OBSIDIAN_ROOT, now: NOW, seed: 506 });
    try {
      unpackStoreToDisk("team-dev23", env.disk);
      for (const [k, v] of Object.entries(bundle.localStorage)) env.host.app.saveLocalStorage(k, v);
      const req = env.requireFromBuild;
      const layout = req("orbit-core/collab/store-layout.js");
      layout.setStoreRoot("Collaboration");
      layout.setLayout(2);

      const { TaskObservation } = req("orbit-collab-core/task-observation.js");
      const obsCtx = { localIndexPath: () => ".obsidian/plugins/orbit-identity/index/linwei.json", workspace: { adapter: env.host.vault.adapter } };
      const baseline = await TaskObservation.prototype.storedIndex.call(obsCtx, "linwei");
      assert.ok(baseline && Array.isArray(baseline.items) && baseline.items.length > 0, "storedIndex must return non-empty baseline");

      const { KeptSettings } = req("orbit-core/collab/kept-settings.js");
      assert.ok(new KeptSettings(env.host.app).pages.size > 0, "KeptSettings must load non-empty pages");

      const { storeRemovals } = req("orbit-core/collab/store-removals.js");
      const withdrawnPath = "Collaboration/records/notices/2026-09/70000000-0000-4000-8000-000000000005.json";
      assert.deepEqual(storeRemovals(env.host.app).noted([withdrawnPath]), [withdrawnPath]);

      const { readHeld } = req("orbit-sync/src/held-config.js");
      const held = readHeld(JSON.parse(bundle.files.get(".git/orbit-sync/held-config.json").toString("utf8")));
      assert.ok(held && held.entries.size > 0, "readHeld must return non-null held-config with entries");

      const { HalfMoves } = req("orbit-sync/src/half-moves.js");
      const hm = new HalfMoves();
      await hm.load({
        openJson: async (p, parse) => ({ value: parse(JSON.parse(bundle.files.get(`.git/${p}`).toString("utf8"))) }),
      });
      assert.ok(hm.places.size > 0, "HalfMoves.load must parse non-empty moves");

      const audit = JSON.parse(bundle.files.get(".git/orbit-sync/access-audit.json").toString("utf8"));
      assert.equal(typeof audit.cursor, "string");
      assert.ok(Array.isArray(audit.crossed));

      const transport = JSON.parse(bundle.files.get(".git/orbit-sync/transport.json").toString("utf8"));
      assert.equal(typeof transport.proactiveAuth, "boolean");
      assert.equal(typeof transport.at, "number");

      const { settingsFrom } = req("orbit-projects/src/settings.js");
      const projRaw = JSON.parse(bundle.files.get(".obsidian/plugins/orbit-projects/data.json").toString("utf8"));
      const parsedProj = settingsFrom(projRaw);
      assert.equal(parsedProj.lastProject, projRaw.lastProject);
      assert.ok(parsedProj.lastProject.length > 0);

      const { draftStore } = req("orbit-core/ui/timeline.js");
      assert.ok(draftStore(env.host.app, "notice").read().length > 0, "draftStore must read saved draft text");
    } finally {
      await env.host.dispose();
    }
  });

  it("retains the real scanMarkdown derived ID for the NFD task in accident-case-unicode-names (blocker 7)", async () => {
    const bundle = readStore("accident-case-unicode-names");
    const expected = readExpected("accident-case-unicode-names");
    const nfdPath = "Docs/cafe\u0301.md";
    const nfcPath = "Docs/caf\u00e9.md";
    const env = createBuildHost({ obsidianRoot: TRUNK_OBSIDIAN_ROOT, now: NOW, seed: 507 });
    try {
      const { scanMarkdown } = env.requireFromBuild("orbit-core/collab/markdown.js");
      const members = expected.collections.people.map(p => ({ id: p.oldId, label: p.name }));
      const nfdScanned = scanMarkdown(nfdPath, bundle.files.get(nfdPath).toString("utf8"), parseYaml, members);
      const nfcScanned = scanMarkdown(nfcPath, bundle.files.get(nfcPath).toString("utf8"), parseYaml, members);
      const nfdExpected = expected.collections.tasks.find(t => t.oldFile === nfdPath);
      const nfcExpected = expected.collections.tasks.find(t => t.oldFile === nfcPath);
      assert.equal(nfdExpected.oldId, nfdScanned[0].id);
      assert.equal(nfcExpected.oldId, nfcScanned[0].id);
      assert.notEqual(nfdExpected.oldId, "nfd-cafe-task");
    } finally {
      await env.host.dispose();
    }
  });

  it("publishes FIXTURE_CLOCK and uses it by default in openUnpackedObsidian (blocker 8)", async () => {
    assert.equal(oldStores.FIXTURE_CLOCK, NOW);
    const { host } = await openUnpackedObsidian("personal-0.0.12");
    try {
      assert.equal(new Date(host.clock.now()).toISOString(), NOW);
    } finally {
      await host.dispose();
    }
    for (const name of ["personal-0.0.11", "personal-0.0.12"]) {
      const expected = readExpected(name);
      assert.equal(expected.referenceClock, NOW);
      for (const task of expected.collections.tasks) {
        if (task.origin === "note-checkbox" || task.origin === "document-task") {
          assert.equal(task.when, "", `${name} ${task.origin} must not bake scan clock into when`);
          assert.equal(task.updatedAt, "", `${name} ${task.origin} must not bake scan clock into updatedAt`);
        }
      }
    }
  });
});
