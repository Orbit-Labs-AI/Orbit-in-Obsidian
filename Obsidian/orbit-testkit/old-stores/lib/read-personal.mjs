import fs from "node:fs";
import path from "node:path";

import { unpackParsedStoreToDisk } from "./bundle.mjs";
import { assertPluginSettingsSurvive, createBuildHost } from "./env.mjs";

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

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, stableJson(value[k])]));
  }
  return value;
}

function parseSectionRules(raw) {
  return String(raw || "")
    .split("\n")
    .map(l => l.trim())
    .filter(l => l && !l.startsWith("#"))
    .map(line => {
      const idx = line.indexOf(":");
      if (idx < 0) return { pattern: line, section: "" };
      return { pattern: line.slice(0, idx).trim(), section: line.slice(idx + 1).trim() };
    });
}

function mapTaskState(status) {
  if (status === "done") return "done";
  if (status === "canceled" || status === "cancelled") return "cancelled";
  if (status === "in-progress" || status === "in-review") return status;
  return "open";
}

function findTaskDbFile(bundle, taskId) {
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Orbit/data/tasks/") || !rel.endsWith(".jsonl")) continue;
    const text = bundle.files.get(rel).toString("utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed?.id === taskId && (parsed?.op === "create" || parsed?.op === "migrate")) return rel;
      } catch {}
    }
  }
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Orbit/data/tasks/") || !rel.endsWith(".jsonl")) continue;
    const text = bundle.files.get(rel).toString("utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed?.id === taskId) return rel;
      } catch {}
    }
  }
  return "Orbit/data/tasks";
}

function findCommentFile(bundle, eventId) {
  const suffix = `/${eventId}.json`;
  for (const rel of [...bundle.files.keys()].sort()) {
    if (rel.startsWith("Orbit/data/comments/") && rel.endsWith(suffix)) return rel;
  }
  return "";
}

function findHistoryFile(bundle, entry) {
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Orbit/data/history/") || !rel.endsWith(".jsonl")) continue;
    const text = bundle.files.get(rel).toString("utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed?.id === entry.id && parsed?.at === entry.at && parsed?.event === entry.event) return rel;
      } catch {}
    }
  }
  return "";
}

function findLifecycleOpFile(bundle, opId) {
  for (const rel of [...bundle.files.keys()].sort()) {
    if (!rel.startsWith("Orbit/data/state/lifecycle-ops")) continue;
    try {
      const list = JSON.parse(bundle.files.get(rel).toString("utf8"));
      if (Array.isArray(list) && list.some(item => item?.id === opId)) return rel;
    } catch {}
  }
  return "";
}

export async function readPersonalStore({
  obsidianRoot,
  bundle,
  now = "2026-09-15T12:00:00.000Z",
  description = "",
  peopleMustStillSee = null,
  knownReaderDefects = [],
}) {
  const env = createBuildHost({ obsidianRoot, now, seed: 998, appId: `read-${bundle.name}` });
  const { host, disk, requireFromBuild } = env;
  unpackParsedStoreToDisk(bundle, disk);
  for (const [key, value] of Object.entries(bundle.localStorage || {})) {
    host.app.saveLocalStorage(key, value);
  }

  let ws = null;
  let commentService = null;
  let choiceService = null;
  let lifecycleService = null;
  try {
    await host.start();
    await host.metadataCache.flush();

    const { adapter } = host.vault;
    const storeLayout = requireFromBuild("orbit-personal/core/store-layout.js");
    const { WorkspaceService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/workspace.js");
    const { CommentService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/comment-service.js");
    const { ChoiceService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/choice-service.js");
    const { LifecycleService } = requireFromBuild("orbit-personal/plugins/orbit-personal/src/lifecycle-service.js");
    const boardLayout = requireFromBuild("orbit-personal/plugins/orbit-personal/src/board-layout.js");
    const bindingsMod = requireFromBuild("orbit-personal/plugins/orbit-projects/src/bindings.js");
    const { loadBindings } = bindingsMod;
    const { validateStateFile } = requireFromBuild("orbit-core/storage/account-state.js");
    const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");

    const deviceIdFromStorage = typeof bundle.localStorage?.["orbit-personal-device"] === "string"
      ? bundle.localStorage["orbit-personal-device"]
      : "22222222-2222-4222-8222-000000000001";

    const pluginStub = {
      app: host.app,
      settings: { language: "zh-CN", remindersEnabled: true },
      deviceId: () => deviceIdFromStorage,
      setIssue: () => {},
      registerEvent: () => {},
      logger: { warn: () => {}, error: () => {}, info: () => {} },
    };

    ws = new WorkspaceService(pluginStub);
    pluginStub.workspaceService = ws;
    await ws.start();

    choiceService = new ChoiceService(pluginStub);
    pluginStub.choiceService = choiceService;
    await choiceService.start();

    commentService = new CommentService(pluginStub);
    pluginStub.commentService = commentService;
    await commentService.start();

    lifecycleService = new LifecycleService(pluginStub);
    pluginStub.lifecycleService = lifecycleService;
    await lifecycleService.ensureLoaded();

    const deviceSet = new Set();
    const recordDevice = id => {
      if (typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
        deviceSet.add(id);
      }
    };
    recordDevice(deviceIdFromStorage);
    for (const rel of bundle.files.keys()) {
      const mTask = /\/local--([0-9a-f-]+)\.jsonl$/.exec(rel);
      if (mTask) recordDevice(mTask[1]);
      const mHist = /^Orbit\/data\/(?:history|explorer)\/\d{4}-\d{2}\/([0-9a-f-]+)\.jsonl$/.exec(rel);
      if (mHist) recordDevice(mHist[1]);
      const stateInfo = storeLayout.stateFileOf(rel);
      if (stateInfo) recordDevice(stateInfo.device);
    }
    const devices = [...deviceSet].sort().map(id => ({ oldId: id }));

    const tasks = sortedBy(
      ws.list({ includeArchived: true }).map(rec => {
        const origin = rec.source?.kind === "db"
          ? "task-db"
          : rec.source?.kind === "document-task"
            ? "document-task"
            : rec.source?.kind === "checkbox"
              ? "note-checkbox"
              : rec.source?.kind || "task-db";
        const oldFile = rec.source?.kind === "db"
          ? findTaskDbFile(bundle, rec.id)
          : (rec.source?.path || "");
        const timestampsRecorded = origin === "task-db";
        return {
          oldId: rec.id,
          oldFile,
          origin,
          title: rec.values.title,
          state: mapTaskState(rec.values.status),
          priority: rec.values.priority || "none",
          due: rec.values.due || "",
          parent: rec.values.parentId || null,
          blockedBy: [...(rec.values.blockedBy || [])].sort(),
          related: [...(rec.values.related || [])].sort(),
          labels: [...(rec.values.labels || [])].sort(),
          project: rec.values.project || "",
          cycle: rec.values.cycle || "",
          rank: Number.isFinite(rec.values.rank) ? rec.values.rank : 0,
          relatedPages: [...new Set([rec.values.note, ...(rec.values.links || [])].filter(Boolean))].sort(),
          archived: Boolean(rec.values.archived),
          timestampsRecorded,
          when: timestampsRecorded ? (rec.values.createdAt || "") : "",
          updatedAt: timestampsRecorded ? (rec.values.updatedAt || "") : "",
          text: rec.values.description || "",
        };
      }),
      t => `${t.oldFile}:${t.oldId}`,
    );

    const threadList = [];
    let cursor = undefined;
    for (let page = 0; page < 20; page += 1) {
      const res = await commentService.threads({ state: "all", limit: 100, ...(cursor ? { cursor } : {}) });
      threadList.push(...res.threads);
      if (!res.next) break;
      cursor = res.next;
    }
    const comments = sortedBy(
      threadList.map(th => {
        const root = commentService.rootOf(th.id);
        const rootFile = root?.history?.[0] ? findCommentFile(bundle, root.history[0].id) : "";
        const replyRecords = commentService.repliesOf(th.id);
        const answers = sortedBy(
          replyRecords.map(rep => ({
            oldId: rep.id,
            oldFile: rep.history?.[0] ? findCommentFile(bundle, rep.history[0].id) : "",
            agent: rep.values.agent ? { harness: rep.values.agent.harness, model: rep.values.agent.model } : null,
            when: rep.createdAt || rep.history?.[0]?.at || "",
            text: rep.values.text || "",
          })),
          r => `${r.when}:${r.oldId}`,
        );
        const rawAnchor = root?.values?.anchor || {};
        const anchorStatus = th.anchor?.detached
          ? "detached"
          : (th.anchor?.status === "moved" || th.anchor?.status === "exact" ? "attached" : (th.anchor?.status || "unknown"));
        const anchorMoved = th.anchor?.status === "moved";
        return {
          oldId: th.id,
          oldFile: rootFile,
          page: th.path || rawAnchor.path || "",
          quote: rawAnchor.quote || "",
          anchorMoved,
          anchorStatus,
          state: th.state === "resolved" ? "resolved" : "open",
          agent: root?.values?.agent ? { harness: root.values.agent.harness, model: root.values.agent.model } : null,
          when: root?.createdAt || root?.history?.[0]?.at || "",
          text: root?.values?.text || "",
          answers,
        };
      }),
      c => c.oldId,
    );

    const choices = sortedBy(
      choiceService.list({ includeDeleted: true }).map(ch => ({
        oldId: ch.id,
        oldFile: `Orbit/data/choices/${ch.id}.json`,
        title: ch.title,
        text: ch.context || "",
        state: ch.deleted ? "deleted" : ch.status,
        chosenOption: ch.chosenId || null,
        rationale: ch.rationale || "",
        priority: ch.priority || "none",
        revisitAt: ch.revisitAt || "",
        when: ch.createdAt || "",
        updatedAt: ch.updatedAt || "",
        options: ch.options.map(opt => ({ id: opt.id, label: opt.label, pros: opt.pros || "", cons: opt.cons || "" })),
        links: {
          notes: [...(ch.links?.notes || [])].sort(),
          tasks: [...(ch.links?.tasks || [])].sort(),
          choices: [...(ch.links?.choices || [])].sort(),
        },
      })),
      c => c.oldId,
    );

    const lifecycleOps = sortedBy(
      [...lifecycleService.ops.values()].map(op => {
        const oldFile = findLifecycleOpFile(bundle, op.id);
        const parsedState = storeLayout.stateFileOf(oldFile);
        const moves = (op.moves || []).map(m => ({ from: m.from, to: m.to || "", back: Boolean(m.back) }));
        const state = op.state === "started"
          ? "partial"
          : op.returning
            ? "returning"
            : moves.length > 0 && moves.every(m => m.back)
              ? "restored"
              : "applied";
        return {
          oldId: op.id,
          oldFile,
          action: op.action,
          state,
          device: parsedState?.device || "",
          when: op.at || "",
          targets: moves.map(m => m.from).sort(),
          moves,
        };
      }),
      o => o.oldId,
    );

    const attachments = sortedBy(
      (lifecycleService.manifest?.assets || []).map(asset => ({
        oldId: asset.path,
        oldFile: "Orbit/data/attachments.json",
        originalNames: [...(asset.original_names || [])].sort(),
        relatedPages: [...(asset.related_notes || [])].sort(),
        bytes: asset.bytes || 0,
      })),
      a => a.oldId,
    );

    const historyRows = await ws.history("", 500);
    const history = sortedBy(
      historyRows.map(entry => ({
        oldId: `${entry.id}@${entry.at}@${entry.event}`,
        oldFile: findHistoryFile(bundle, entry),
        action: entry.event,
        targetId: entry.id,
        when: entry.at,
        before: entry.before || null,
        after: entry.after || null,
      })),
      h => `${h.when}:${h.oldId}`,
    );

    const projectsRaw = await loadBindings(host.vault);
    const projects = sortedBy(
      projectsRaw.map(p => ({
        oldId: p.id,
        oldFile: "Orbit/projects.json",
        name: p.name,
        repo: p.repo,
        folder: p.folder,
        branch: p.branch,
        host: p.host,
        isDefault: Boolean(p.isDefault),
      })),
      p => p.oldId,
    );

    const pubRead = typeof bindingsMod.readPublications === "function"
      ? await bindingsMod.readPublications(host.vault)
      : { records: await bindingsMod.loadPublications(host.vault), unreadable: [] };
    const publications = sortedBy(
      pubRead.records.map(pub => ({
        oldId: pub.id,
        oldFile: `Orbit/data/publications/${pub.id}.json`,
        when: pub.updatedAt,
        page: pub.path,
        repo: pub.repo,
        kind: pub.kind,
        number: pub.number,
        title: pub.title,
        url: pub.url,
      })),
      p => p.oldId,
    );

    const whiteboards = [];
    const accountState = [];
    if (await adapter.exists("Orbit/data/state")) {
      for (const rel of ((await adapter.list("Orbit/data/state")).files || []).sort()) {
        const info = storeLayout.stateFileOf(rel);
        if (!info) continue;
        if (info.name === boardLayout.STATE_NAME && info.extension === boardLayout.STATE_EXTENSION) {
          const parsedNodes = boardLayout.parse(await adapter.read(rel));
          whiteboards.push({
            oldId: `${info.name}--${info.device}`,
            oldFile: rel,
            device: info.device,
            positions: sortedBy(parsedNodes, n => n.id).map(n => ({ taskId: n.id, x: n.x, y: n.y, when: n.at })),
          });
        } else if ((info.name === "notify" || info.name === "personal") && info.extension === "json") {
          try {
            const parsed = validateStateFile(JSON.parse(await adapter.read(rel)), `${info.name}--${info.device}.json`, { requireLogin: false });
            if (!parsed) continue;
            const entries = {};
            for (const k of Object.keys(parsed.entries || {}).sort()) {
              const e = parsed.entries[k];
              entries[k] = Array.isArray(e) ? { value: e[0], at: e[1] } : { value: e.v, at: e.t };
            }
            accountState.push({
              oldId: `${info.name}--${info.device}`,
              oldFile: rel,
              device: info.device,
              namespace: info.name,
              entries,
            });
          } catch {}
        }
      }
    }

    const canvases = [];
    if (await adapter.exists("Orbit/画布")) {
      for (const rel of ((await adapter.list("Orbit/画布")).files || []).sort()) {
        if (!rel.endsWith(".canvas")) continue;
        try {
          const parsed = JSON.parse(await adapter.read(rel));
          canvases.push({
            oldId: rel.slice(rel.lastIndexOf("/") + 1, -".canvas".length),
            oldFile: rel,
            nodes: Array.isArray(parsed.nodes) ? parsed.nodes.length : 0,
            edges: Array.isArray(parsed.edges) ? parsed.edges.length : 0,
          });
        } catch {}
      }
    }

    const explorer = [];
    if (await adapter.exists("Orbit/data/explorer")) {
      for (const month of ((await adapter.list("Orbit/data/explorer")).folders || []).sort()) {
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
    const diagDir = ".obsidian/plugins/orbit-personal/diagnostics";
    if (await adapter.exists(diagDir)) {
      for (const rel of ((await adapter.list(diagDir)).files || []).sort()) {
        if (!rel.endsWith(".jsonl")) continue;
        const rows = (await adapter.read(rel)).split("\n").filter(Boolean).map(line => {
          try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean);
        diagnostics.push({
          oldId: rel.slice(rel.lastIndexOf("/") + 1, -".jsonl".length),
          oldFile: rel,
          count: rows.length,
        });
      }
    }

    const hasDeviceFileMod = hasFile(obsidianRoot, "orbit-personal/plugins/orbit-notify/src/device-file.js");
    const readPersonalPluginSettings = async (pluginId, rawValues) => {
      switch (pluginId) {
        case "orbit-personal": {
          const PersonalPlugin = requireFromBuild("orbit-personal/plugins/orbit-personal/src/plugin.js");
          const ctx = { loadData: async () => rawValues, setIssue() {}, disposed: true };
          await PersonalPlugin.prototype.loadSettings.call(ctx);
          return ctx.settings;
        }
        case "orbit-pdf": {
          const PdfPlugin = requireFromBuild("orbit-personal/plugins/orbit-pdf/src/plugin.js");
          const ctx = { loadData: async () => rawValues, app: { vault: { getConfig: () => null } } };
          await PdfPlugin.prototype.loadSettings.call(ctx);
          return ctx.settings;
        }
        case "orbit-board": {
          const BoardPlugin = requireFromBuild("orbit-personal/plugins/orbit-board/src/plugin.js");
          if (typeof BoardPlugin.prototype.loadProjectRoot !== "function") {
            throw new Error("Plugin orbit-board does not read data.json in this build");
          }
          const ctx = { loadData: async () => rawValues };
          await BoardPlugin.prototype.loadProjectRoot.call(ctx);
          return { projectRoot: ctx.projectRoot };
        }
        case "orbit-diagrams": {
          const DiagramsPlugin = requireFromBuild("orbit-personal/plugins/orbit-diagrams/src/plugin.js");
          if (typeof DiagramsPlugin.prototype.onExternalSettingsChange === "function") {
            const ctx = {
              unloaded: false,
              settings: {},
              loadData: async () => rawValues,
              refreshTheme() {},
              redrawSettings() {},
            };
            await DiagramsPlugin.prototype.onExternalSettingsChange.call(ctx);
            return ctx.settings;
          }
          const liveSym = Symbol.for("orbit-personal-diagrams.live");
          const prevLive = globalThis[liveSym];
          const stop = Symbol("stop-diagrams-onload");
          const runOnload = async data => {
            const ctx = {
              loadData: async () => data,
              applyTheme() { throw stop; },
            };
            try {
              await DiagramsPlugin.prototype.onload.call(ctx);
            } catch (err) {
              if (err !== stop) throw err;
            }
            return ctx.settings;
          };
          try {
            const defaults = await runOnload(null);
            for (const [k, v] of Object.entries(rawValues || {})) {
              if (!Object.hasOwn(defaults, k) || typeof v !== typeof defaults[k]) {
                throw new Error(`Plugin setting orbit-diagrams.${k} is not accepted in this build`);
              }
            }
            return await runOnload(rawValues);
          } finally {
            if (prevLive === undefined) delete globalThis[liveSym];
            else globalThis[liveSym] = prevLive;
          }
        }
        case "orbit-notify": {
          const { Delivery } = requireFromBuild("orbit-personal/plugins/orbit-notify/src/todos.js");
          const deliverySvc = new Delivery({ run() {} }, hasDeviceFileMod ? { settings: rawValues } : rawValues);
          return hasDeviceFileMod
            ? deliverySvc.config
            : { ...deliverySvc.config, notices: deliverySvc.list, receipts: deliverySvc.receipts };
        }
        case "orbit-split-explorer": {
          const { sanitizeCoreSettings } = requireFromBuild("orbit-core/split-explorer/settings-core.js");
          return sanitizeCoreSettings(rawValues);
        }
        default:
          throw new Error(`Plugin ${pluginId} does not read data.json in this build`);
      }
    };

    const pluginSettings = [];
    if (await adapter.exists(".obsidian/plugins")) {
      for (const pluginFolder of ((await adapter.list(".obsidian/plugins")).folders || []).sort()) {
        const dataPath = `${pluginFolder}/data.json`;
        if (!(await adapter.exists(dataPath))) continue;
        const pluginId = pluginFolder.slice(pluginFolder.lastIndexOf("/") + 1);
        const rawValues = JSON.parse(await adapter.read(dataPath));
        const validated = await readPersonalPluginSettings(pluginId, rawValues);
        assertPluginSettingsSurvive(pluginId, rawValues, validated);
        pluginSettings.push({
          oldId: pluginId,
          oldFile: dataPath,
          values: stableJson(rawValues),
          validated: stableJson(validated),
        });
      }
    }

    const delivery = [];
    const deliveryDir = ".obsidian/plugins/orbit-notify/delivery";
    if (await adapter.exists(deliveryDir)) {
      const readDeviceJson = hasFile(obsidianRoot, "orbit-personal/plugins/orbit-notify/src/device-file.js")
        ? requireFromBuild("orbit-personal/plugins/orbit-notify/src/device-file.js").readDeviceJson
        : null;
      for (const rel of ((await adapter.list(deliveryDir)).files || []).sort()) {
        if (!rel.endsWith(".json")) continue;
        const devId = rel.slice(rel.lastIndexOf("/") + 1, -".json".length);
        try {
          const loaded = readDeviceJson
            ? await readDeviceJson(disk.at(rel))
            : JSON.parse(await adapter.read(rel));
          if (!loaded) continue;
          delivery.push({
            oldId: devId,
            oldFile: rel,
            noticeCount: Array.isArray(loaded.notices) ? loaded.notices.length : 0,
            receiptCount: loaded.receipts && typeof loaded.receipts === "object" ? Object.keys(loaded.receipts).length : 0,
            notices: sortedBy(loaded.notices || [], n => n.id).map(n => ({
              id: n.id,
              at: n.at,
              summary: n.summary,
              paths: [...(n.paths || [])],
              tasks: [...(n.tasks || [])],
            })),
            receipts: stableJson(loaded.receipts || {}),
          });
        } catch {}
      }
    } else {
      const notifySetting = pluginSettings.find(s => s.oldId === "orbit-notify")?.values;
      if (notifySetting && (Array.isArray(notifySetting.notices) || notifySetting.receipts)) {
        delivery.push({
          oldId: "orbit-notify-data",
          oldFile: ".obsidian/plugins/orbit-notify/data.json",
          noticeCount: Array.isArray(notifySetting.notices) ? notifySetting.notices.length : 0,
          receiptCount: notifySetting.receipts && typeof notifySetting.receipts === "object" ? Object.keys(notifySetting.receipts).length : 0,
          notices: sortedBy(notifySetting.notices || [], n => n.id).map(n => ({
            id: n.id,
            at: n.at,
            summary: n.summary,
            paths: [...(n.paths || [])],
            tasks: [...(n.tasks || [])],
          })),
          receipts: stableJson(notifySetting.receipts || {}),
        });
      }
    }

    const recoveryState = {};
    const uiDrafts = {};
    for (const key of Object.keys(bundle.localStorage || {}).sort()) {
      if (!key.startsWith("orbit-ui-draft:")) continue;
      const saved = bundle.localStorage[key];
      if (typeof saved?.text === "string" && saved.text) {
        uiDrafts[key.slice("orbit-ui-draft:".length)] = { text: saved.text, at: Number(saved.at) || 0 };
      }
    }
    if (Object.keys(uiDrafts).length) recoveryState.uiDrafts = uiDrafts;
    if (bundle.localStorage?.["orbit-comments-drafts"]) {
      recoveryState.commentDrafts = stableJson(bundle.localStorage["orbit-comments-drafts"]);
    }
    if (bundle.localStorage?.["orbit-projects-publications"]) {
      recoveryState.publicationsCache = stableJson(bundle.localStorage["orbit-projects-publications"]);
    }

    const rebuildableCaches = [...bundle.files.keys()]
      .filter(rel => rel.startsWith(".obsidian/plugins/orbit-projects/snapshots/"))
      .sort();

    const sectionRulesRaw = (await adapter.exists(".split-explorer")) ? await adapter.read(".split-explorer") : "";
    const personalConfig = {
      markerFile: (await adapter.exists("Orbit/store.json")) ? "Orbit/store.json" : null,
      scopeFile: (await adapter.exists("Orbit/data/scope.json")) ? "Orbit/data/scope.json" : null,
      projectsFile: (await adapter.exists("Orbit/projects.json")) ? "Orbit/projects.json" : null,
      watchedFolders: [...(ws.scope?.watchedFolders || [])],
      excludedFolders: [...(ws.scope?.excludedFolders || [])],
      sectionRulesFile: sectionRulesRaw ? ".split-explorer" : null,
      sectionRules: sectionRulesRaw ? parseSectionRules(sectionRulesRaw) : [],
    };

    const damagedTaskFiles = ws.damagedLines ? [...ws.damagedLines.values()].reduce((a, b) => a + b, 0) : 0;

    return {
      store: bundle.name,
      edition: "personal",
      build: bundle.meta?.build || "",
      layout: bundle.meta?.layout || 1,
      storeRoot: bundle.meta?.storeRoot || "Orbit",
      referenceClock: now,
      description,
      peopleMustStillSee,
      knownReaderDefects,
      expectedWarnings: [],
      collections: {
        devices,
        tasks,
        comments,
        choices,
        lifecycleOps,
        attachments,
        history,
        projects,
        publications,
        whiteboards: sortedBy(whiteboards, w => w.oldId),
        canvases: sortedBy(canvases, c => c.oldId),
        accountState: sortedBy(accountState, a => a.oldId),
        explorer: sortedBy(explorer, e => `${e.when}:${e.oldId}`),
        diagnostics: sortedBy(diagnostics, d => d.oldId),
        personalConfig,
        deviceState: {
          pluginSettings: sortedBy(pluginSettings, p => p.oldId),
          delivery: sortedBy(delivery, d => d.oldId),
          recoveryState,
          rebuildableCaches,
          localStorage: Object.fromEntries(Object.keys(bundle.localStorage || {}).sort().map(k => [k, stableJson(bundle.localStorage[k])])),
          secretRefs: Object.keys(bundle.secretStorage || {}).sort(),
        },
      },
      readerHealth: {
        commentSetAside: commentService.setAside().length,
        commentHeld: commentService.held().length,
        choiceUnreadable: choiceService.unreadable ? choiceService.unreadable.size : 0,
        publicationUnreadable: pubRead.unreadable.length,
        taskDamagedLines: damagedTaskFiles,
      },
    };
  } finally {
    lifecycleService?.dispose?.();
    commentService?.dispose?.();
    ws?.dispose?.();
    await host.dispose();
  }
}
