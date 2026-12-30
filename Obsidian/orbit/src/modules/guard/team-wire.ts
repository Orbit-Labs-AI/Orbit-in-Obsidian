import {
  approvePluginBuild, approvedBuilds, forgetHeldConfig, guardGit, heldConfig, heldConfigChanged, heldConfigReasons,
  privateMoves, protectedRules, teamGuardStatus, updateProtectedPaths,
  type GitTeamFileVerdict, type GuardTeamReason, type HeldConfigReason, type Maintainers,
} from "../../contracts/guard-team.ts";
import type { PlaceRule } from "../../contracts/access-touches.ts";
import type { Moving } from "../../contracts/guard.ts";
import { files, Refusal, type Context, type Eye, type Key, type Of, type Tx } from "../../kernel/index.ts";
import { cleaned, destinationIn } from "../../shared/home.ts";
import { evaluatePlaceRule, type PlaceAction } from "./place-rule.ts";
import { compileProtection, effectiveProtection, topLevelSegment, validateProtectionPatch } from "./protected.ts";
import { classifyConfigPath, validateApprovedBuildInput, verifyTeamPluginBuild } from "./plugins.ts";
import { HeldConfigTracker, normalizeBlobOid, type PulledConfigTarget } from "./held-config.ts";
import type { MaintainersPart } from "./maintainers.ts";
import { GUARD_PROTECTED_KEY } from "./old.ts";

type Remember = (apply: (tx: Tx) => void) => Promise<void>;
type Hook = Of<typeof teamGuardStatus.output>["hookStatus"];

function requireMaintainer(roles: Maintainers, tx: Tx) {
  if (tx.by.agent || roles.maintains(tx.by.person) !== true) throw new Refusal("unverified", updateProtectedPaths.refuses.unverified);
}

function replace(before: readonly string[], after: readonly string[]) {
  const order = [...new Set(after)];
  return { add: order.filter(p => !before.includes(p)), remove: before.filter(p => !order.includes(p)), order };
}

export function teamProtection(context: Context, part: MaintainersPart, remember: Remember, hook: () => Hook, privateFolders: () => readonly string[]) {
  const vault = context.has(files) ? context.use(files) : undefined;
  const roles = part.maintainers, team = context.workspace.kind === "team";
  const policy = () => context.get(protectedRules, GUARD_PROTECTED_KEY);
  const git = team && context.has(guardGit) ? context.use(guardGit) : null;
  const protection = () => {
    const row = policy();
    const rules = row && { ...row, privateFolder: row.privateFolder ?? "", unproven: row.unproven || !!row.$.open.length };
    const unsure = !row && part.refused().some(({ change }) => change.in === protectedRules.id);
    return effectiveProtection(rules ?? null, unsure ? null : part.snapshot().verified);
  };

  function decide(person: string, agent: boolean, arriving = false) {
    const roster = part.snapshot(), { rules } = protection(), compiled = compileProtection(rules);
    const login = Object.keys(roster.logins).find(name => roster.logins[name] === person);
    const actor = {
      workspace: context.workspace.kind, byAgent: agent, verified: roster.verified,
      maintains: !arriving && roles.maintains(person) === true, maintainers: roles.people(),
      ...(!arriving && { person, ...(login && { login }) }), rules, privateFolders: privateFolders(),
    };
    return (path: string, action: PlaceAction, to?: string, isFolder = false, existingTopLevels?: ReadonlySet<string>) =>
      evaluatePlaceRule({ ...actor, path, action, isFolder, ...(to && { to }), ...(existingTopLevels && { existingTopLevels }) }, compiled);
  }

  const place: PlaceRule = (touch, by) => {
    if (touch.does === "look-after") return null;
    if (by.maintains && !by.agent && by.person === context.me && context.role() === "maintainer"
      && roles.maintains(by.person) === null && !part.snapshot().diverged) return null;
    const path = cleaned(touch.path), to = "into" in touch ? destinationIn(path, touch.into) : undefined;
    const root = (to ?? (touch.does === "create" ? path : "")).split("/")[0];
    const existing = root && vault ? new Set(vault.get(root)?.folder ? [root] : []) : undefined;
    const verdict = decide(by.person, !!by.agent)(path, touch.does === "hand-over" ? "manage" : touch.does, to, false, existing);
    return verdict.allowed ? null : { yes: false, code: "protected", from: verdict.path, says: verdict.says, ask: verdict.ask } as const;
  };

  function batch(arriving: boolean, signal: AbortSignal) {
    const judge = decide(context.me, false, arriving);
    const targets: PulledConfigTarget[] = [];
    const builds = new Map<string, { file: Moving; asset: string; proof: GitTeamFileVerdict | null }[]>();
    const deferred = new Map<string, GuardTeamReason>();
    const verified = part.snapshot().verified === true;
    function config(file: Moving, reason: HeldConfigReason | null, build: boolean) {
      if (reason) deferred.set(file.path, reason === "unverified" ? "unverified-device" : "team-file");
      targets.push({ path: file.path, head: file.gone ? "" : file.version ?? "", disk: "", build,
        verdict: reason ? { passes: false, reason, unverifiable: reason === "unverified" } : { passes: true } });
    }
    async function inspect(file: Moving, plugin?: { pluginId: string; asset: string }, settings = false) {
      const answer = git && verified ? await git.verifyTeamFile(file.path, signal, file.tip) : null;
      signal.throwIfAborted();
      const proof = answer && answer.path === file.path && !answer.unverifiable &&
        (file.gone ? answer.headBlob === "" : !!file.version && answer.headBlob === file.version) ? answer : null;
      if (plugin) {
        const list = builds.get(plugin.pluginId) ?? [];
        list.push({ file, asset: plugin.asset, proof });
        builds.set(plugin.pluginId, list);
      } else if (settings) config(file, !proof ? "unverified" : proof.trusted ? null : "untrusted", false);
      else if (!proof?.trusted) deferred.set(file.path, proof ? "protected" : "unverified-device");
    }
    function check(file: Moving): GuardTeamReason | Promise<void> | undefined {
      if (!team) return;
      const entry = classifyConfigPath(file.path);
      if (entry.kind === "team-config" || entry.kind === "plugin-build") {
        if (!file.tracked) return;
        if (arriving) return inspect(file, entry.kind === "plugin-build" ? entry : undefined, true);
        return roles.maintains(context.me) === true ? undefined : verified ? "team-file" : "unverified-device";
      }
      const action = file.gone ? "delete" : file.created ? "create" : "edit";
      const verdict = file.topLevelChange ? judge(topLevelSegment(file.path), action, undefined, true) : judge(file.path, action);
      if (verdict.allowed) return;
      if (arriving) return inspect(file);
      return verdict.reason === "unsafe-agent-target" ? "protected" : verdict.reason;
    }
    async function finish() {
      for (const [pluginId, assets] of builds) {
        const row = context.get(approvedBuilds, `plugin:${pluginId}`);
        const approved = row && !row.$.open.length && validateApprovedBuildInput(row).ok ? new Map([[pluginId, row]]) : new Map();
        const verdict = verifyTeamPluginBuild({
          pluginId, trackedByGit: true, approvedBuilds: approved,
          commitMaintained: assets.some(a => !a.proof) ? null : assets.every(a => a.proof?.trusted),
          presentDigests: Object.fromEntries(assets.filter(a => !a.file.gone).map(a => [a.asset, a.proof?.sha256 ?? ""])),
        });
        for (const { file } of assets) config(file, verdict.ok ? null : verdict.reason, true);
      }
      if (targets.length) {
        await saveHeld(context, targets, remember, signal);
        context.emit(heldConfigChanged, null);
      }
      return deferred;
    }
    return { check, finish };
  }

  const operations = {
    forgetHeldConfig(tx: Tx, { entries }: Of<typeof forgetHeldConfig.input>) {
      for (const id of entries) tx.delete(heldConfig, id);
    },
    updateProtectedPaths(tx: Tx, input: Of<typeof updateProtectedPaths.input>) {
      requireMaintainer(roles, tx);
      const old = tx.get(protectedRules, GUARD_PROTECTED_KEY);
      const defaults = protection().rules;
      const paths = [...new Set(input.paths ?? defaults.paths)], allow = [...new Set(input.allow ?? defaults.allow)];
      if (!validateProtectionPatch({ paths, allow }).ok) throw new Refusal("invalid-path", updateProtectedPaths.refuses["invalid-path"]);
      const options = { topLevel: input.topLevel ?? defaults.topLevel, gitHook: input.gitHook ?? defaults.gitHook };
      if (old) {
        tx.expect(old.$.revision);
        tx.change(protectedRules, GUARD_PROTECTED_KEY, { ...options, paths: replace(old.paths, paths), allow: replace(old.allow, allow), unproven: false });
      } else tx.create(protectedRules, { ...options, paths, allow, unproven: false }, { key: GUARD_PROTECTED_KEY });
      return { paths, allow, ...options };
    },
    approvePluginBuild(tx: Tx, input: Of<typeof approvePluginBuild.input>) {
      requireMaintainer(roles, tx);
      const pluginId = input.pluginId.toLowerCase(), key: Key<"plugin"> = `plugin:${pluginId}`;
      const prior = tx.get(approvedBuilds, key);
      if (prior) tx.expect(prior.$.revision);
      if (input.remove) {
        if (prior) tx.change(approvedBuilds, key, { assets: Object.fromEntries(Object.keys(prior.assets).map(id => [id, null])) });
      } else {
        const checked = validateApprovedBuildInput({ pluginId, assets: input.assets ?? {} });
        if (!checked.ok) throw new Refusal("invalid-digest", approvePluginBuild.refuses["invalid-digest"]);
        const assets = checked.normalized;
        if (prior) {
          const clear = Object.fromEntries(Object.keys(prior.assets).filter(id => !(id in assets)).map(id => [id, null]));
          tx.change(approvedBuilds, key, { assets: { ...clear, ...assets }, source: "orbit" });
        } else tx.create(approvedBuilds, { pluginId, assets, source: "orbit" }, { key });
      }
      return { pluginId, approved: !input.remove };
    },
    async teamGuardStatus(_: unknown, eye: Eye): Promise<Of<typeof teamGuardStatus.output>> {
      const canBegin = await part.canBegin(eye);
      const founderDevice = !eye.by.agent && part.founderDevice();
      const roster = part.snapshot(), { rules, fallbackActive } = protection();
      const held = [...eye.all(heldConfig)], latest = [...eye.all(privateMoves)].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))[0];
      const signing = git && roster.verified ? await git.signerStatus(eye.signal) : null;
      return {
        canBegin, founders: [...roster.founders ?? []],
        ...founderDevice && { founderDevice },
        ...(!eye.by.agent && roster.earlierMaintainers && { earlierMaintainers: roster.earlierMaintainers }),
        ...(roster.waitingForRoster && { waitingForRoster: roster.waitingForRoster }),
        verified: roster.verified, administrator: roster.administrator, maintains: roles.maintains(context.me),
        maintainers: roles.people(), diverged: roster.diverged, fallbackActive,
        protection: { paths: rules.paths, allow: rules.allow, topLevel: rules.topLevel, gitHook: rules.gitHook, unproven: !!rules.unproven },
        signerState: signing?.state ?? "missing", signingUnavailable: signing?.signing.unavailable ?? true,
        refusedWrites: eye.by.agent ? [] : part.refused().slice(-20).map(({ wrote, change }) => ({
          author: (wrote.by?.person ?? "").slice(0, 200),
          target: (change.in === "config.settings" ? Object.keys(change.set).map(field => field.split("/").at(-1)).join(", ") : change.in).slice(0, 300),
        })),
        heldConfigCount: held.length, heldConfig: eye.by.agent ? [] : held.slice(0, 100).flatMap(({ path, reason, at }) =>
          at ? [{ path, reason, at, says: heldConfigReasons[reason] }] : []),
        hookStatus: hook(),
        lastPrivateSort: latest?.at ? { at: latest.at, moved: latest.moved.length, removed: latest.removed.length,
          secrets: latest.secrets, waiting: latest.waiting, failed: latest.failed } : null,
        hasAcceptedErases: context.acceptedErases().size > 0,
      };
    },
  };
  return { place, batch, operations };
}

async function saveHeld(context: Context, targets: PulledConfigTarget[], remember: Remember, signal: AbortSignal) {
  const tracker = new HeldConfigTracker();
  const before = new Map([...context.all(heldConfig)].map(row => [row.path, row]));
  for (const row of before.values()) tracker.hold({
    path: row.path, head: row.head, disk: row.disk, reason: row.reason, found: row.found, at: Date.parse(row.at ?? "") || 0,
    ...(row.ran && { ran: row.ran }), ...(row.app && { app: row.app }),
  });
  tracker.verifyPulledObsidian(targets, { now: context.now() });
  const updates = tracker.list().filter(row => {
    const old = before.get(row.path);
    return !old || old.head !== row.head || old.reason !== row.reason;
  });
  const removed = [...before.values()].filter(row => !tracker.get(row.path));
  signal.throwIfAborted();
  if (removed.length) await context.own.call(forgetHeldConfig, { entries: removed.map(row => row.entry) }, { expect: removed.map(row => row.$.revision) });
  if (!updates.length) return;
  await remember(tx => {
    signal.throwIfAborted();
    for (const item of updates) {
      const old = before.get(item.path);
      const values = { ...item, head: normalizeBlobOid(item.head), at: tx.now };
      if (old) {
        tx.expect(old.$.revision);
        tx.change(heldConfig, old.entry, values);
      } else tx.create(heldConfig, values);
    }
  });
}
