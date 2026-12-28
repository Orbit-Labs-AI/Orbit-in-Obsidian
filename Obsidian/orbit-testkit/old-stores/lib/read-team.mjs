import fs from "node:fs";
import path from "node:path";

import { parseYaml } from "../../obsidian/yaml.mjs";
import { unpackParsedStoreToDisk } from "./bundle.mjs";
import { assertPluginSettingsSurvive, createBuildHost } from "./env.mjs";

const LEGACY_FRONTMATTER_KEYS = Object.freeze([
  "orbit_folder_token",
  "orbit_document_id",
  "orbit_published",
  "orbit_owner",
  "orbit_member",
  "orbit_editors",
  "orbit_reviewers",
  "orbit_review_round",
  "orbit_review_decision",
  "orbit_related",
  "orbit_period",
  "orbit_author",
]);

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

function extractFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(String(raw || ""));
  if (!match) return null;
  try {
    const parsed = parseYaml(match[1]);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function legacyPropertiesOf(fm) {
  if (!fm) return null;
  const out = {};
  for (const key of LEGACY_FRONTMATTER_KEYS) {
    if (Object.hasOwn(fm, key) && fm[key] !== undefined) out[key] = stableJson(fm[key]);
  }
  return Object.keys(out).length ? out : null;
}

function parseRosterRoles(raw) {
  const roles = new Map();
  for (const line of String(raw || "").split("\n")) {
    const m = /^\|\s*`?([a-z0-9-]+)`?\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/i.exec(line.trim());
    if (!m || m[1].toLowerCase() === "github") continue;
    roles.set(m[1].toLowerCase(), { name: m[2].trim(), role: m[3].trim() });
  }
  return roles;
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

function mapDecisionState(dec, st) {
  if (dec.archived) return "archived";
  if (st.phase === "draft") return "draft";
  if (st.phase === "closed") return "concluded";
  if (st.phase === "ended") return st.outcome ? "concluded" : "ended";
  return "open";
}

function readActorNotifyStore(accountState, login) {
  const latest = new Map();
  for (const acct of accountState) {
    if (acct.who !== login || acct.namespace !== "notify") continue;
    for (const [key, entry] of Object.entries(acct.entries || {})) {
      const prev = latest.get(key);
      if (!prev || entry.at > prev.at) latest.set(key, entry);
    }
  }
  return {
    get: key => latest.get(key)?.value,
    stamp: key => latest.get(key)?.at ?? 0,
  };
}

function orderedMoveChain(targetPath, docFacts) {
  const moves = [];
  const seen = new Set([targetPath]);
  let cur = targetPath;
  for (let i = 0; i < 64; i += 1) {
    const incoming = docFacts.find(f => f.event === "moved" && f.to === cur && f.page && !seen.has(f.page));
    if (!incoming) break;
    moves.unshift({ from: incoming.page, to: incoming.to, when: incoming.when, who: incoming.who });
    seen.add(incoming.page);
    cur = incoming.page;
  }
  return moves;
}

function parseSyncStateFile(rel, rawText, { requireFromBuild, obsidianRoot }) {
  const id = rel.slice(".git/orbit-sync/".length);
  const bytes = Buffer.byteLength(rawText, "utf8");
  if (id === "private-moves.jsonl") {
    const rows = rawText.split("\n").filter(Boolean).map(line => {
      try { return stableJson(JSON.parse(line)); } catch { return null; }
    }).filter(Boolean);
    return { oldId: id, oldFile: rel, bytes, parsed: { entries: rows } };
  }
  let rawJson = null;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    return { oldId: id, oldFile: rel, bytes, parsed: null };
  }
  if (id === "half-moves.json" && hasFile(obsidianRoot, "orbit-sync/src/half-moves.js")) {
    const { HalfMoves } = requireFromBuild("orbit-sync/src/half-moves.js");
    const hm = new HalfMoves();
    let parsedPlaces = null;
    hm.load({
      openJson: async (_p, parse) => {
        parsedPlaces = parse(rawJson);
        return { value: parsedPlaces };
      },
    });
    const moves = parsedPlaces instanceof Map
      ? [...parsedPlaces.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([from, to]) => ({ from, to }))
      : null;
    return { oldId: id, oldFile: rel, bytes, parsed: moves ? { moves } : null };
  }
  if (id === "held-config.json" && hasFile(obsidianRoot, "orbit-sync/src/held-config.js")) {
    const { readHeld } = requireFromBuild("orbit-sync/src/held-config.js");
    const held = readHeld(rawJson);
    if (!held) return { oldId: id, oldFile: rel, bytes, parsed: null };
    return {
      oldId: id,
      oldFile: rel,
      bytes,
      parsed: {
        entries: Object.fromEntries([...held.entries.entries()].sort().map(([p, e]) => [p, stableJson(e)])),
        ran: Object.fromEntries([...held.ran.entries()].sort()),
        pending: Object.fromEntries([...held.pending.entries()].sort()),
      },
    };
  }
  if (id === "held-since.json") {
    const paths = rawJson?.schema === 1 && rawJson.paths && typeof rawJson.paths === "object"
      ? stableJson(rawJson.paths)
      : null;
    return { oldId: id, oldFile: rel, bytes, parsed: paths ? { paths } : null };
  }
  if (id === "disk-names.json") {
    const following = rawJson?.schema === 1 && Array.isArray(rawJson.following)
      ? [...rawJson.following].sort()
      : null;
    return { oldId: id, oldFile: rel, bytes, parsed: following ? { following } : null };
  }
  if (id === "renames.json") {
    const renames = rawJson?.schema === 1 && Array.isArray(rawJson.renames)
      ? rawJson.renames.map(([from, to, at]) => ({ from, to, at }))
      : null;
    return { oldId: id, oldFile: rel, bytes, parsed: renames ? { renames } : null };
  }
  if (id === "access-audit.json") {
    const valid = rawJson?.schema === 1 && typeof rawJson.cursor === "string" && Array.isArray(rawJson.crossed);
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? { cursor: rawJson.cursor, crossed: stableJson(rawJson.crossed) } : null };
  }
  if (id === "transport.json") {
    const valid = typeof rawJson?.proactiveAuth === "boolean" && Number.isFinite(rawJson?.at);
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? { proactiveAuth: rawJson.proactiveAuth, at: rawJson.at } : null };
  }
  if (id === "held-merges.json") {
    const valid = rawJson?.schema === 1 && rawJson.paths && typeof rawJson.paths === "object";
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? { paths: stableJson(rawJson.paths) } : null };
  }
  if (id === "held-deletes.json") {
    const valid = rawJson?.schema === 1 && (Array.isArray(rawJson.items) || (rawJson.paths && typeof rawJson.paths === "object"));
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? stableJson(rawJson) : null };
  }
  if (id === "signers-pin.json") {
    const valid = rawJson?.schema === 1 && typeof rawJson.commit === "string" && Array.isArray(rawJson.fingerprints);
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? stableJson(rawJson) : null };
  }
  if (id === "maintenance.json") {
    const valid = Number.isFinite(rawJson?.at);
    return { oldId: id, oldFile: rel, bytes, parsed: valid ? { at: rawJson.at } : null };
  }
  return { oldId: id, oldFile: rel, bytes, parsed: stableJson(rawJson) };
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
    const { NotificationDelivery, initialState: initialDeliveryState } = requireFromBuild("orbit-core/collab/notifications.js");
    const { Notices } = requireFromBuild("orbit-notify/src/notices.js");
    const { Lists } = requireFromBuild("orbit-notify/src/todos.js");
    const { validRelease } = requireFromBuild("orbit-notify/src/releases.js");
    const { validPublication } = requireFromBuild("orbit-projects/src/publications.js");
    const { settingsFrom: projectSettingsFrom } = requireFromBuild("orbit-projects/src/settings.js");
    const { parse: parseProjectBindings } = requireFromBuild("orbit-projects/src/bindings.js");
    const { parse: parseBoardLayout, fileOwner: boardFileOwner } = requireFromBuild("orbit-collab-core/board-layout.js");
    const { validateStateFile } = requireFromBuild("orbit-core/storage/account-state.js");
    const { ConflictStore } = requireFromBuild("orbit-sync/src/conflicts.js");
    const { DeliveryStore } = requireFromBuild("orbit-notify/src/delivery-store.js");
    const { parseSync } = requireFromBuild("orbit-sync/src/config-policy.js");
    const { parseAccess } = requireFromBuild("orbit-core/collab/access.js");
    const { LAYOUT_SCHEMA, readVerifiedLayout, rememberVerifiedLayout } = requireFromBuild("orbit-sync/src/layout-sync.js");

    const splitHistory = requireFromBuild("orbit-core/split-explorer/history.js");
    const { DocumentLifecycle } = requireFromBuild("orbit-collab-core/document-lifecycle.js");
    const lifeMod = hasFile(obsidianRoot, "orbit-collab-core/lifecycle-records.js")
      ? requireFromBuild("orbit-collab-core/lifecycle-records.js")
      : requireFromBuild("orbit-collab-core/lifecycle-service.js");

    const warnings = [];
    const addWarning = (filePath, kind, reason, extra = {}) => {
      warnings.push({ path: filePath, kind, reason: String(reason || "unreadable"), ...extra });
    };

    let teamObj = null;
    if (await adapter.exists("Collaboration/team/team.json")) {
      try {
        teamObj = validateTeam(JSON.parse(await adapter.read("Collaboration/team/team.json")));
      } catch (err) {
        addWarning("Collaboration/team/team.json", "config", err.message);
      }
    }

    let scopeObj = null;
    if (await adapter.exists("Collaboration/team/scope.json")) {
      try {
        scopeObj = validateScope(JSON.parse(await adapter.read("Collaboration/team/scope.json")));
      } catch (err) {
        addWarning("Collaboration/team/scope.json", "config", err.message);
      }
    }

    let syncPolicy = null;
    if (await adapter.exists("Tools/obsidian/sync.json")) {
      const parsed = parseSync(await adapter.read("Tools/obsidian/sync.json"));
      if (!parsed.error) syncPolicy = parsed;
    }

    let accessRules = null;
    if (await adapter.exists("Tools/obsidian/access.json")) {
      const parsed = parseAccess(await adapter.read("Tools/obsidian/access.json"));
      if (!parsed.errors?.length) accessRules = { enforce: parsed.enforce, rules: stableJson(parsed.rules) };
    }

    let protectionRules = null;
    if (await adapter.exists("Tools/obsidian/protection.json") && hasFile(obsidianRoot, "orbit-core/collab/team-rules.js")) {
      const { parseProtection } = requireFromBuild("orbit-core/collab/team-rules.js");
      try {
        protectionRules = stableJson(parseProtection(await adapter.read("Tools/obsidian/protection.json")));
      } catch {}
    }

    let teamLayout = null;
    if (await adapter.exists("Tools/obsidian/layout.json")) {
      try {
        const rawLayout = JSON.parse(await adapter.read("Tools/obsidian/layout.json"));
        const probe = new Map();
        const probeApp = {
          loadLocalStorage: k => probe.get(k) ?? null,
          saveLocalStorage: (k, v) => probe.set(k, v),
        };
        if (rawLayout?.schema === LAYOUT_SCHEMA && rememberVerifiedLayout(probeApp, rawLayout, "Tools/obsidian/layout.json")) {
          teamLayout = stableJson(readVerifiedLayout(probeApp));
        } else {
          addWarning("Tools/obsidian/layout.json", "layout", "Invalid team layout file.");
        }
      } catch (err) {
        addWarning("Tools/obsidian/layout.json", "layout", err.message);
      }
    }

    let teamProjects = null;
    if (await adapter.exists("Tools/obsidian/projects.json")) {
      const parsed = parseProjectBindings(await adapter.read("Tools/obsidian/projects.json"));
      if (!parsed.error) teamProjects = stableJson(parsed.projects);
    }

    let teamRegistries = null;
    if (await adapter.exists("Tools/obsidian/registries.json")) {
      const rawReg = await adapter.read("Tools/obsidian/registries.json");
      if (hasFile(obsidianRoot, "orbit-collab-core/lifecycle-registries.js")) {
        const { parseDeclarations } = requireFromBuild("orbit-collab-core/lifecycle-registries.js");
        const parsed = parseDeclarations(rawReg);
        if (parsed.errors?.length) {
          addWarning("Tools/obsidian/registries.json", "registries", parsed.errors.join("; "));
        } else {
          teamRegistries = stableJson({
            version: parsed.version,
            retentionDays: parsed.retentionDays,
            registries: parsed.registries,
          });
        }
      } else {
        try {
          teamRegistries = stableJson(JSON.parse(rawReg));
        } catch (err) {
          addWarning("Tools/obsidian/registries.json", "registries", err.message);
        }
      }
    }

    const maintainers = new Set(syncPolicy?.maintainers || []);
    const primaryActor = [...maintainers][0] || teamObj?.tieBreaker || "linwei";

    const journal = new Journal({
      adapter,
      actor: () => primaryActor,
      isAdmin: login => maintainers.has(login) || login === teamObj?.tieBreaker,
      team: () => teamObj || { tieBreaker: "", decisionFormat: 2 },
      checkIgnore: async () => false,
      externalDocument: () => ({ values: { owner: primaryActor, permission: "team", editors: [] }, conflicts: {} }),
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
            decisionFormat: parsed.decisionFormat,
            when: parsed.at,
          });
        } catch (err) {
          addWarning(rel, "device", err.message);
        }
      }
    }

    const memberFolderByLogin = new Map();
    if (await adapter.exists("Collaboration/team/folders")) {
      for (const rel of ((await adapter.list("Collaboration/team/folders")).files || []).sort()) {
        try {
          const parsed = JSON.parse(await adapter.read(rel));
          if (parsed?.login) {
            memberFolderByLogin.set(parsed.login, {
              folder: parsed.folders?.member?.path || "",
              weeklyFolder: parsed.folders?.weekly?.path || "",
              token: parsed.token || "",
            });
          }
        } catch {}
      }
    }

    const rosterRoles = new Map();
    if (scopeObj?.rosterSource && (await adapter.exists(scopeObj.rosterSource))) {
      for (const [k, v] of parseRosterRoles(await adapter.read(scopeObj.rosterSource))) {
        rosterRoles.set(k, v);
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
    const rosterById = new Map(rosterMembers.map(m => [m.id, m]));
    const allLogins = [...new Set([...rosterMembers.map(m => m.id), ...journalMembers.keys()])].sort();

    const observedAgentsByLogin = new Map();
    const noteObservedAgent = (login, agent) => {
      if (!login || !agent?.harness || !agent?.model) return;
      const key = `${agent.harness}\0${agent.model}`;
      const map = observedAgentsByLogin.get(login) || new Map();
      map.set(key, { harness: agent.harness, model: agent.model });
      observedAgentsByLogin.set(login, map);
    };

    for (const c of journal.list("comment")) {
      if (c.values.agent) noteObservedAgent(c.values.owner, c.values.agent);
    }

    const noticeAddressMap = new Map();
    if (await adapter.exists("Collaboration/records/notice-addresses")) {
      const months = (await adapter.list("Collaboration/records/notice-addresses")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const addr = validAddresses(JSON.parse(await adapter.read(rel)), name);
            if (addr) {
              noticeAddressMap.set(addr.id, { path: rel, record: addr });
              for (const recId of addr.to || []) {
                if (recId.agent && recId.login && recId.login !== "*") {
                  noteObservedAgent(recId.login, recId.agent);
                }
              }
            } else {
              addWarning(rel, "notice-address", "Invalid notice-addresses record.");
            }
          } catch (err) {
            addWarning(rel, "notice-address", err.message);
          }
        }
      }
    }

    const rawNotices = [];
    if (await adapter.exists("Collaboration/records/notices")) {
      const months = (await adapter.list("Collaboration/records/notices")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          try {
            const parsed = JSON.parse(await adapter.read(rel));
            const rec = validNotice(parsed, name);
            if (!rec) {
              addWarning(rel, "notice", parsed?.schema && parsed.schema !== 1 ? `Unsupported notice schema ${parsed.schema}.` : "Invalid notice record.");
              continue;
            }
            if (rec.agent) noteObservedAgent(rec.by, rec.agent);
            rawNotices.push({ rel, rec });
          } catch (err) {
            addWarning(rel, "notice", err.message);
          }
        }
      }
    }

    const people = allLogins.map(login => {
      const card = journalMembers.get(login);
      const rosterEntry = rosterById.get(login);
      const rosterTable = rosterRoles.get(login);
      const folderInfo = memberFolderByLogin.get(login);
      const memberDevs = devices.filter(d => d.who === login).map(d => d.device).sort();
      const role = maintainers.has(login)
        ? "maintainer"
        : (rosterEntry?.role || rosterTable?.role || "member");
      const observedAgents = sortedBy([...(observedAgentsByLogin.get(login)?.values() || [])], a => `${a.harness}:${a.model}`);
      return {
        oldId: login,
        oldFile: card?.history?.[0] ? (findEventFile(bundle, card.history[0].id) || findPackForEvent(bundle, card.history[0].id) || "Collaboration/team/members.json") : "Collaboration/team/members.json",
        name: card?.values?.label || rosterTable?.name || rosterEntry?.label || login,
        aliases: [...(card?.values?.aliases || [])].sort(),
        role,
        folder: folderInfo?.folder || "",
        weeklyFolder: folderInfo?.weeklyFolder || "",
        observedAgents,
        devices: memberDevs,
      };
    });

    const scanMembers = people.map(p => ({ id: p.oldId, label: p.name }));
    const tasks = [];
    const legacyNotes = new Map();
    for (const file of host.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path))) {
      if (file.path.startsWith("Collaboration/") && !file.path.startsWith("Collaboration/records/tasks/")) continue;
      const raw = await host.vault.read(file);
      const fm = extractFrontmatter(raw);
      const legacy = legacyPropertiesOf(fm);
      if (legacy) legacyNotes.set(file.path, legacy);
      if (file.path.startsWith("Archive/")) continue;
      let scanned = [];
      try {
        scanned = scanMarkdown(file.path, raw, parseYaml, scanMembers);
      } catch (err) {
        addWarning(file.path, "markdown", err.message);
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
          permission: rec.values?.permission || "team",
          editors: [...(rec.values?.editors || [])].sort(),
          due: rec.values?.due || "",
          parent: rec.values?.parentId || null,
          blockedBy: [...(rec.values?.blockedBy || [])].sort(),
          related: [...(rec.values?.related || [])].sort(),
          relatedPages: [...new Set([...(rec.values?.links || []), ...(rec.values?.note ? [rec.values.note] : [])])].sort(),
          relatedDecisions: rec.values?.decisionId ? [rec.values.decisionId] : [],
          archived: Boolean(rec.values?.archived),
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

    const formatEventLoc = rec => {
      const firstEv = rec.history?.[0];
      if (!firstEv) return { oldFile: "", packed: false };
      const loose = findEventFile(bundle, firstEv.id);
      if (loose) return { oldFile: loose, packed: false };
      const pack = findPackForEvent(bundle, firstEv.id);
      return { oldFile: pack, packed: Boolean(pack) };
    };

    const comments = [];
    for (const root of sortedBy(allComments.filter(c => !c.values.parentId && !c.values.decisionId), c => c.id)) {
      const loc = formatEventLoc(root);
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
          const rLoc = formatEventLoc(reply);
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
      const loc = formatEventLoc(dec);
      const ballots = sortedBy(journal.decisionBallots(dec.id), b => b.id);
      const st = decisionState(dec, ballots, { team: teamObj || { tieBreaker: "", decisionFormat: 2 }, now: Date.parse(now) });
      const refPath = `Collaboration/records/decisions/${dec.id}.md`;
      const decComments = sortedBy(commentsByDecision.get(dec.id) || [], c => c.id);
      const links = sortedBy(
        (dec.values.links || []).map(l => ({ kind: l.kind, relation: l.relation, target: l.target })),
        l => `${l.kind}:${l.relation}:${l.target}`,
      );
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
        mode: dec.values.mode || "single",
        allowOther: Boolean(dec.values.allowOther),
        eligible: [...(dec.values.eligible || [])].sort(),
        quorum: Number(dec.values.quorum) || 0,
        permission: dec.values.permission || "team",
        editors: [...(dec.values.editors || [])].sort(),
        priority: dec.values.priority || "none",
        taskId: dec.values.taskId || null,
        links,
        state: mapDecisionState(dec, st),
        phase: st.phase,
        waiting: st.waiting || "",
        counting: Boolean(st.counting),
        resolution: "resolved",
        outcome: st.outcome || dec.values.outcome || null,
        decidedBy: st.decidedBy || null,
        ...(dec.tiebreak ? { tiebreak: { choice: dec.tiebreak.choice, who: dec.tiebreak.actor, when: dec.tiebreak.at } } : {}),
        who: dec.values.owner,
        when: dec.history?.[0]?.at || "",
        closesAt: dec.values.closesAt || "",
        options: dec.values.options.map(o => ({ id: o.id, label: o.label })),
        votes: ballots.map(b => {
          const bLoc = formatEventLoc(b);
          return {
            oldId: b.id,
            oldFile: bLoc.oldFile,
            packed: bLoc.packed,
            who: b.values.owner,
            choices: [...b.values.choices],
            otherText: b.values.otherText || "",
            withdrawn: Boolean(b.values.withdrawn),
            when: b.history?.[0]?.at || "",
          };
        }),
        answers: decComments.map(c => {
          const cLoc = formatEventLoc(c);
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
          } catch (err) {
            addWarning(rel, "account-state", err.message);
          }
        }
      }
    }

    const messages = [];
    const nowMs = Date.parse(now);
    const noticesApi = {
      noticeRowOf: Notices.prototype.noticeRowOf,
      activityRead: Lists.prototype.activityRead,
      deletedSubject: () => null,
      noticesMemo: {
        list: rawNotices.map(({ rel, rec }) => ({
          path: rel,
          record: rec,
          addresses: noticeAddressMap.get(rec.id)?.record || null,
        })),
        index: new Map(rawNotices.map(({ rel, rec }) => [
          rec.id,
          { path: rel, record: rec, addresses: noticeAddressMap.get(rec.id)?.record || null },
        ])),
      },
    };
    for (const { rel, rec } of rawNotices) {
      const addrEntry = noticeAddressMap.get(rec.id) || null;
      const resolvedIdentities = noticeRecipients(rec, addrEntry?.record || null);
      const resolvedTo = resolvedIdentities.map(i => (
        i.agent ? `${i.login}@${i.agent.harness}@${i.agent.model}` : i.login
      ));
      const readBy = [];
      const unreadBy = [];
      const candidateLogins = rec.to[0] === "*"
        ? allLogins
        : [...new Set(resolvedIdentities.filter(i => i.agent === null).map(i => i.login))].sort();
      for (const login of candidateLogins) {
        const row = Notices.prototype.noticeRowOf.call(noticesApi, login, rel, rec, resolvedIdentities);
        if (!row) continue;
        const acctStore = readActorNotifyStore(accountState, login);
        const isRead = Lists.prototype.activityRead.call(noticesApi, { id: row.id, at: row.at }, acctStore);
        if (isRead) readBy.push(login);
        else unreadBy.push(login);
      }
      messages.push({
        oldId: rec.id,
        oldFile: rel,
        addressFile: addrEntry?.path || null,
        title: rec.title || "",
        text: rec.body,
        who: rec.by,
        agent: rec.agent ? { ...rec.agent } : null,
        to: resolvedTo,
        recipientsStatus: "resolved",
        state: shownUntil(rec) <= nowMs ? "expired" : "active",
        readBy: readBy.sort(),
        unreadBy: unreadBy.sort(),
        when: rec.at,
        expires: rec.expires || "",
        pages: [...(rec.paths || [])],
        tasks: [...(rec.tasks || [])],
        decisions: [...(rec.decisions || [])],
      });
    }

    const activeDeviceId = typeof bundle.localStorage?.["orbit-identity-device"] === "string"
      ? bundle.localStorage["orbit-identity-device"]
      : (devices[0]?.device || "00000000-0000-4000-8000-000000000001");

    const pageSettings = new Map();
    if (hasFile(obsidianRoot, "orbit-core/collab/document-store.js")) {
      const { openTaskStore, taskStoreOf } = requireFromBuild("orbit-core/collab/document-store.js");
      const closeStore = openTaskStore(host.app, {
        actor: () => primaryActor,
        device: () => activeDeviceId,
        isAdmin: login => maintainers.has(login) || login === teamObj?.tieBreaker,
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
        actor: () => primaryActor,
        device: () => activeDeviceId,
      });
      await uStore.load();
      for (const rec of uStore.listDocMeta()) {
        pageSettings.set(rec.path, rec);
      }
      uStore.dispose();
    }

    const lifecycleOps = [];
    const lifecycleActions = [];
    if (await adapter.exists("Collaboration/log/lifecycle")) {
      const months = (await adapter.list("Collaboration/log/lifecycle")).folders || [];
      for (const month of [...months].sort()) {
        for (const rel of ((await adapter.list(month)).files || []).sort()) {
          const name = rel.slice(rel.lastIndexOf("/") + 1);
          if (rel.endsWith(".actions.jsonl")) {
            const rawLines = (await adapter.read(rel)).split("\n").filter(Boolean);
            for (const line of rawLines) {
              try {
                const act = JSON.parse(line);
                lifecycleActions.push({
                  oldId: act.id,
                  oldFile: rel,
                  action: act.action,
                  who: act.actor || "",
                  device: act.device || "",
                  when: act.at || "",
                  target: act.target || "",
                  cause: act.cause || "",
                  summary: act.summary || "",
                  changes: stableJson(act.changes || []),
                });
              } catch (err) {
                addWarning(rel, "lifecycle-action", err.message);
              }
            }
            continue;
          }
          if (!rel.endsWith(".json")) continue;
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
              documents: op.documents.map(d => ({ path: d.path, to: d.to || "", documentId: d.documentId || "" })),
              items: op.items.map(i => ({ kind: i.kind, oldId: i.id, choice: i.choice || "", step: i.step || "", done: Boolean(i.done), ref: i.ref || "" })),
              pendingItems: op.items.filter(i => !i.done).map(i => ({ kind: i.kind, oldId: i.id })),
              restores: [...(op.restores || [])],
              errors: stableJson(op.errors || []),
            });
          } catch (err) {
            addWarning(rel, "lifecycle-op", err.message);
          }
        }
      }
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

    const archivedFromByDest = new Map();
    const archivedDestBySrc = new Map();
    for (const op of lifecycleOps) {
      if (op.action === "archive" && op.state === "applied") {
        for (const doc of op.documents) {
          if (doc.path && doc.to && (await adapter.exists(doc.to))) {
            archivedFromByDest.set(doc.to, { from: doc.path, documentId: doc.documentId, opFile: op.oldFile });
            archivedDestBySrc.set(doc.path, doc.to);
          }
        }
      }
    }

    const movedAwayTo = new Map();
    for (const fact of docFacts) {
      if (fact.event === "moved" && fact.page && fact.to && fact.page !== fact.to) {
        movedAwayTo.set(fact.page, fact.to);
      }
    }
    const resolveMovedTarget = startPath => {
      const seen = new Set([startPath]);
      let cur = startPath;
      while (movedAwayTo.has(cur)) {
        const next = movedAwayTo.get(cur);
        if (!next || seen.has(next)) break;
        seen.add(next);
        cur = next;
      }
      return cur;
    };

    const candidatePaths = new Set([
      ...pageSettings.keys(),
      ...legacyNotes.keys(),
      ...docFacts.map(f => f.to || f.page),
      ...docFacts.map(f => f.page),
      ...archivedFromByDest.keys(),
    ]);
    const pagesByFile = new Map();
    for (const rawPath of [...candidatePaths].sort()) {
      const st = docLifecycle.status(rawPath);
      if (st.state === "moved" && st.path && st.path !== rawPath) {
        continue;
      }
      if (st.state === "unknown") {
        const movedFinal = resolveMovedTarget(rawPath);
        if (movedFinal !== rawPath && (await adapter.exists(movedFinal))) continue;
      }
      if (archivedDestBySrc.has(rawPath)) {
        continue;
      }
      const archiveInfo = archivedFromByDest.get(rawPath) || null;
      const settings = pageSettings.get(rawPath) || (archiveInfo ? pageSettings.get(archiveInfo.from) : null) || null;
      const moves = orderedMoveChain(rawPath, docFacts);
      const movedAliases = moves.map(m => m.from);
      const previousPaths = archiveInfo
        ? [...new Set([...movedAliases, archiveInfo.from])]
        : movedAliases;
      const relatedPaths = new Set([rawPath, ...previousPaths]);
      const relatedFacts = docFacts.filter(f => relatedPaths.has(f.page) || relatedPaths.has(f.to));
      const legacy = legacyNotes.get(rawPath) || null;
      if (!settings && !relatedFacts.length && !archiveInfo && !legacy) continue;
      const latestOwnFact = [...relatedFacts].filter(f => f.page === rawPath).at(-1) || null;
      let state;
      if (archiveInfo || rawPath.startsWith("Archive/") || st.state === "archived") {
        state = "archived";
      } else if (st.state === "deleted" || (st.state === "unknown" && latestOwnFact?.event === "deleted" && !(await adapter.exists(rawPath)))) {
        state = "deleted";
      } else if (st.state === "live") {
        state = relatedFacts.some(f => f.event === "restored" && f.page === rawPath) ? "restored" : "active";
      } else {
        state = "unknown";
      }
      const lifecycleFiles = sortedBy([
        ...new Set([
          ...relatedFacts.map(f => f.oldFile),
          ...(archiveInfo ? [archiveInfo.opFile] : []),
        ]),
      ], x => x);
      pagesByFile.set(rawPath, {
        oldId: settings?.documentId || archiveInfo?.documentId || relatedFacts.find(f => f.documentId)?.documentId || legacy?.orbit_document_id || rawPath,
        oldFile: rawPath,
        previousPaths,
        ...(moves.length ? { moves } : {}),
        ...(archiveInfo ? { archivedFrom: archiveInfo.from } : {}),
        state,
        permission: settings?.permission || "team",
        editors: [...(settings?.editors || [])].sort(),
        priority: settings?.priority || "none",
        assignees: [...(settings?.assignees || [])].sort(),
        linkedDecision: settings?.decisionId || null,
        ...(legacy ? { legacyProperties: legacy } : {}),
        lifecycleFiles,
      });
    }
    docLifecycle.dispose();
    const pages = sortedBy([...pagesByFile.values()], p => p.oldFile);

    const attachments = [];
    if (await adapter.exists("Attachments/清单.json")) {
      try {
        const parsed = JSON.parse(await adapter.read("Attachments/清单.json"));
        for (const item of parsed?.items || []) {
          attachments.push({
            oldId: item.path,
            oldFile: "Attachments/清单.json",
            linkedFrom: [...(item.linkedFrom || [])].sort(),
            bytes: bundle.files.get(item.path)?.length ?? 0,
          });
        }
      } catch (err) {
        addWarning("Attachments/清单.json", "attachments", err.message);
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
          before: stableJson(rec.before || []),
          after: stableJson(rec.after || []),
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
        } catch (err) {
          addWarning(rel, "publication", err.message);
        }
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
              summary: rec.summary || "",
            });
          }
        } catch (err) {
          addWarning(rel, "release", err.message);
        }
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
        line: Number.isInteger(c.line) ? c.line : 0,
        base: c.base || "",
        ours: c.ours,
        theirs: c.theirs,
        oursBy: c.oursLogin,
        theirsBy: c.theirsLogin,
      })),
      x => x.oldId,
    );

    const explorer = [];
    const readExplorerRoot = async rootDir => {
      if (!(await adapter.exists(rootDir))) return;
      const top = await adapter.list(rootDir);
      const files = [...(top.files || [])];
      for (const month of [...(top.folders || [])].sort()) {
        files.push(...((await adapter.list(month)).files || []));
      }
      for (const rel of files.sort()) {
        if (!rel.endsWith(".jsonl")) continue;
        const rawText = await adapter.read(rel);
        const nonEmptyLines = rawText.split("\n").filter(Boolean);
        const entries = splitHistory.parseHistory(rawText);
        if (entries.length < nonEmptyLines.length) {
          addWarning(rel, "explorer", `${nonEmptyLines.length - entries.length} malformed or truncated explorer line(s).`);
        }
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
    };
    await readExplorerRoot("Collaboration/log/explorer");
    await readExplorerRoot(".split-explorer-history");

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
        oldFile: formatEventLoc(v).oldFile,
        name: v.values.name,
        who: v.values.owner,
        groupBy: v.values.groupBy,
        sortBy: v.values.sortBy,
        filters: { ...v.values.filters },
      })),
      v => v.oldId,
    );

    const readTeamPluginSettings = async (pluginId, rawValues) => {
      switch (pluginId) {
        case "orbit-identity": {
          const IdentityPlugin = requireFromBuild("orbit-identity/src/plugin.js");
          return { validated: IdentityPlugin.settingsFrom(rawValues), board: false };
        }
        case "orbit-board": {
          const { teamPrefsFrom } = requireFromBuild("orbit-board/src/view-options.js");
          return { validated: teamPrefsFrom(rawValues), board: true };
        }
        case "orbit-comments": {
          const { settingsFrom } = requireFromBuild("orbit-core/comments/plugin-core.js");
          return { validated: settingsFrom(rawValues), board: false };
        }
        case "orbit-diagrams": {
          const DiagramsPlugin = requireFromBuild("diagrams/src/plugin.js");
          const ctx = {
            unloaded: false,
            settings: {},
            loadData: async () => rawValues,
            settingsChanged() {},
          };
          await DiagramsPlugin.prototype.onExternalSettingsChange.call(ctx);
          return { validated: ctx.settings, board: false };
        }
        case "orbit-tweet-card": {
          const { sanitizeSettings } = requireFromBuild("tweet-card/src/settings.js");
          if (!rawValues || typeof rawValues !== "object" || Array.isArray(rawValues)) {
            throw new Error("orbit-tweet-card settings must be an object");
          }
          for (const key of Object.keys(rawValues)) {
            if (key !== "settings") throw new Error(`Plugin setting orbit-tweet-card.${key} is not read by build`);
          }
          return { validated: { settings: sanitizeSettings(rawValues.settings) }, board: false };
        }
        case "orbit-sync": {
          const SyncPlugin = requireFromBuild("orbit-sync/src/plugin.js");
          const validated = await SyncPlugin.prototype.readTeamSettings.call({ loadData: async () => rawValues });
          return { validated, board: false };
        }
        case "orbit-split-explorer": {
          const { sanitizeCoreSettings } = requireFromBuild("orbit-core/split-explorer/settings-core.js");
          return { validated: sanitizeCoreSettings(rawValues), board: false };
        }
        case "orbit-projects":
          return { validated: projectSettingsFrom(rawValues), board: false };
        case "orbit-notify":
          return { validated: new NotificationDelivery({ state: rawValues }).state, board: false };
        default:
          throw new Error(`Plugin ${pluginId} does not read data.json in this build`);
      }
    };

    const pluginSettings = [];
    const pluginSettingsById = new Map();
    if (await adapter.exists(".obsidian/plugins")) {
      for (const pluginFolder of ((await adapter.list(".obsidian/plugins")).folders || []).sort()) {
        const dataPath = `${pluginFolder}/data.json`;
        if (!(await adapter.exists(dataPath))) continue;
        const pluginId = pluginFolder.slice(pluginFolder.lastIndexOf("/") + 1);
        let rawValues;
        try {
          rawValues = JSON.parse(await adapter.read(dataPath));
        } catch (err) {
          addWarning(dataPath, "plugin-settings", err.message);
          continue;
        }
        const { validated, board } = await readTeamPluginSettings(pluginId, rawValues);
        assertPluginSettingsSurvive(pluginId, rawValues, validated, { board });
        pluginSettingsById.set(pluginId, rawValues);
        pluginSettings.push({
          oldId: pluginId,
          oldFile: dataPath,
          values: stableJson(rawValues),
          validated: stableJson(validated),
        });
      }
    }

    const delivery = [];
    if (await adapter.exists(".obsidian/plugins/orbit-notify/delivery")) {
      const notifyData = pluginSettingsById.get("orbit-notify") || initialDeliveryState();
      for (const devDir of ((await adapter.list(".obsidian/plugins/orbit-notify/delivery")).folders || []).sort()) {
        const devId = devDir.slice(devDir.lastIndexOf("/") + 1);
        const statePath = `${devDir}/state.json`;
        if (!(await adapter.exists(statePath))) continue;
        const store = new DeliveryStore({
          folder: disk.at(devDir),
          initial: initialDeliveryState,
          readData: () => notifyData,
          writeData: async () => {},
          onEmptyState: file => addWarning(`${devDir}/${file}`, "delivery", "Empty or NUL-filled delivery state file."),
        });
        try {
          const loaded = await store.load();
          const svc = new NotificationDelivery({ state: loaded });
          const actors = {};
          for (const login of Object.keys(svc.state.actors || {}).sort()) {
            const bucket = svc.state.actors[login];
            actors[login] = {
              cursor: bucket.cursor ? { ...bucket.cursor } : null,
              feed: bucket.feed,
              rebaseline: Boolean(bucket.rebaseline),
              inbox: sortedBy(bucket.inbox || [], r => r.id).map(r => stableJson(r)),
              receipts: Object.keys(bucket.receipts || {}).sort().map(id => ({
                id,
                status: bucket.receipts[id].status,
                at: bucket.receipts[id].at,
                until: bucket.receipts[id].until,
              })),
            };
          }
          delivery.push({
            oldId: devId,
            oldFile: statePath,
            settings: {
              enabled: svc.state.enabled,
              previews: svc.state.previews,
              foldMinutes: svc.state.foldMinutes,
              threadFoldMinutes: svc.state.threadFoldMinutes,
              kinds: stableJson(svc.state.kinds),
            },
            actors,
          });
        } catch (err) {
          addWarning(statePath, "delivery", err.message);
        }
      }
    }

    const historyBaseline = [];
    const indexDir = ".obsidian/plugins/orbit-identity/index";
    if (await adapter.exists(indexDir)) {
      const readStoredIndex = hasFile(obsidianRoot, "orbit-collab-core/task-observation.js")
        ? requireFromBuild("orbit-collab-core/task-observation.js").TaskObservation.prototype.storedIndex
        : requireFromBuild("orbit-collab-core/workspace.js").WorkspaceService?.prototype?.storedIndex || null;
      for (const rel of ((await adapter.list(indexDir)).files || []).sort()) {
        if (!rel.endsWith(".json") || rel.endsWith("sources.cache.json")) continue;
        const login = rel.slice(rel.lastIndexOf("/") + 1, -".json".length);
        const stored = readStoredIndex
          ? await readStoredIndex.call({ localIndexPath: () => rel, workspace: { adapter }, adapter }, login)
          : null;
        if (stored) {
          historyBaseline.push({
            oldId: login,
            oldFile: rel,
            observer: stored.observer,
            observedAt: stored.observedAt || "",
            items: sortedBy(stored.items || [], i => i.id).map(i => ({
              id: i.id,
              status: i.values?.status || "",
              title: i.values?.title || "",
              path: i.source?.path || "",
            })),
          });
        }
      }
    }

    const syncDeviceFiles = [];
    for (const rel of [".obsidian/plugins/orbit-sync/device.json", ".obsidian/plugins/orbit-sync/config-state.json", ".obsidian/plugins/orbit-sync/local.json"]) {
      if (!(await adapter.exists(rel))) continue;
      try {
        syncDeviceFiles.push({
          oldId: rel.slice(".obsidian/plugins/orbit-sync/".length),
          oldFile: rel,
          values: stableJson(JSON.parse(await adapter.read(rel))),
        });
      } catch (err) {
        addWarning(rel, "sync-device", err.message);
      }
    }

    const syncState = [];
    if (await adapter.exists(".git/orbit-sync")) {
      for (const rel of ((await adapter.list(".git/orbit-sync")).files || []).sort()) {
        const rawText = await adapter.read(rel);
        syncState.push(parseSyncStateFile(rel, rawText, { requireFromBuild, obsidianRoot }));
      }
    }

    const recoveryState = {};
    if (hasFile(obsidianRoot, "orbit-core/collab/kept-settings.js")) {
      const { KeptSettings } = requireFromBuild("orbit-core/collab/kept-settings.js");
      const kept = new KeptSettings(host.app);
      if (kept.pages.size) {
        recoveryState.keptSettings = Object.fromEntries(
          [...kept.pages.entries()].sort().map(([p, docs]) => [p, [...docs].sort()]),
        );
      }
    }
    if (hasFile(obsidianRoot, "orbit-core/collab/store-removals.js")) {
      const { storeRemovals } = requireFromBuild("orbit-core/collab/store-removals.js");
      const rawRem = bundle.localStorage?.["orbit-store-removals"]?.files;
      if (rawRem && typeof rawRem === "object") {
        const noted = storeRemovals(host.app).noted(Object.keys(rawRem)).sort();
        if (noted.length) recoveryState.storeRemovals = noted;
      }
    }
    const uiDrafts = {};
    for (const key of Object.keys(bundle.localStorage || {}).sort()) {
      if (!key.startsWith("orbit-ui-draft:")) continue;
      const draftKey = key.slice("orbit-ui-draft:".length);
      const saved = host.app.loadLocalStorage(key);
      if (typeof saved?.text === "string" && saved.text) {
        uiDrafts[draftKey] = { text: saved.text, at: Number(saved.at) || 0 };
      }
    }
    if (Object.keys(uiDrafts).length) recoveryState.uiDrafts = uiDrafts;
    const commentDrafts = {};
    for (const key of Object.keys(bundle.localStorage || {}).sort()) {
      if (!key.startsWith("orbit-comments-drafts:") && !key.startsWith("orbit-decisions-drafts:")) continue;
      commentDrafts[key] = stableJson(bundle.localStorage[key]);
    }
    if (Object.keys(commentDrafts).length) recoveryState.commentDrafts = commentDrafts;
    const verifiedLayout = readVerifiedLayout(host.app);
    if (verifiedLayout) recoveryState.verifiedLayout = stableJson(verifiedLayout);
    if (bundle.localStorage?.["orbit-sync-workspace-applied"]) {
      recoveryState.workspaceAppliedAt = Number(bundle.localStorage["orbit-sync-workspace-applied"]) || 0;
    }
    const publishOutbox = {};
    for (const key of Object.keys(bundle.localStorage || {}).sort()) {
      if (!key.startsWith("orbit-projects-publication:")) continue;
      try {
        const raw = bundle.localStorage[key];
        publishOutbox[key.slice("orbit-projects-publication:".length)] = stableJson(typeof raw === "string" ? JSON.parse(raw) : raw);
      } catch {}
    }
    if (Object.keys(publishOutbox).length) recoveryState.publishOutbox = publishOutbox;
    if (hasFile(obsidianRoot, "orbit-collab-core/lifecycle-retries.js")) {
      const { Retries } = requireFromBuild("orbit-collab-core/lifecycle-retries.js");
      const retries = new Retries(host.app);
      retries.read();
      if (retries.open.size) {
        recoveryState.lifecycleRetries = Object.fromEntries([...retries.open.entries()].sort());
      }
    }
    if (typeof bundle.localStorage?.["orbit-projects-last-login"] === "string" && bundle.localStorage["orbit-projects-last-login"]) {
      recoveryState.lastLogin = bundle.localStorage["orbit-projects-last-login"];
    }
    const splitSections = {};
    for (const key of Object.keys(bundle.localStorage || {}).sort()) {
      if (key === "split-explorer-sections" || key.startsWith("split-explorer-sections:")) {
        splitSections[key] = stableJson(bundle.localStorage[key]);
      }
    }
    if (Object.keys(splitSections).length) recoveryState.splitSections = splitSections;
    if (typeof bundle.localStorage?.["split-explorer-sections-account"] === "string" && bundle.localStorage["split-explorer-sections-account"]) {
      recoveryState.splitSectionsAccount = bundle.localStorage["split-explorer-sections-account"];
    }
    if (Array.isArray(bundle.localStorage?.["split-explorer-own-history"]) && bundle.localStorage["split-explorer-own-history"].length) {
      recoveryState.splitOwnHistory = stableJson(bundle.localStorage["split-explorer-own-history"]);
    }
    if (typeof bundle.localStorage?.["split-explorer-history-pruned"] === "string" && bundle.localStorage["split-explorer-history-pruned"]) {
      recoveryState.splitHistoryPruned = bundle.localStorage["split-explorer-history-pruned"];
    }

    const rebuildableCaches = [];
    for (const rel of [...bundle.files.keys()].sort()) {
      if (
        rel === ".obsidian/plugins/orbit-identity/index/sources.cache.json"
        || rel === ".obsidian/plugins/orbit-identity/history-entries.json"
        || rel.startsWith(".obsidian/plugins/orbit-identity/journal-cache/")
        || rel.startsWith(".obsidian/plugins/orbit-identity/snapshots/")
        || rel === ".obsidian/plugins/orbit-identity/rollover.json"
        || rel.startsWith(".obsidian/plugins/orbit-projects/snapshots/")
      ) {
        rebuildableCaches.push(rel);
      }
    }

    const sectionRulesRaw = (await adapter.exists(".split-explorer")) ? await adapter.read(".split-explorer") : "";
    const teamConfig = {
      scopeFile: (await adapter.exists("Collaboration/team/scope.json")) ? "Collaboration/team/scope.json" : null,
      teamFile: (await adapter.exists("Collaboration/team/team.json")) ? "Collaboration/team/team.json" : null,
      tieBreaker: teamObj?.tieBreaker || "",
      decisionFormat: teamObj?.decisionFormat || 1,
      watchedFolders: scopeObj ? [...scopeObj.watchedFolders] : [],
      excludedFolders: scopeObj ? [...scopeObj.excludedFolders] : [],
      rosterSource: scopeObj?.rosterSource || "",
      sectionRulesFile: sectionRulesRaw ? ".split-explorer" : null,
      sectionRules: sectionRulesRaw ? parseSectionRules(sectionRulesRaw) : [],
      teamRulesFiles: (await adapter.exists("Tools/obsidian"))
        ? ((await adapter.list("Tools/obsidian")).files || []).sort()
        : [],
      ...(syncPolicy ? { syncPolicy: stableJson(syncPolicy) } : {}),
      ...(accessRules ? { accessRules } : {}),
      ...(protectionRules ? { protectionRules } : {}),
      ...(teamLayout ? { layout: teamLayout } : {}),
      ...(teamProjects ? { projects: teamProjects } : {}),
      ...(teamRegistries ? { registries: teamRegistries } : {}),
    };

    const journalDiagnostics = journal.errors();
    const journalHeld = journal.held();
    for (const err of journalDiagnostics) {
      addWarning(err.path || "", "journal-error", err.message || "Journal read error.");
    }
    for (const hf of journalHeld.files || []) {
      addWarning(hf.path || "", "held-file", hf.reason || hf.message || "Held file.");
    }
    for (const hr of journalHeld.records || []) {
      const hrPath = hr.path || (Array.isArray(hr.paths) && hr.paths[0]) || "";
      const hrEntity = hr.entity || hr.kind || "";
      const hrEntityId = hr.entityId || hr.id || "";
      addWarning(hrPath, "held-record", hr.reason || hr.message || "Held record.", {
        ...(hrEntity ? { entity: hrEntity } : {}),
        ...(hrEntityId ? { entityId: hrEntityId } : {}),
      });
    }
    journal.dispose();

    const expectedWarnings = sortedBy(
      warnings,
      w => `${w.path}:${w.kind}:${w.entityId || ""}:${w.reason}`,
    );

    return {
      store: bundle.name,
      edition: "team",
      build: bundle.meta?.build || "",
      layout: bundle.meta?.layout || 2,
      storeRoot: bundle.meta?.storeRoot || "Collaboration",
      referenceClock: now,
      description,
      peopleMustStillSee,
      knownReaderDefects,
      expectedWarnings,
      collections: {
        people: sortedBy(people, x => x.oldId),
        devices: sortedBy(devices, x => x.oldId),
        tasks: sortedBy(tasks, x => `${x.oldFile}:${x.oldId}`),
        comments: sortedBy(comments, x => x.oldId),
        decisions: sortedBy(decisions, x => x.oldId),
        messages: sortedBy(messages, x => x.oldId),
        pages,
        lifecycleOps: sortedBy(lifecycleOps, x => x.oldId),
        lifecycleActions: sortedBy(lifecycleActions, x => `${x.when}:${x.oldId}`),
        attachments: sortedBy(attachments, x => x.oldId),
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
          pluginSettings: sortedBy(pluginSettings, p => p.oldId),
          delivery: sortedBy(delivery, d => d.oldId),
          historyBaseline: sortedBy(historyBaseline, h => h.oldId),
          syncDeviceFiles: sortedBy(syncDeviceFiles, s => s.oldId),
          syncState: sortedBy(syncState, x => x.oldId),
          recoveryState,
          rebuildableCaches,
          localStorage: Object.fromEntries(Object.keys(bundle.localStorage || {}).sort().map(k => [k, stableJson(bundle.localStorage[k])])),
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
