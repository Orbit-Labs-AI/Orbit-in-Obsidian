import { obsidianSync } from "../../contracts/obsidian-sync.ts";
import { surroundings } from "../../contracts/services.ts";
import {
  decisions, endHold, gitCarries, recordChoice, recordHold, settingsUnavailable, stops, syncDevice, syncHold, syncPause, syncRelease,
  transport, type Transport,
} from "../../contracts/sync.ts";
import { Refusal, updateSettings, type Context, type Name, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { meant } from "./said.ts";

const day = 86_400_000;
const pending = { zh: "还有修改没有同步完成，请检查同步页。", en: "Some changes are not in step. Check the sync page." };
const paused = { zh: "本机已暂停同步。", en: "Sync is paused on this device." };
const damaged = { zh: "无法读取本机的同步设置，Git 同步已关闭。", en: "Git sync is off because this device’s settings could not be read." };
const changed = () => new Refusal("outdated", { zh: "同步状态已变化，请重新检查。", en: "The sync state changed. Check again." });
const holdBusy = (label: Name): Name => ({ zh: "“" + label.zh + "”仍在进行中，请等待完成后再试。", en: label.en + " is still in progress. Wait for it to finish, then try again." });

export async function controls(context: Context, tell: () => void, carrier: () => Transport) {
  const road = context.has(transport) ? context.use(transport) : null;
  const native = context.has(obsidianSync) ? context.use(obsidianSync) : null;
  const device = context.has(syncDevice) ? context.use(syncDevice) : null;
  let broken = await device?.inspect();
  const active = new Set<string>(), reserved = new Set<string>();
  const invalid = () => {
    if (broken && context.get(decisions, "git")?.version !== broken) return true;
    try { context.setting(gitCarries); return false; }
    catch (error) {
      if (error instanceof Refusal && error.reason === "invalid") return true;
      throw error;
    }
  };
  const team = context.workspace.kind === "team";
  const nativeHere = () => context.has(surroundings) && context.use(surroundings).carrier === "obsidian-sync";
  const byGit = () => !!road && !invalid() && context.setting(gitCarries) && !(team && nativeHere());
  const byNative = () => !team && nativeHere();
  const needsGit = () => !team || byGit() ? null : !road ? {
    zh: "团队仓库必须通过 Git 同步。请在电脑上打开此仓库并设置 Git。",
    en: "A shared workspace needs Git sync. Open this vault on a computer and set up Git.",
  } : nativeHere() ? {
    zh: "请先在 Obsidian 设置中断开此仓库的个人同步，再启用 Git 同步。Obsidian Sync 不能在成员之间传递修改。",
    en: "Disconnect personal Sync for this vault in Obsidian settings, then enable Git sync. Obsidian Sync cannot deliver changes between members.",
  } : {
    zh: "团队仓库必须通过 Git 同步。请在同步设置中核对远端地址并启用 Git 同步。",
    en: "A shared workspace needs Git sync. Check the remote and enable Git in Sync settings.",
  };
  const snapshot = () => {
    const now = context.now(), pause = context.get(stops, "pause");
    const held = [...context.all(stops)].filter(row => row.token !== "pause");
    const since = pause?.since, until = pause?.until ?? null, teamGit = needsGit();
    const current = since && (!until || Date.parse(until) > now) ? { since, until, long: !until && now - Date.parse(since) > day } : null;
    return {
      ...(current && { paused: current }),
      ...(held.length && { holds: held.map(row => {
        const interrupted = row.left || !active.has(row.token);
        return { operation: row.operation, for: row.for, token: interrupted ? row.token : "", interrupted };
      }) }),
      ...(invalid() && { damaged: true }),
      ...(teamGit && { teamGit }),
    };
  };
  const update = () => {
    const state = snapshot();
    road?.suspend(reserved.size > 0 || !!state.holds || !!state.paused);
    context.work.forget("pause");
    if (state.paused) {
      const { since, until, long } = state.paused;
      if (!long) context.work.at(until ?? new Date(Date.parse(since) + day + 1).toISOString(), "pause", update);
    }
    tell();
  };
  context.defer(context.live(stops, {}, update));
  if (native) context.defer(native.watch(tell));
  update();

  function add(tx: Tx, input: Of<typeof recordHold.input>) {
    if (!input.operation.trim() || !input.for.zh.trim() || !input.for.en.trim()) throw changed();
    let count = 0;
    for (const prior of tx.all(stops)) {
      if (prior.token === "pause") continue;
      if (prior.operation === input.operation && active.has(prior.token) && !prior.left) throw new Refusal("busy", holdBusy(prior.for));
      count++;
    }
    if (count >= 128) throw new Refusal("full", pending);
    const token = tx.create(stops, { ...input, since: tx.now, left: false });
    tx.onSaved(() => { active.add(token); reserved.delete(input.operation); road?.suspend(true); });
    return { token };
  }

  async function release(input: Of<typeof syncRelease.input>, turn: Speaker) {
    const row = context.own.get(stops, input.token);
    if (!row || input.token === "pause") throw changed();
    await context.own.call(endHold, input, { expect: row.$.revision, signal: turn.signal });
    update();
  }

  function finish(tx: Tx, { token, unfinished }: Of<typeof syncRelease.input>) {
    if (token === "pause" || !tx.get(stops, token)) throw changed();
    if (unfinished) tx.change(stops, token, { left: true });
    else tx.delete(stops, token);
    tx.onSaved(() => active.delete(token));
  }

  async function settle(signal: AbortSignal) {
    const no = (says: Name) => ({ settled: false, says });
    const state = snapshot();
    if (state.damaged) return no(damaged);
    if (state.teamGit) return no(state.teamGit);
    if (state.holds) return no(holdBusy(state.holds[0]!.for));
    if (state.paused || reserved.size) return no(paused);
    if (byNative()) {
      const report = native?.inspect();
      if (!report || report.phase !== "settled" || report.otherTypesOff) return no(report?.summary ?? pending);
    }
    if (byGit()) {
      const git = carrier();
      await git.now(signal);
      const { phase, waiting, says, ownCommits, apart } = git.state;
      if (phase !== "settled" || waiting || apart || ownCommits || [...git.held()].some(([, why]) => !meant(why))) return no(says ?? pending);
      const after = snapshot();
      if (after.damaged || after.holds || after.paused || !byGit()) return no(pending);
    }
    return { settled: true, says: null };
  }

  return {
    byGit, byNative, snapshot, settle, update,
    pending(operation: string) {
      reserved.add(operation);
      road?.suspend(true);
      return () => { if (reserved.delete(operation) && !context.signal.aborted) update(); };
    },
    operations: {
      recordHold: add,
      syncHold: {
        async run(input: Of<typeof syncHold.input>, turn: Speaker) {
          const { out } = await context.own.call(recordHold, input, { signal: turn.signal });
          try {
            for (const row of context.own.all(stops)) {
              if (row.token !== "pause" && row.token !== out.token && row.operation === input.operation && !active.has(row.token)) {
                await release({ token: row.token }, turn);
              }
            }
            await road?.drained();
            turn.signal.throwIfAborted();
            return out;
          } catch (error) {
            active.delete(out.token);
            tell();
            throw error;
          }
        },
      },
      endHold: finish,
      syncRelease: { run: release },
      syncPause(tx: Tx, { minutes }: Of<typeof syncPause.input>) {
        const until = minutes ? new Date(Date.parse(tx.now) + minutes * 60_000).toISOString() : null;
        const current = tx.get(stops, "pause");
        if (current) tx.change(stops, "pause", { since: tx.now, until });
        else tx.create(stops, { operation: syncPause.id, for: paused, since: tx.now, ...(until && { until }), left: false }, { key: "pause" });
        tx.onSaved(() => road?.suspend(true));
      },
      syncResume(tx: Tx) {
        if (tx.get(stops, "pause")?.since) tx.change(stops, "pause", { since: null, until: null });
      },
      recordChoice(tx: Tx, { version }: Of<typeof recordChoice.input>) {
        if (!broken || version !== broken) throw changed();
        if (tx.get(decisions, "git")) tx.change(decisions, "git", { version });
        else tx.create(decisions, { version }, { key: "git" });
      },
      chooseDevice: {
        async run({ enabled }: { enabled: boolean }, turn: Speaker) {
          if (!invalid()) throw changed();
          const version = broken && await device!.inspect();
          if (version === settingsUnavailable) throw new Refusal("unavailable", {
            zh: "仍然无法读取旧版同步插件的本机设置。请修复设置文件后重试。", en: "Orbit still cannot read the old sync settings on this device. Repair the settings file and try again.",
          });
          if (version && version !== broken) {
            if (broken === settingsUnavailable) broken = version;
            throw changed();
          }
          if (version) await device!.preserve(version);
          await turn.call(updateSettings, { for: "device", set: { [gitCarries.id]: enabled } });
          if (version) await context.own.call(recordChoice, { version }, { signal: turn.signal });
          broken = version;
          if (road) carrier();
          tell();
          return { enabled };
        },
      },
    },
  };
}
