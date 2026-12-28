import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseYaml } from "../obsidian/yaml.mjs";
import {
  FIXTURE_CLOCK,
  openUnpackedObsidian,
  readExpected,
  readStore,
  unpackStoreToDisk,
} from "../old-stores/index.mjs";
import { assertPluginSettingsSurvive, createBuildHost, extractBuildTags, markTagsDir, removeMarkedTagsDir } from "../old-stores/lib/env.mjs";
import { readPersonalStore } from "../old-stores/lib/read-personal.mjs";
import { readTeamStore } from "../old-stores/lib/read-team.mjs";

const TRUNK_OBSIDIAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = "2026-09-15T12:00:00.000Z";

function cloneBundle(baseBundle) {
  return {
    ...baseBundle,
    files: new Map(baseBundle.files),
    localStorage: { ...baseBundle.localStorage },
    secretStorage: { ...baseBundle.secretStorage },
  };
}

describe("old-stores blocker fidelity checks (blockers 1-8 and aged/overlay coverage)", () => {
  it("detects isolated mutations to rights, quorum, links, receipt ID, baseline, half-move, and per-kind remove/swap/reorder/damage (blocker 1)", async () => {
    const name = "team-dev23";
    const ref = readExpected(name);
    const baseBundle = readStore(name);
    const c = ref.collections;
    const targetDec = c.decisions.find(d => d.oldId === "40000000-0000-4000-8000-000000000001");
    assert.ok(targetDec, "open decision must exist");
    const targetTask = c.tasks.find(t => t.oldId === "30000000-0000-4000-8000-000000000001");
    assert.ok(targetTask, "open managed task must exist");
    const targetComment = c.comments.find(cm => cm.oldId === "50000000-0000-4000-8000-000000000001");
    assert.ok(targetComment && targetComment.answers.length >= 2, "open comment thread with replies must exist");
    const targetMsg = c.messages.find(m => m.oldId === "70000000-0000-4000-8000-000000000001");
    assert.ok(targetMsg, "unread message must exist");
    const targetOp = c.lifecycleOps[0];
    assert.ok(targetOp, "lifecycle operation must exist");
    const movedPage = c.pages.find(p => p.oldFile === "Docs/更名后页面.md");
    assert.ok(movedPage && movedPage.lifecycleFiles.length >= 2, "two-step moved page must exist");
    const deliveryFile = c.deviceState.delivery[0].oldFile;
    const baselineFile = ".obsidian/plugins/orbit-identity/index/linwei.json";
    const halfMovesFile = ".git/orbit-sync/half-moves.json";

    const mutations = [
      ["eligible-voter", b => {
        const obj = JSON.parse(b.files.get(targetDec.oldFile).toString("utf8"));
        obj.patch.eligible = obj.patch.eligible.filter(x => x !== "chenmo");
        b.files.set(targetDec.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["decision-editors", b => {
        const obj = JSON.parse(b.files.get(targetDec.oldFile).toString("utf8"));
        obj.patch.editors = [];
        b.files.set(targetDec.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["decision-quorum", b => {
        const obj = JSON.parse(b.files.get(targetDec.oldFile).toString("utf8"));
        obj.patch.quorum = 1;
        b.files.set(targetDec.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["decision-links", b => {
        const obj = JSON.parse(b.files.get(targetDec.oldFile).toString("utf8"));
        obj.patch.links = [];
        b.files.set(targetDec.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["delivery-receipt-id", b => {
        const obj = JSON.parse(b.files.get(deliveryFile).toString("utf8"));
        const actor = obj.actors.linwei;
        const firstKey = Object.keys(actor.receipts)[0];
        const val = actor.receipts[firstKey];
        delete actor.receipts[firstKey];
        actor.receipts["f".repeat(64)] = val;
        b.files.set(deliveryFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["history-baseline", b => {
        const obj = JSON.parse(b.files.get(baselineFile).toString("utf8"));
        obj.items = [];
        b.files.set(baselineFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["half-move-path", b => {
        const obj = JSON.parse(b.files.get(halfMovesFile).toString("utf8"));
        const firstKey = Object.keys(obj.moves)[0];
        obj.moves[firstKey] = "Archive/2026-09-13-归档/Docs/另一不同页面.md";
        b.files.set(halfMovesFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["remove-task", b => {
        const raw = b.files.get(targetTask.oldFile).toString("utf8");
        const stripped = raw.replace(targetTask.title, "已替换为另一标题");
        assert.notEqual(stripped, raw);
        b.files.set(targetTask.oldFile, Buffer.from(stripped, "utf8"));
      }],
      ["remove-comment", b => {
        assert.equal(b.files.delete(targetComment.oldFile), true);
      }],
      ["remove-decision", b => {
        assert.equal(b.files.delete(targetDec.oldFile), true);
      }],
      ["remove-message", b => {
        assert.equal(b.files.delete(targetMsg.oldFile), true);
      }],
      ["remove-lifecycle-op", b => {
        assert.equal(b.files.delete(targetOp.oldFile), true);
      }],
      ["swap-comment-answers", b => {
        const f1 = targetComment.answers[0].oldFile;
        const f2 = targetComment.answers[1].oldFile;
        const o1 = JSON.parse(b.files.get(f1).toString("utf8"));
        const o2 = JSON.parse(b.files.get(f2).toString("utf8"));
        const tmp = o1.patch.text;
        o1.patch.text = o2.patch.text;
        o2.patch.text = tmp;
        b.files.set(f1, Buffer.from(`${JSON.stringify(o1, null, 2)}\n`, "utf8"));
        b.files.set(f2, Buffer.from(`${JSON.stringify(o2, null, 2)}\n`, "utf8"));
      }],
      ["reorder-page-move-chain", b => {
        const [f1, f2] = movedPage.lifecycleFiles;
        const o1 = JSON.parse(b.files.get(f1).toString("utf8"));
        const o2 = JSON.parse(b.files.get(f2).toString("utf8"));
        const tmp = o1.at;
        o1.at = o2.at;
        o2.at = tmp;
        b.files.set(f1, Buffer.from(`${JSON.stringify(o1, null, 2)}\n`, "utf8"));
        b.files.set(f2, Buffer.from(`${JSON.stringify(o2, null, 2)}\n`, "utf8"));
      }],
      ["damage-message-record", b => {
        b.files.set(targetMsg.oldFile, Buffer.from("{damaged-json", "utf8"));
      }],
      ["vote-other-text", b => {
        const otherVote = targetDec.votes.find(v => v.choices.includes("other"));
        assert.ok(otherVote && otherVote.otherText, "open decision must include an other vote with text");
        const obj = JSON.parse(b.files.get(otherVote.oldFile).toString("utf8"));
        obj.patch.otherText = "替换为另一条自由填写意见";
        b.files.set(otherVote.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["history-before-after", b => {
        const activeHist = c.history.find(h => !h.packed);
        assert.ok(activeHist && activeHist.after.length > 0, "active history entry must expose after");
        const obj = JSON.parse(b.files.get(activeHist.oldFile).toString("utf8"));
        obj.before[0].priority = "low";
        obj.after[0].priority = "medium";
        b.files.set(activeHist.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["inbox-read-flag", b => {
        const obj = JSON.parse(b.files.get(deliveryFile).toString("utf8"));
        obj.actors.linwei.inbox[0].read = true;
        b.files.set(deliveryFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["conflict-base-and-line", b => {
        const cf = c.conflicts[0];
        assert.ok(cf && cf.base && cf.line > 0, "open conflict must expose base and line");
        const obj = JSON.parse(b.files.get(cf.oldFile).toString("utf8"));
        obj.base = "已篡改的基线文本";
        obj.line = 1;
        b.files.set(cf.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
      ["release-summary", b => {
        const rel = c.releases[0];
        assert.ok(rel && rel.summary, "release must expose summary");
        const obj = JSON.parse(b.files.get(rel.oldFile).toString("utf8"));
        obj.summary = "Changed release summary.";
        b.files.set(rel.oldFile, Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8"));
      }],
    ];

    for (const [label, mutate] of mutations) {
      const b = cloneBundle(baseBundle);
      mutate(b);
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

  it("keeps people free of unstored agent IDs, leaves missing-address recipients open, and resolves stage 2 exclusively to the tagged agent (blocker 3)", async () => {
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
    assert.deepEqual(missingMsg.readBy, []);
    assert.deepEqual(missingMsg.unreadBy, []);
    assert.equal(missingMsg.notify, false);
    assert.equal(missingMsg.wake, false);
    assert.equal(JSON.stringify(missingMsg).includes("Synthetic-Lite"), false, "core-06 stage 1 must not guess unstored agent model");
    assert.ok(Array.isArray(missingMsg.missing) && missingMsg.missing.length > 0, "core-06 stage 1 must name what is missing");

    const stage2Bundle = readStore("accident-notice-missing-address-stage2");
    const stage2Expected = readExpected("accident-notice-missing-address-stage2");
    const resolvedMsg = stage2Expected.collections.messages.find(m => m.oldId === "92000000-0000-4000-8000-000000000002");
    const humanControl = stage2Expected.collections.messages.find(m => m.oldId === "92000000-0000-4000-8000-000000000001");
    assert.ok(resolvedMsg, "stage 2 must keep the exact same notice ID");
    assert.equal(resolvedMsg.text, missingMsg.text);
    assert.equal(resolvedMsg.recipientsStatus, "resolved");
    assert.deepEqual(resolvedMsg.to, ["chenmo@Orbit Agent@Synthetic-Lite"]);
    assert.deepEqual(resolvedMsg.readBy, []);
    assert.deepEqual(resolvedMsg.unreadBy, []);
    assert.ok(humanControl && humanControl.unreadBy.includes("mayabrooks"), "human-addressed control notice must remain intact");

    const env = createBuildHost({ obsidianRoot: TRUNK_OBSIDIAN_ROOT, now: NOW, seed: 503 });
    try {
      const { notifiesMember, noticeRecipients } = env.requireFromBuild("orbit-core/collab/notices.js");
      const rec = JSON.parse(stage2Bundle.files.get(resolvedMsg.oldFile).toString("utf8"));
      const addr = JSON.parse(stage2Bundle.files.get(resolvedMsg.addressFile).toString("utf8"));
      const ids = noticeRecipients(rec, addr);
      assert.equal(ids.length, 1);
      assert.equal(ids[0].login, "chenmo");
      assert.equal(ids[0].agent?.model, "Synthetic-Lite");
      assert.equal(notifiesMember(rec, ids, "chenmo"), false, "stage 2 must not notify human chenmo");
      const controlRec = JSON.parse(stage2Bundle.files.get(humanControl.oldFile).toString("utf8"));
      const controlIds = noticeRecipients(controlRec, null);
      assert.equal(notifiesMember(controlRec, controlIds, "mayabrooks"), true, "human control must notify human mayabrooks");
    } finally {
      await env.host.dispose();
    }

    const dupBundle = cloneBundle(stage2Bundle);
    dupBundle.files.set(resolvedMsg.addressFile, Buffer.from(stage2Bundle.files.get(resolvedMsg.addressFile)));
    const dupProjected = await readTeamStore({
      obsidianRoot: TRUNK_OBSIDIAN_ROOT,
      bundle: dupBundle,
      now: NOW,
      description: stage2Expected.description,
      peopleMustStillSee: stage2Expected.peopleMustStillSee,
      knownReaderDefects: stage2Expected.knownReaderDefects,
    });
    assert.deepEqual(dupProjected, stage2Expected, "duplicate address-file delivery must be idempotent");
  });

  it("never guesses winner x in pack-deletions-first stage 1, exposes ended phase, and restores both decisions in stage 2 (blocker 4)", () => {
    const core07 = readExpected("accident-pack-deletions-first");
    const dec3 = core07.collections.decisions.find(d => d.oldId === "90000000-0000-4000-8000-000000000003");
    assert.ok(dec3, "decThird must exist in stage 1");
    assert.equal(dec3.outcome, null, "stage 1 must not fabricate winner x");
    assert.equal(dec3.phase, "ended");
    assert.equal(dec3.state, "ended");
    assert.equal(dec3.waiting, "owner");
    assert.equal(dec3.resolution, "open");
    assert.equal(core07.readerHealth.heldRecords, 1, "stage 1 must hold decSecond missing-open close");

    const stage2 = readExpected("accident-pack-deletions-first-stage2");
    const dec2S2 = stage2.collections.decisions.find(d => d.oldId === "90000000-0000-4000-8000-000000000002");
    const dec3S2 = stage2.collections.decisions.find(d => d.oldId === "90000000-0000-4000-8000-000000000003");
    assert.ok(dec2S2 && dec3S2, "stage 2 must restore both packed decisions");
    assert.equal(dec2S2.state, "concluded");
    assert.equal(dec2S2.outcome, "a");
    assert.equal(dec3S2.state, "concluded");
    assert.equal(dec3S2.outcome, "x");
    assert.equal(stage2.readerHealth.heldRecords, 0);
    assert.deepEqual(stage2.expectedWarnings, []);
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
    const expected = readExpected("team-dev23");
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

      const { composer } = req("orbit-core/ui/timeline.js");
      const box = env.host.dom.window.document.createElement("div");
      env.host.dom.window.document.body.appendChild(box);
      const comp = composer(box, { app: env.host.app, draftKey: "notice" });
      try {
        assert.equal(comp.value, expected.collections.deviceState.recoveryState.uiDrafts.notice.text);
        assert.ok(comp.value.length > 0, "composer must restore saved orbit-ui-draft:notice text");
      } finally {
        comp.dispose();
      }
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

  it("publishes FIXTURE_CLOCK, uses it by default, and keeps Personal projections invariant across different days (blocker 8)", async () => {
    assert.equal(FIXTURE_CLOCK, NOW);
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
          assert.equal(task.timestampsRecorded, false);
        }
      }
      assert.ok(expected.collections.tasks.some(t => t.state === "cancelled"), `${name} must include a cancelled Personal task`);
      assert.equal(
        expected.collections.tasks.some(t => t.oldId === "80000000-0000-4000-8000-000000000008"),
        false,
        `${name} cross-device deleted task must stay deleted`,
      );
    }
  });

  it("covers aged Team history: 2 event packs + post-pack edit, 2 history packs, renamed member, retired device, 2-step move, cancelled/archived tasks, and 12 legacy properties", () => {
    const aged = readExpected("team-dev23-aged");
    assert.deepEqual(aged.expectedWarnings, []);
    assert.deepEqual(aged.readerHealth, { journalErrors: 0, heldFiles: 0, heldRecords: 0 });

    const eventPacks = new Set(
      [...aged.collections.decisions, ...aged.collections.comments]
        .filter(r => r.oldFile.startsWith("Collaboration/log/packs/events/"))
        .map(r => r.oldFile),
    );
    assert.equal(eventPacks.size, 2, "aged store must contain 2 distinct event pack generations");

    const editedPacked = aged.collections.comments.find(c => c.oldId === "a3000000-0000-4000-8000-000000000001");
    assert.ok(editedPacked, "post-pack edited comment thread must survive");
    assert.equal(editedPacked.state, "open");
    assert.match(editedPacked.text, /第一代打包后的修订正文/);

    const historyPacks = new Set(
      aged.collections.history
        .filter(h => h.packed)
        .map(h => h.oldFile),
    );
    assert.equal(historyPacks.size, 2, "aged store must contain 2 distinct history pack generations");

    const maya = aged.collections.people.find(p => p.oldId === "mayabrooks");
    assert.equal(maya.name, "Maya Brooks");
    assert.ok(maya.aliases.includes("Maya B."), "renamed member must retain previous alias");

    const retired = aged.collections.devices.find(d => d.device === "11111111-1111-4111-8111-000000000099");
    assert.ok(retired && Date.parse(NOW) - Date.parse(retired.when) > 180 * 86400 * 1000, "retired device must be older than 180 days");

    assert.ok(aged.collections.tasks.some(t => t.state === "cancelled"), "aged store must include a cancelled Team task");
    assert.ok(aged.collections.tasks.some(t => t.archived === true), "aged store must include an archived Team task");

    const moved = aged.collections.pages.find(p => p.oldFile === "Docs/最终命名页.md");
    assert.ok(moved);
    assert.deepEqual(moved.previousPaths, ["Drafts/旧草案.md", "Docs/过渡页面.md"]);

    const legacyPage = aged.collections.pages.find(p => p.oldFile === "Docs/旧版属性样例.md");
    assert.ok(legacyPage && legacyPage.legacyProperties);
    for (const key of [
      "orbit_folder_token", "orbit_document_id", "orbit_published", "orbit_owner",
      "orbit_member", "orbit_editors", "orbit_reviewers", "orbit_review_round",
      "orbit_review_decision", "orbit_related", "orbit_period", "orbit_author",
    ]) {
      assert.ok(Object.hasOwn(legacyPage.legacyProperties, key), `aged store missing legacy property ${key}`);
    }
  });

  it("covers Team and Personal device/config overlays with all 6 managed files, retries, layout cache, split sections, drafts, and publish outbox/cache", () => {
    const teamOv = readExpected("team-dev23-device-overlay");
    assert.deepEqual(teamOv.expectedWarnings, []);
    assert.equal(teamOv.collections.teamConfig.teamRulesFiles.length, 6);
    for (const field of ["syncPolicy", "accessRules", "protectionRules", "layout", "projects", "registries"]) {
      assert.ok(teamOv.collections.teamConfig[field], `team overlay missing parsed ${field}`);
    }
    assert.ok(teamOv.collections.attachments.length >= 1);
    assert.ok(teamOv.collections.lifecycleActions.length >= 1);
    assert.ok(teamOv.collections.explorer.some(e => e.oldFile.startsWith(".split-explorer-history/")));
    const devFile = teamOv.collections.deviceState.syncDeviceFiles.find(f => f.oldId === "device.json");
    assert.equal(devFile?.values?.gitBinary, "/opt/homebrew/bin/git");
    assert.ok(teamOv.collections.deviceState.syncDeviceFiles.some(f => f.oldId === "local.json"));
    const rec = teamOv.collections.deviceState.recoveryState;
    assert.equal(rec.lifecycleRetries?.["b2000000-0000-4000-8000-000000000001"], "linwei");
    assert.ok(rec.verifiedLayout?.left && rec.verifiedLayout?.right);
    assert.ok(rec.workspaceAppliedAt > 0);
    assert.equal(rec.lastLogin, "linwei");
    assert.ok(rec.splitSections?.["split-explorer-sections:linwei"]);
    assert.ok(Array.isArray(rec.splitOwnHistory) && rec.splitOwnHistory.length >= 1);
    assert.equal(rec.splitHistoryPruned, "2026-06");
    assert.ok(rec.commentDrafts?.["orbit-decisions-drafts:linwei"]);
    assert.ok(Object.keys(rec.publishOutbox || {}).length >= 1);
    assert.ok(teamOv.collections.deviceState.rebuildableCaches.includes(".obsidian/plugins/orbit-projects/snapshots/handbook.json"));

    const persOv = readExpected("personal-0.0.12-device-overlay");
    assert.deepEqual(persOv.expectedWarnings, []);
    const pRec = persOv.collections.deviceState.recoveryState;
    assert.equal(pRec.publicationsCache?.sent?.length, 1);
    assert.equal(pRec.publicationsCache?.deleted?.length, 1);
    assert.equal(pRec.publicationsCache.deleted[0].id, "c2000000-0000-4000-8000-000000000001");
    assert.ok(pRec.uiDrafts?.choice?.text);
    assert.ok(pRec.commentDrafts?.compose);
    assert.ok(persOv.collections.deviceState.rebuildableCaches.includes(".obsidian/plugins/orbit-projects/snapshots/notes.json"));
  });

  it("keeps Personal 0.0.11, 0.0.12, and device-overlay projections invariant when read on two different days", async t => {
    const repoRoot = path.resolve(TRUNK_OBSIDIAN_ROOT, "..");
    if (!fs.existsSync(path.join(repoRoot, ".git"))) {
      const { host: h1 } = await openUnpackedObsidian("personal-0.0.12", { now: "2026-09-15T12:00:00.000Z" });
      const { host: h2 } = await openUnpackedObsidian("personal-0.0.12", { now: "2026-09-16T12:00:00.000Z" });
      try {
        assert.equal(new Date(h1.clock.now()).toISOString(), "2026-09-15T12:00:00.000Z");
        assert.equal(new Date(h2.clock.now()).toISOString(), "2026-09-16T12:00:00.000Z");
      } finally {
        await h1.dispose();
        await h2.dispose();
      }
      return;
    }

    const tmpTags = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-personal-clock-test-"));
    markTagsDir(tmpTags);
    t.after(() => removeMarkedTagsDir(tmpTags));
    extractBuildTags(tmpTags, ["personal-0.0.11", "personal-0.0.12"]);

    const cases = [
      ["personal-0.0.11", path.join(tmpTags, "personal-0.0.11", "Obsidian")],
      ["personal-0.0.12", path.join(tmpTags, "personal-0.0.12", "Obsidian")],
      ["personal-0.0.12-device-overlay", path.join(tmpTags, "personal-0.0.12", "Obsidian")],
    ];
    for (const [name, obsidianRoot] of cases) {
      const bundle = readStore(name);
      const expected = readExpected(name);
      const day1 = await readPersonalStore({
        obsidianRoot,
        bundle,
        now: "2026-09-15T12:00:00.000Z",
        description: expected.description,
        peopleMustStillSee: expected.peopleMustStillSee,
        knownReaderDefects: expected.knownReaderDefects,
      });
      const day2 = await readPersonalStore({
        obsidianRoot,
        bundle,
        now: "2026-09-16T12:00:00.000Z",
        description: expected.description,
        peopleMustStillSee: expected.peopleMustStillSee,
        knownReaderDefects: expected.knownReaderDefects,
      });
      assert.deepEqual(day1, expected, `${name} read on FIXTURE_CLOCK must match expected`);
      assert.deepEqual(day2.collections, day1.collections, `${name} collections must not change on another day`);
      assert.deepEqual(day2.readerHealth, day1.readerHealth);
      assert.equal(day2.referenceClock, "2026-09-16T12:00:00.000Z");
    }
  });

  it("proves every Team and Personal pluginSettings row survives its build reader unchanged and rejects invented keys", async t => {
    for (const name of ["team-dev20", "team-dev21", "team-dev22", "team-dev23", "team-mixed-dev20-dev23"]) {
      const exp = readExpected(name);
      const settings = exp.collections.deviceState.pluginSettings;
      assert.equal(settings.length, 9, `${name} must carry 9 Team pluginSettings`);
      assert.equal(settings.some(s => s.oldId === "orbit-decisions"), false);
      for (const row of settings) {
        assert.ok(row.validated && typeof row.validated === "object", `${name}/${row.oldId} must include validated output`);
        assertPluginSettingsSurvive(row.oldId, row.values, row.validated, { board: row.oldId === "orbit-board" });
      }
      assert.deepEqual(exp.collections.teamConfig.syncPolicy.plugins["orbit-board"].keys, ["layout"]);
    }

    const p11 = readExpected("personal-0.0.11").collections.deviceState.pluginSettings;
    const p12 = readExpected("personal-0.0.12").collections.deviceState.pluginSettings;
    const pOv = readExpected("personal-0.0.12-device-overlay").collections.deviceState.pluginSettings;
    assert.equal(p11.length, 5);
    assert.equal(p12.length, 6);
    assert.equal(pOv.length, 0);
    assert.equal(p11.some(s => ["orbit-board", "orbit-projects", "orbit-tweet-card"].includes(s.oldId)), false);
    assert.equal(p12.some(s => ["orbit-projects", "orbit-tweet-card"].includes(s.oldId)), false);
    assert.equal(p12.find(s => s.oldId === "orbit-board")?.values?.projectRoot, "Docs");
    for (const row of [...p11, ...p12]) {
      assert.ok(row.validated && typeof row.validated === "object");
      assertPluginSettingsSurvive(row.oldId, row.values, row.validated);
    }

    const baseTeam = readStore("team-dev23");
    const teamBadCases = [
      ["orbit-board.defaultView", b => b.files.set(".obsidian/plugins/orbit-board/data.json", Buffer.from(JSON.stringify({ defaultView: "list" })))],
      ["orbit-comments.marginIndicators", b => b.files.set(".obsidian/plugins/orbit-comments/data.json", Buffer.from(JSON.stringify({ marginIndicators: true })))],
      ["orbit-decisions", b => b.files.set(".obsidian/plugins/orbit-decisions/data.json", Buffer.from(JSON.stringify({ showArchived: false })))],
      ["orbit-diagrams.theme-auto", b => b.files.set(".obsidian/plugins/orbit-diagrams/data.json", Buffer.from(JSON.stringify({ theme: "auto" })))],
      ["orbit-tweet-card.top-level-theme", b => b.files.set(".obsidian/plugins/orbit-tweet-card/data.json", Buffer.from(JSON.stringify({ theme: "auto" })))],
      ["orbit-identity.schema-login", b => b.files.set(".obsidian/plugins/orbit-identity/data.json", Buffer.from(JSON.stringify({ schema: 1, login: "linwei", language: "en" })))],
    ];
    for (const [label, mutate] of teamBadCases) {
      const b = cloneBundle(baseTeam);
      mutate(b);
      await assert.rejects(
        () => readTeamStore({ obsidianRoot: TRUNK_OBSIDIAN_ROOT, bundle: b, now: NOW }),
        err => err instanceof Error,
        `Team reader must reject ${label}`,
      );
    }

    const repoRoot = path.resolve(TRUNK_OBSIDIAN_ROOT, "..");
    if (!fs.existsSync(path.join(repoRoot, ".git"))) return;
    const tmpTags = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-settings-check-"));
    markTagsDir(tmpTags);
    t.after(() => removeMarkedTagsDir(tmpTags));
    extractBuildTags(tmpTags, ["personal-0.0.11", "personal-0.0.12"]);

    const root11 = path.join(tmpTags, "personal-0.0.11", "Obsidian");
    const root12 = path.join(tmpTags, "personal-0.0.12", "Obsidian");
    const base11 = readStore("personal-0.0.11");
    const base12 = readStore("personal-0.0.12");
    const personalBadCases = [
      ["p12-textWidth", root12, base12, b => b.files.set(".obsidian/plugins/orbit-personal/data.json", Buffer.from(JSON.stringify({ textWidth: 760 })))],
      ["p12-pdf-margins", root12, base12, b => b.files.set(".obsidian/plugins/orbit-pdf/data.json", Buffer.from(JSON.stringify({ margins: "normal" })))],
      ["p12-projects", root12, base12, b => b.files.set(".obsidian/plugins/orbit-projects/data.json", Buffer.from(JSON.stringify({ defaultHost: "github.com" })))],
      ["p12-tweet-card", root12, base12, b => b.files.set(".obsidian/plugins/orbit-tweet-card/data.json", Buffer.from(JSON.stringify({ theme: "auto" })))],
      ["p11-board", root11, base11, b => b.files.set(".obsidian/plugins/orbit-board/data.json", Buffer.from(JSON.stringify({ projectRoot: "Docs" })))],
      ["p11-diagrams-auto", root11, base11, b => b.files.set(".obsidian/plugins/orbit-diagrams/data.json", Buffer.from(JSON.stringify({ theme: "auto" })))],
    ];
    for (const [label, root, base, mutate] of personalBadCases) {
      const b = cloneBundle(base);
      mutate(b);
      await assert.rejects(
        () => readPersonalStore({ obsidianRoot: root, bundle: b, now: NOW }),
        err => err instanceof Error,
        `Personal reader must reject ${label}`,
      );
    }

    const p12Exp = readExpected("personal-0.0.12");
    const padTask = p12Exp.collections.tasks.find(x => x.oldId === "80000000-0000-4000-8000-000000000004");
    assert.equal(padTask?.project, "个人知识库");
    assert.equal(padTask?.cycle, "2026-W38");
    assert.deepEqual(padTask?.related, ["80000000-0000-4000-8000-000000000002"]);
    assert.equal(padTask?.rank, 4096);
    for (const [field, nextVal] of [
      ["project", "乙项目"],
      ["cycle", "2026-W39"],
      ["related", ["80000000-0000-4000-8000-000000000001"]],
      ["rank", 8192],
    ]) {
      const b = cloneBundle(base12);
      const raw = b.files.get(padTask.oldFile).toString("utf8");
      const edited = raw.trim().split("\n").map(line => {
        const obj = JSON.parse(line);
        if (obj.values && obj.id === padTask.oldId) obj.values[field] = nextVal;
        return JSON.stringify(obj);
      }).join("\n") + "\n";
      b.files.set(padTask.oldFile, Buffer.from(edited, "utf8"));
      const proj = await readPersonalStore({
        obsidianRoot: root12,
        bundle: b,
        now: NOW,
        description: p12Exp.description,
        peopleMustStillSee: p12Exp.peopleMustStillSee,
        knownReaderDefects: p12Exp.knownReaderDefects,
      });
      assert.notDeepEqual(proj, p12Exp, `Personal task mutation ${field} must change expected projection`);
    }
  });
});
