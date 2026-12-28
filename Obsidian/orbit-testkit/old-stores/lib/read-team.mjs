import fs from "node:fs";
import path from "node:path";

import { parseYaml } from "../../obsidian/yaml.mjs";
import { unpackParsedStoreToDisk } from "./bundle.mjs";
import { createBuildHost } from "./env.mjs";
import { TEAM_MEMBERS } from "./fixtures-data.mjs";

const MEMBER_LOOKUP = new Map(TEAM_MEMBERS.map(m => [m.login, m]));

function hasFile(root, rel) {
  return fs.existsSync(path.resolve(root, rel));
}

function sortedBy(list, keyFn) {
  return [...list].sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

function mapTaskState(status) {
  if (status === "done") return "done";
  if (status === "canceled" || status === "cancelled") return "cancelled";
  if (status === "in-progress" || status === "in-review") return status;
  return "open";
}

function findEventFile(bundle, id) {
  const suffix = `/${id}.json`;
  for (const rel of [...bundle.files.keys()].sort()) {
    if (rel.startsWith("Collaboration/log/events/") && rel.endsWith(suffix)) return rel;
  }
  return "";
}

function findPackForEvent(bundle, eventId) {
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Collaboration/log/packs/events/") || !rel.endsWith(".json") || rel.endsWith(".index.json")) continue;
    try {
      const parsed = JSON.parse(bundle.files.get(rel).toString("utf8"));
      if (Array.isArray(parsed?.events) && parsed.events.some(ev => ev?.id === eventId)) return rel;
    } catch {}
  }
  return "";
}

function findHistoryFile(bundle, id) {
  const suffix = `/${id}.json`;
  for (const rel of [...bundle.files.keys()].sort()) {
    if (rel.startsWith("Collaboration/log/history/") && rel.endsWith(suffix)) return rel;
  }
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Collaboration/log/packs/history/") || !rel.endsWith(".json") || rel.endsWith(".index.json")) continue;
    try {
      const parsed = JSON.parse(bundle.files.get(rel).toString("utf8"));
      if (Array.isArray(parsed?.records) && parsed.records.some(rec => rec?.id === id)) return rel;
    } catch {}
  }
  return "";
}

export async function readTeamStore({
  obsidianRoot,
  bundle,
  now = "2026-09-15T12:00:00.000Z",
  description = "",
  peopleMustStillSee = null,
  knownReaderDefects = [],
}) {
  const env = createBuildHost({ obsidianRoot, now, seed: 999, appId: `read-${bundle.name}` });
  const { host, disk, requireFromBuild } = env;
  unpackParsedStoreToDisk(bundle, disk);
  for (const [key, value] of Object.entries(bundle.localStorage || {})) {
    host.app.saveLocalStorage(key, value);
  }

  try {
    const storeLayout = requireFromBuild("orbit-core/collab/store-layout.js");
    storeLayout.setStoreRoot(bundle.meta?.storeRoot || "Collaboration");
    storeLayout.setLayout(bundle.meta?.layout || 2);

    await host.start();
    await host.metadataCache.flush();

    const { adapter } = host.vault;
    const { Journal } = requireFromBuild("orbit-core/collab/journal.js");
    const { validateTeam, validateDevice } = requireFromBuild("orbit-core/collab/core-constants.js");
    const { decisionState } = requireFromBuild("orbit-core/collab/decisions-tally.js");
    const { scanMarkdown, validateScope } = requireFromBuild("orbit-core/collab/markdown.js");
    const { resolveAnchor } = requireFromBuild("orbit-core/collab/comment-anchor.js");
    const { AnchorHints } = requireFromBuild("orbit-collab-core/anchor-hints.js");
    const { HistoryStore } = requireFromBuild("orbit-collab-core/history-store.js");
    const { validNotice, validAddresses, noticeRecipients, shownUntil } = requireFromBuild("orbit-core/collab/notices.js");
    const { validRelease } = requireFromBuild("orbit-notify/src/releases.js");
    const { validPublication } = requireFromBuild("orbit-projects/src/publications.js");
    const { parse: parseBoardLayout, fileOwner: boardFileOwner } = requireFromBuild("orbit-collab-core/board-layout.js");
    const { validateStateFile } = requireFromBuild("orbit-core/storage/account-state.js");
    const { ConflictStore } = requireFromBuild("orbit-sync/src/conflicts.js");
    const { DeliveryStore } = requireFromBuild("orbit-notify/src/delivery-store.js");
    const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");
    const { DocumentLifecycle } = requireFromBuild("orbit-collab-core/document-lifecycle.js");
    const lifeMod = hasFile(obsidianRoot, "orbit-collab-core/lifecycle-records.js")
      ? requireFromBuild("orbit-collab-core/lifecycle-records.js")
      : requireFromBuild("orbit-collab-core/lifecycle-service.js");

    let teamObj = null;
    if (await adapter.exists("Collaboration/team/team.json")) {
      try {
        teamObj = validateTeam(JSON.parse(await adapter.read("Collaboration/team/team.json")));
      } catch {}
    }

    let scopeObj = null;
    if (await adapter.exists("Collaboration/team/scope.json")) {
      try {
        scopeObj = validateScope(JSON.parse(await adapter.read("Collaboration/team/scope.json")));
      } catch {}
    }

    const journal = new Journal({
      adapter,
      actor: () => "linwei",
      isAdmin: login => login === "linwei",
      team: () => teamObj || { tieBreaker: "", decisionFormat: 2 },
      checkIgnore: async () => false,
      externalDocument: () => ({ values: { owner: "linwei", permission: "team", editors: [] }, conflicts: {} }),
    });
    await journal.refresh();
    if (journal.coldTopicInfo?.size && typeof journal.warmTopics === "function") {
      await journal.warmTopics([...journal.coldTopicInfo.keys()]);
    } else if (journal.coldTopicInfo?.size && typeof journal.prepare === "function") {
      const allColdKeys = [];
      for (const info of journal.coldTopicInfo.values()) {
        for (const k of info.records || []) allColdKeys.push(k);
      }
      if (allColdKeys.length) await journal.prepare(() => allColdKeys);
    }

    const devices = [];
    if (await adapter.exists("Collaboration/state/devices")) {
      const devList = (await adapter.list("Collaboration/state/devices")).files || [];
      for (const rel of [...devList].sort()) {
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        try {
          const parsed = validateDevice(JSON.parse(await adapter.read(rel)), name);
          devices.push({
            oldId: `${parsed.login}--${parsed.device}`,
            oldFile: rel,
            who: parsed.login,
            device: parsed.device,
            build: parsed.build,
            when: parsed.at,
          });
        } catch {}
      }
    }

    const memberFolderByLogin = new Map();
    if (await adapter.exists("Collaboration/team/folders")) {
      for (const rel of ((await adapter.list("Collaboration/team/folders")).files || []).sort()) {
        try {
          const parsed = JSON.parse(await adapter.read(rel));
          if (parsed?.login && parsed?.folders?.member?.path) {
            memberFolderByLogin.set(parsed.login, parsed.folders.member.path);
          }
        } catch {}
      }
    }

    const journalMembers = new Map(journal.list("member").map(r => [r.id, r]));
    let rosterMembers = [];
    if (await adapter.exists("Collaboration/team/members.json")) {
      try {
        const parsed = JSON.parse(await adapter.read("Collaboration/team/members.json"));
        rosterMembers = Array.isArray(parsed?.members) ? parsed.members : [];
      } catch {}
    }
    const allLogins = [...new Set([...rosterMembers.map(m => m.id), ...journalMembers.keys()])].sort();
    const people = allLogins.map(login => {
      const card = journalMembers.get(login);
      const known = MEMBER_LOOKUP.get(login);
      const memberDevs = devices.filter(d => d.who === login).map(d => d.device).sort();
      return {
        oldId: login,
        oldFile: card?.history?.[0] ? (findEventFile(bundle, card.history[0].id) || "Collaboration/team/members.json") : "Collaboration/team/members.json",
        name: card?.values?.label || known?.name || login,
        role: known?.role || "member",
        folder: memberFolderByLogin.get(login) || "",
        agent: known ? { oldId: known.agent.id, name: known.agent.name, harness: known.agent.harness, model: known.agent.model } : null,
        devices: memberDevs,
      };
    });

    const scanMembers = people.map(p => ({ id: p.oldId, label: p.name }));
    const tasks = [];
    for (const file of host.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path))) {
      if (file.path.startsWith("Collaboration/") && !file.path.startsWith("Collaboration/records/tasks/")) continue;
      if (file.path.startsWith("Archive/")) continue;
      const raw = await host.vault.read(file);
      let scanned = [];
      try {
        scanned = scanMarkdown(file.path, raw, parseYaml, scanMembers);
      } catch {
        continue;
      }
      for (const rec of scanned) {
        if (rec.nativeKind === "mention" || rec.nativeKind === "request") continue;
        const origin = file.path.startsWith("Collaboration/records/tasks/")
          ? "single-task-note"
          : rec.nativeKind === "personal-task" || file.path.includes("任务与待办.md") || file.path.includes("已完成任务")
            ? "managed-note"
            : "note-checkbox";
        tasks.push({
          oldId: rec.id,
          oldFile: file.path,
          origin,
          title: rec.values?.title || "",
          state: mapTaskState(rec.values?.status),
          priority: rec.values?.priority || "none",
          who: rec.values?.owner || "",
          assignees: [...(rec.assignees || (rec.values?.assignee ? [rec.values.assignee] : []))].sort(),
          due: rec.values?.due || "",
          parent: rec.values?.parentId || null,
          blockedBy: [...(rec.values?.blockedBy || [])].sort(),
          relatedPages: [...new Set([...(rec.values?.links || []), ...(rec.values?.note ? [rec.values.note] : [])])].sort(),
          relatedDecisions: rec.values?.decisionId ? [rec.values.decisionId] : [],
          archived: Boolean(rec.values?.archived || file.path.includes("已完成任务")),
          when: rec.values?.createdAt || "",
          updatedAt: rec.values?.updatedAt || "",
          text: rec.values?.description || "",
        });
      }
    }

    const hints = new AnchorHints(host.app);
    await hints.load();

    const allComments = journal.list("comment");
    const allReactions = journal.list("reaction");
    const repliesByParent = new Map();
    const repliesByDocRoot = new Map();
    const commentsByDecision = new Map();
    for (const c of allComments) {
      if (c.values.decisionId) {
        const list = commentsByDecision.get(c.values.decisionId) || [];
        list.push(c);
        commentsByDecision.set(c.values.decisionId, list);
      } else if (c.values.parentId) {
        const list = repliesByParent.get(c.values.parentId) || [];
        list.push(c);
        repliesByParent.set(c.values.parentId, list);
        if (c.values.documentId) {
          const dlist = repliesByDocRoot.get(c.values.documentId) || [];
          dlist.push(c);
          repliesByDocRoot.set(c.values.documentId, dlist);
        }
      }
    }

    const reactionsByComment = new Map();
    for (const rx of allReactions) {
      const list = reactionsByComment.get(rx.values.commentId) || [];
      list.push({
        oldId: rx.id,
        who: rx.values.owner,
        value: rx.values.value,
      });
      reactionsByComment.set(rx.values.commentId, list);
    }

    const formatCommentFile = rec => {
      const firstEv = rec.history?.[0];
      if (!firstEv) return { oldFile: "", packed: false };
      const loose = findEventFile(bundle, firstEv.id);
      if (loose) return { oldFile: loose, packed: false };
      const pack = findPackForEvent(bundle, firstEv.id);
      return { oldFile: pack, packed: Boolean(pack) };
    };

    const comments = [];
    for (const root of sortedBy(allComments.filter(c => !c.values.parentId && !c.values.decisionId), c => c.id)) {
      const loc = formatCommentFile(root);
      const anchor = root.values.anchor;
      const page = anchor?.path || "";
      let anchorMoved = false;
      let anchorStatus = anchor ? "attached" : "none";
      if (anchor && page && (await adapter.exists(page))) {
        const raw = await adapter.read(page);
        const resolved = resolveAnchor(anchor, raw, hints.get(root.id));
        anchorStatus = resolved.status;
        if (anchor.kind === "range" && resolved.status === "attached" && resolved.from !== anchor.from) {
          anchorMoved = true;
        }
      }
      const rootReplies = sortedBy(repliesByDocRoot.get(root.id) || repliesByParent.get(root.id) || [], r => r.id);
      const adminEvent = root.history.find(ev => journal.adminReceipts?.has(ev.id));
      const adminReceipt = adminEvent ? journal.adminReceipts.get(adminEvent.id) : null;
      comments.push({
        oldId: root.id,
        oldFile: loc.oldFile,
        packed: loc.packed,
        page,
        quote: anchor?.quote || "",
        anchorMoved,
        anchorStatus,
        hintFiles: sortedBy(hints.get(root.id).map(h => `Collaboration/state/anchors/${h.topicId}--${h.writer}--${h.device}.json`), x => x),
        state: root.values.deleted ? "deleted" : root.values.resolved ? "resolved" : "open",
        who: root.values.owner,
        agent: root.values.agent ? { ...root.values.agent } : null,
        adminBy: adminReceipt?.admin || null,
        when: root.history?.[0]?.at || "",
        text: root.values.text ?? null,
        ...(Object.keys(root.conflicts || {}).length
          ? {
            fieldConflicts: Object.fromEntries(
              Object.keys(root.conflicts).sort().map(field => [
                field,
                root.conflicts[field].map(entry => ({
                  oldId: entry.event,
                  who: entry.actor,
                  when: entry.at,
                  value: entry.value,
                })),
              ]),
            ),
          }
          : {}),
        reactions: sortedBy(reactionsByComment.get(root.id) || [], r => r.oldId),
        answers: rootReplies.map(reply => {
          const rLoc = formatCommentFile(reply);
          return {
            oldId: reply.id,
            oldFile: rLoc.oldFile,
            packed: rLoc.packed,
            who: reply.values.owner,
            agent: reply.values.agent ? { ...reply.values.agent } : null,
            when: reply.history?.[0]?.at || "",
            text: reply.values.text,
          };
        }),
      });
    }
    hints.dispose();

    const decisions = [];
    for (const dec of sortedBy(journal.list("decision"), d => d.id)) {
      const loc = formatCommentFile(dec);
      const ballots = sortedBy(journal.decisionBallots(dec.id), b => b.id);
      const st = decisionState(dec, ballots, { team: teamObj || { tieBreaker: "", decisionFormat: 2 }, now: Date.parse(now) });
      const refPath = `Collaboration/records/decisions/${dec.id}.md`;
      const stateLabel = dec.archived
        ? "archived"
        : dec.values.status === "closed" || st.outcome
          ? "concluded"
          : "open";
      const decComments = sortedBy(commentsByDecision.get(dec.id) || [], c => c.id);
      decisions.push({
        oldId: dec.id,
        oldFile: loc.oldFile,
        referenceNote: (await adapter.exists(refPath)) ? refPath : null,
        packed: loc.packed,
        title: dec.values.title ?? null,
        text: dec.values.rationale ?? "",
        ...(Object.keys(dec.conflicts || {}).length
          ? {
            fieldConflicts: Object.fromEntries(
              Object.keys(dec.conflicts).sort().map(field => [
                field,
                dec.conflicts[field].map(entry => ({
                  oldId: entry.event,
                  who: entry.actor,
                  when: entry.at,
                  value: entry.value,
                })),
              ]),
            ),
          }
          : {}),
        state: stateLabel,
        outcome: st.outcome || dec.values.outcome || null,
        decidedBy: st.decidedBy || null,
        who: dec.values.owner,
        when: dec.history?.[0]?.at || "",
        closesAt: dec.values.closesAt || "",
        options: dec.values.options.map(o => ({ id: o.id, label: o.label })),
        votes: ballots.map(b => {
          const bLoc = formatCommentFile(b);
          return {
            oldId: b.id,
            oldFile: bLoc.oldFile,
            packed: bLoc.packed,
            who: b.values.owner,
            choices: [...b.values.choices],
            withdrawn: Boolean(b.values.withdrawn),
            when: b.history?.[0]?.at || "",
          };
        }),
        answers: decComments.map(c => {
          const cLoc = formatCommentFile(c);
          return {
            oldId: c.id,
            oldFile: cLoc.oldFile,
            packed: cLoc.packed,
            who: c.values.owner,
            when: c.history?.[0]?.at || "",
            text: c.values.text,
          };
        }),
      });
    }

    const purgedRecords = sortedBy(
      [...(journal.receipts?.values() || [])].map(r => ({
        oldId: r.id,
        oldFile: `Collaboration/log/purged/${r.id}.json`,
        who: r.actor,
        when: r.at,
        targets: r.entities.map(([kind, id]) => ({ kind, oldId: id })),
      })),
      x => x.oldId,
    );

    const accountState = [];
    const readNoticeMap = new Map();
    if (await adapter.exists("Collaboration/state/accounts")) {
      const acctFolders = (await adapter.list("Collaboration/state/accounts")).folders || [];
      for (const folder of [...acctFolders].sort()) {
        const files = (await adapter.list(folder)).files || [];
        for (const rel of [...files].sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const parsed = validateStateFile(JSON.parse(await adapter.read(rel)), name, { requireLogin: true });
            const entries = Object.fromEntries(
              Object.keys(parsed.entries).sort().map(k => [k, { value: parsed.entries[k][0], at: parsed.entries[k][1] }]),
            );
            accountState.push({
              oldId: `${parsed.login}/${parsed.namespace}--${parsed.device}`,
              oldFile: rel,
              who: parsed.login,
              device: parsed.device,
              namespace: parsed.namespace,
              entries,
            });
            if (parsed.namespace === "notify") {
              for (const [k, [val]] of Object.entries(parsed.entries)) {
                if (k.startsWith("read:notice:") && val === true) {
                  const nId = k.slice("read:notice:".length);
                  const set = readNoticeMap.get(nId) || new Set();
                  set.add(parsed.login);
                  readNoticeMap.set(nId, set);
                }
              }
            }
          } catch {}
        }
      }
    }

    const noticeAddressMap = new Map();
    if (await adapter.exists("Collaboration/records/notice-addresses")) {
      const months = (await adapter.list("Collaboration/records/notice-addresses")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const addr = validAddresses(JSON.parse(await adapter.read(rel)), name);
            if (addr) noticeAddressMap.set(addr.id, { path: rel, record: addr });
          } catch {}
        }
      }
    }

    const messages = [];
    const nowMs = Date.parse(now);
    if (await adapter.exists("Collaboration/records/notices")) {
      const months = (await adapter.list("Collaboration/records/notices")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const rec = validNotice(JSON.parse(await adapter.read(rel)), name);
            if (!rec) continue;
            const addrEntry = noticeAddressMap.get(rec.id) || null;
            const resolvedTo = noticeRecipients(rec, addrEntry?.record || null).map(i => (
              i.agent ? `${i.login}@${i.agent.harness}@${i.agent.model}` : i.login
            ));
            const readBy = [...(readNoticeMap.get(rec.id) || [])].sort();
            const targetLogins = rec.to[0] === "*" ? allLogins.filter(l => l !== rec.by) : [...rec.to];
            const unreadBy = targetLogins.filter(l => !readBy.includes(l)).sort();
            messages.push({
              oldId: rec.id,
              oldFile: rel,
              addressFile: addrEntry?.path || null,
              title: rec.title || "",
              text: rec.body,
              who: rec.by,
              agent: rec.agent ? { ...rec.agent } : null,
              to: resolvedTo,
              state: shownUntil(rec) <= nowMs ? "expired" : "active",
              readBy,
              unreadBy,
              when: rec.at,
              expires: rec.expires || "",
              pages: [...(rec.paths || [])],
              tasks: [...(rec.tasks || [])],
              decisions: [...(rec.decisions || [])],
            });
          } catch {}
        }
      }
    }

    const pageSettings = new Map();
    if (hasFile(obsidianRoot, "orbit-core/collab/document-store.js")) {
      const { openTaskStore, taskStoreOf } = requireFromBuild("orbit-core/collab/document-store.js");
      const closeStore = openTaskStore(host.app, {
        actor: () => "linwei",
        device: () => TEAM_MEMBERS[0].devices[0].id,
        isAdmin: login => login === "linwei",
      });
      const docStore = taskStoreOf(host.app);
      await docStore.whenReady();
      for (const file of host.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path))) {
        if (file.path.startsWith("Collaboration/")) continue;
        const info = docStore.read(file.path);
        if (info && (info.decisionId || info.documentId || info.priority !== "none" || info.permission !== "team" || info.editors?.length || info.assignees?.length)) {
          pageSettings.set(file.path, info);
        }
      }
      closeStore();
    } else if (hasFile(obsidianRoot, "orbit-core/storage/unified-store.js")) {
      const { createUnifiedStore } = requireFromBuild("orbit-core/storage/unified-store.js");
      const uStore = createUnifiedStore({
        adapter,
        folderOf: col => storeLayout.place(col),
        actor: () => "linwei",
        device: () => TEAM_MEMBERS[0].devices[0].id,
      });
      await uStore.load();
      for (const rec of uStore.listDocMeta()) {
        pageSettings.set(rec.path, rec);
      }
      uStore.dispose();
    }

    const docLifecycle = new DocumentLifecycle({ app: host.app });
    await docLifecycle.loadRecords();
    const docFacts = sortedBy(
      [...docLifecycle.records.values()].map(r => ({
        oldId: r.id,
        oldFile: storeLayout.recordAt("documents", r.id, r.at),
        event: r.event,
        page: r.path,
        to: r.to || "",
        documentId: r.documentId || "",
        who: r.by || "",
        when: r.at,
      })),
      x => `${x.when}:${x.oldId}`,
    );
    docLifecycle.dispose();

    const pages = [];
    const trackedPagePaths = new Set([
      ...pageSettings.keys(),
      ...docFacts.map(f => f.to || f.page),
      ...docFacts.map(f => f.page),
    ]);
    for (const p of [...trackedPagePaths].sort()) {
      const exists = await adapter.exists(p);
      const settings = pageSettings.get(p) || null;
      const relatedFacts = docFacts.filter(f => f.page === p || f.to === p);
      if (!settings && !relatedFacts.length) continue;
      const state = !exists
        ? "deleted"
        : p.startsWith("Archive/")
          ? "archived"
          : relatedFacts.some(f => f.event === "restored" && f.page === p)
            ? "restored"
            : "active";
      const previousPaths = [...new Set(relatedFacts.filter(f => f.event === "moved" && f.to === p).map(f => f.page))].sort();
      pages.push({
        oldId: settings?.documentId || relatedFacts.find(f => f.documentId)?.documentId || p,
        oldFile: p,
        previousPaths,
        state,
        permission: settings?.permission || "team",
        editors: [...(settings?.editors || [])].sort(),
        priority: settings?.priority || "none",
        assignees: [...(settings?.assignees || [])].sort(),
        linkedDecision: settings?.decisionId || null,
        lifecycleFiles: sortedBy([...new Set(relatedFacts.map(f => f.oldFile))], x => x),
      });
    }

    const lifecycleOps = [];
    if (await adapter.exists("Collaboration/log/lifecycle")) {
      const months = (await adapter.list("Collaboration/log/lifecycle")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          if (!rel.endsWith(".json")) continue;
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const op = lifeMod.parseOperation(await adapter.read(rel), name);
            lifecycleOps.push({
              oldId: op.id,
              oldFile: rel,
              action: op.action,
              state: op.state,
              who: op.actor,
              device: op.device,
              when: op.at,
              targets: op.documents.map(d => d.path),
              pendingItems: op.items.filter(i => !i.done).map(i => ({ kind: i.kind, oldId: i.id })),
            });
          } catch {}
        }
      }
    }

    const historyStore = new HistoryStore(adapter);
    await historyStore.refresh();
    const rawHistory = await historyStore.query("", 200);
    const history = sortedBy(
      rawHistory.map(rec => {
        const file = findHistoryFile(bundle, rec.id);
        return {
          oldId: rec.id,
          oldFile: file,
          packed: file.includes("/packs/"),
          action: rec.action,
          who: rec.actor,
          observedBy: rec.observedBy,
          when: rec.at,
          targetIds: [...(rec.ids || [])].sort(),
          note: rec.note || "",
        };
      }),
      x => `${x.when}:${x.oldId}`,
    );
    historyStore.dispose();

    const publications = [];
    if (await adapter.exists("Collaboration/records/publications")) {
      for (const rel of ((await adapter.list("Collaboration/records/publications")).files || []).sort()) {
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        try {
          const pub = validPublication(JSON.parse(await adapter.read(rel)), name);
          if (pub) {
            publications.push({
              oldId: pub.id,
              oldFile: rel,
              who: pub.by,
              when: pub.at,
              page: pub.page,
              repo: pub.repo,
              path: pub.path,
              pr: pub.pr,
            });
          }
        } catch {}
      }
    }

    const releases = [];
    if (await adapter.exists("Collaboration/records/releases")) {
      for (const rel of ((await adapter.list("Collaboration/records/releases")).files || []).sort()) {
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        try {
          const rec = validRelease(JSON.parse(await adapter.read(rel)), name);
          if (rec) {
            releases.push({
              oldId: `${rec.tool}-v${rec.version}`,
              oldFile: rel,
              tool: rec.tool,
              version: rec.version,
              build: rec.build,
              who: rec.by,
              when: rec.at,
              title: rec.title,
            });
          }
        } catch {}
      }
    }

    const whiteboards = [];
    if (await adapter.exists("Collaboration/state/boards/default")) {
      for (const rel of ((await adapter.list("Collaboration/state/boards/default")).files || []).sort()) {
        const name = rel.slice(rel.lastIndexOf("/") + 1);
        const owner = boardFileOwner(name);
        if (!owner) continue;
        try {
          const positions = parseBoardLayout(await adapter.read(rel)).map(n => ({ taskId: n.id, x: n.x, y: n.y, when: n.at }));
          whiteboards.push({
            oldId: `default/${owner.login}--${owner.device}`,
            oldFile: rel,
            who: owner.login,
            device: owner.device,
            positions: sortedBy(positions, p => p.taskId),
          });
        } catch {}
      }
    }

    const canvases = [];
    if (await adapter.exists("Collaboration/records/canvases")) {
      for (const rel of ((await adapter.list("Collaboration/records/canvases")).files || []).sort()) {
        if (!rel.endsWith(".canvas")) continue;
        try {
          const parsed = JSON.parse(await adapter.read(rel));
          canvases.push({
            oldId: rel.slice(rel.lastIndexOf("/") + 1, -".canvas".length),
            oldFile: rel,
            nodes: Array.isArray(parsed?.nodes) ? parsed.nodes.length : 0,
            edges: Array.isArray(parsed?.edges) ? parsed.edges.length : 0,
          });
        } catch {}
      }
    }

    const conflictStore = new ConflictStore({ app: host.app, conflictFolder: () => "Collaboration/state/conflicts" });
    await conflictStore.load();
    const conflicts = sortedBy(
      conflictStore.list().map(c => ({
        oldId: c.id,
        oldFile: `Collaboration/state/conflicts/${c.id}.json`,
        page: c.path,
        kind: c.kind,
        state: "open",
        ours: c.ours,
        theirs: c.theirs,
        oursBy: c.oursLogin,
        theirsBy: c.theirsLogin,
      })),
      x => x.oldId,
    );

    const explorer = [];
    if (await adapter.exists("Collaboration/log/explorer")) {
      const months = (await adapter.list("Collaboration/log/explorer")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          if (!rel.endsWith(".jsonl")) continue;
          const entries = splitHistory.parseHistory(await adapter.read(rel));
          for (const entry of entries) {
            explorer.push({
              oldId: entry.id,
              oldFile: rel,
              device: entry.device,
              when: entry.time,
              action: entry.type,
              from: entry.from || "",
              to: entry.to || "",
            });
          }
        }
      }
    }

    const diagnostics = [];
    if (await adapter.exists("Collaboration/log/diagnostics")) {
      const months = (await adapter.list("Collaboration/log/diagnostics")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          if (!rel.endsWith(".jsonl")) continue;
          const rows = (await adapter.read(rel)).split("\n").filter(Boolean).map(line => {
            try { return JSON.parse(line); } catch { return null; }
          }).filter(Boolean);
          const name = rel.slice(rel.lastIndexOf("/") + 1, -".jsonl".length);
          const [who = "", device = ""] = name.split("--");
          diagnostics.push({
            oldId: name,
            oldFile: rel,
            who,
            device,
            count: rows.length,
          });
        }
      }
    }

    const reports = [];
    if (await adapter.exists("Collaboration/reports")) {
      for (const rel of ((await adapter.list("Collaboration/reports")).files || []).sort()) {
        if (!rel.endsWith(".md")) continue;
        const raw = await adapter.read(rel);
        const heading = /^#\s+(.+)$/m.exec(raw)?.[1]?.trim() || "";
        reports.push({
          oldId: rel.slice(rel.lastIndexOf("/") + 1, -".md".length),
          oldFile: rel,
          title: heading,
        });
      }
    }

    const views = sortedBy(
      journal.list("view").map(v => ({
        oldId: v.id,
        oldFile: formatCommentFile(v).oldFile,
        name: v.values.name,
        who: v.values.owner,
        groupBy: v.values.groupBy,
        sortBy: v.values.sortBy,
        filters: { ...v.values.filters },
      })),
      v => v.oldId,
    );

    const pluginSettings = [];
    if (await adapter.exists(".obsidian/plugins")) {
      for (const pluginFolder of ((await adapter.list(".obsidian/plugins")).folders || []).sort()) {
        const dataPath = `${pluginFolder}/data.json`;
        if (!(await adapter.exists(dataPath))) continue;
        const pluginId = pluginFolder.slice(pluginFolder.lastIndexOf("/") + 1);
        try {
          pluginSettings.push({
            oldId: pluginId,
            oldFile: dataPath,
            values: JSON.parse(await adapter.read(dataPath)),
          });
        } catch {}
      }
    }

    const delivery = [];
    if (await adapter.exists(".obsidian/plugins/orbit-notify/delivery")) {
      for (const devDir of ((await adapter.list(".obsidian/plugins/orbit-notify/delivery")).folders || []).sort()) {
        const devId = devDir.slice(devDir.lastIndexOf("/") + 1);
        const statePath = `${devDir}/state.json`;
        if (!(await adapter.exists(statePath))) continue;
        const store = new DeliveryStore({
          folder: disk.at(devDir),
          initial: () => ({ schema: 3, actors: {} }),
          readData: () => ({ schema: 3, actors: {} }),
          writeData: async () => {},
        });
        try {
          const loaded = await store.load();
          delivery.push({
            oldId: devId,
            oldFile: statePath,
            actors: Object.keys(loaded.actors || {}).sort(),
            seenCount: Object.values(loaded.actors || {}).reduce((sum, a) => sum + Object.keys(a?.receipts || {}).length, 0),
          });
        } catch {}
      }
    }

    const syncState = [];
    if (await adapter.exists(".git/orbit-sync")) {
      for (const rel of ((await adapter.list(".git/orbit-sync")).files || []).sort()) {
        syncState.push({
          oldId: rel.slice(".git/orbit-sync/".length),
          oldFile: rel,
          bytes: bundle.files.get(rel)?.length ?? 0,
        });
      }
    }

    const teamConfig = {
      scopeFile: (await adapter.exists("Collaboration/team/scope.json")) ? "Collaboration/team/scope.json" : null,
      teamFile: (await adapter.exists("Collaboration/team/team.json")) ? "Collaboration/team/team.json" : null,
      tieBreaker: teamObj?.tieBreaker || "",
      decisionFormat: teamObj?.decisionFormat || 1,
      watchedFolders: scopeObj ? [...scopeObj.watchedFolders] : [],
      excludedFolders: scopeObj ? [...scopeObj.excludedFolders] : [],
      rosterSource: scopeObj?.rosterSource || "",
      sectionRulesFile: (await adapter.exists(".split-explorer")) ? ".split-explorer" : null,
      teamRulesFiles: (await adapter.exists("Tools/obsidian"))
        ? ((await adapter.list("Tools/obsidian")).files || []).sort()
        : [],
    };

    const journalDiagnostics = journal.errors();
    const journalHeld = journal.held();
    journal.dispose();

    return {
      store: bundle.name,
      edition: "team",
      build: bundle.meta?.build || "",
      layout: bundle.meta?.layout || 2,
      storeRoot: bundle.meta?.storeRoot || "Collaboration",
      description,
      peopleMustStillSee,
      knownReaderDefects,
      collections: {
        people: sortedBy(people, x => x.oldId),
        devices: sortedBy(devices, x => x.oldId),
        tasks: sortedBy(tasks, x => `${x.oldFile}:${x.oldId}`),
        comments: sortedBy(comments, x => x.oldId),
        decisions: sortedBy(decisions, x => x.oldId),
        messages: sortedBy(messages, x => x.oldId),
        pages: sortedBy(pages, x => x.oldFile),
        lifecycleOps: sortedBy(lifecycleOps, x => x.oldId),
        purged: purgedRecords,
        history,
        publications: sortedBy(publications, x => x.oldId),
        releases: sortedBy(releases, x => x.oldId),
        views,
        accountState: sortedBy(accountState, x => x.oldId),
        whiteboards: sortedBy(whiteboards, x => x.oldId),
        canvases: sortedBy(canvases, x => x.oldId),
        conflicts: sortedBy(conflicts, x => x.oldId),
        explorer: sortedBy(explorer, x => `${x.when}:${x.oldId}`),
        diagnostics: sortedBy(diagnostics, x => x.oldId),
        reports: sortedBy(reports, x => x.oldId),
        teamConfig,
        deviceState: {
          pluginSettings: sortedBy(pluginSettings, x => x.oldId),
          delivery: sortedBy(delivery, x => x.oldId),
          syncState: sortedBy(syncState, x => x.oldId),
          localStorage: Object.fromEntries(Object.keys(bundle.localStorage || {}).sort().map(k => [k, bundle.localStorage[k]])),
          secretRefs: Object.keys(bundle.secretStorage || {}).sort(),
        },
      },
      readerHealth: {
        journalErrors: journalDiagnostics.length,
        heldFiles: journalHeld.files.length,
        heldRecords: journalHeld.records.length,
      },
    };
  } finally {
    await host.dispose();
  }
}
