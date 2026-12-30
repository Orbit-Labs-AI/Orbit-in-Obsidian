import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import type { GitChoice, GitDesk } from "../../../contracts/git-backup.ts";
import type { Guard } from "../../../contracts/guard.ts";
import { Refusal, type Name } from "../../../kernel/index.ts";
import { GitError, openGit, type GitRepository } from "../git/index.ts";
import type { GitCarrierOptions } from "../git-carrier/index.ts";
import { takeLock } from "../git-carrier/lock.ts";
import { explained, Trouble } from "../git-carrier/trouble.ts";
import { WorkingCopy } from "../git-carrier/working-copy.ts";
import { automation, changed, deviceFiles, fingerprint } from "./automation.ts";
import { ignorePlan } from "./ignore.ts";

type Action = Parameters<GitDesk["confirm"]>[0];
type Checks = Awaited<ReturnType<GitDesk["review"]>>;
type TimerPlan = Awaited<ReturnType<typeof automation>>;
type Repository = GitRepository & {
  staleLock?(signal: AbortSignal): Promise<string | null>;
  clearStaleLock?(version: string, signal: AbortSignal): Promise<boolean>;
};

const needsTeam: Name = {
  en: "Ask a maintainer to approve the team repository, then connect this device to that same repository.",
  zh: "请维护者先批准团队 Git 仓库，再把这台设备连接到同一个 Git 仓库。",
};

function label(address: string) {
  if (isAbsolute(address)) return basename(address);
  if (/^(https|ssh):\/\//i.test(address)) {
    const url = new URL(address);
    return url.host + url.pathname;
  }
  return address.replace(/^[^@/:]*@/, "").split(/[?#]/)[0]!;
}

async function destination(repo: GitRepository, options: GitCarrierOptions, choice: GitChoice, signal: AbortSignal) {
  const root = await realpath(options.root);
  const copy = new WorkingCopy(repo, root, await options.deviceDir(), async () => signal.throwIfAborted());
  const { remote } = await copy.check(signal);
  const { fetch, push } = await repo.effective(remote.fetch, signal);
  const name = label(fetch);
  if (!name || name.length > 220 || fetch !== push || choice.team !== undefined && isAbsolute(fetch)) throw new Trouble("addresses");
  const { branch } = await repo.settings(signal);
  if (!branch || choice.branch && branch !== choice.branch) throw new Trouble("moved");
  const mixed = !!options.obsidianSync?.();
  const [work, git] = await Promise.all([stat(root, { bigint: true }), stat(repo.folder, { bigint: true })]);
  const binding = fingerprint(root, repo.folder, repo.common, String(work.dev), String(work.ino), String(git.ino),
    branch, remote, fetch, push, choice.program, mixed);
  return { binding, team: fingerprint(fetch), name, mixed };
}

function describe(where: Awaited<ReturnType<typeof destination>>, pause: boolean): Name {
  const branch = where.mixed ? "orbit/device/…" : "orbit/history";
  const target = where.name + " · " + branch;
  return {
    en: target + ". Anyone with access to this repository can read earlier backups. If the branch changes, this device saves to a separate branch."
      + (pause ? " This pauses automatic commits, pulls and pushes in Obsidian Git." : ""),
    zh: target + "。有权读取该 Git 仓库的人也能查看过去的备份。分支有变时，这台设备将另开分支保存。"
      + (pause ? " 同时暂停 Obsidian Git 的自动提交、拉取和推送。" : ""),
  };
}

const syncWait = [50, 100, 200, 400, 800, 1_450] as const;
const syncRunning = { zh: "这个仓库正在同步，请等同步结束后再试。", en: "This vault is syncing. Try again when the sync finishes." };

async function locked<T>(folder: string, options: GitCarrierOptions, signal: AbortSignal,
  run: (verify: () => Promise<void>) => Promise<T>, name?: string, patience: readonly number[] = [],
) {
  let unlock = await takeLock(folder, options.clock, signal, name);
  for (const step of patience) {
    if (unlock) break;
    await options.clock.wait(step, signal);
    signal.throwIfAborted();
    unlock = await takeLock(folder, options.clock, signal, name);
  }
  if (!unlock) throw patience.length ? new Refusal("busy", syncRunning) : new Trouble("locked");
  try { return await run(unlock.verify); }
  finally { await unlock(); }
}

export function setup(options: GitCarrierOptions, choice: () => GitChoice | null, guard: () => Guard | null, onIgnoreChanged?: () => void) {
  const shown = new Map<Action, { version: string; stamp: string; guard: Guard | null }>();
  let handingBack = false;
  const stamp = (...parts: unknown[]) => fingerprint(choice(), guard()?.generation, ...parts);
  const offer = (action: Action, mark: string, says: Name) => {
    const old = shown.get(action);
    const version = old?.stamp === mark && old.guard === guard() ? old.version : randomUUID();
    shown.set(action, { version, stamp: mark, guard: guard() });
    return { version, says };
  };

  async function open(timers: TimerPlan, signal: AbortSignal): Promise<Repository> {
    return openGit(options.root, signal, { deviceDir: await options.deviceDir(), gitPath: choice()?.program || timers.program });
  }

  async function inspect(repo: GitRepository, signal: AbortSignal, checkingApproval = false) {
    const current = choice();
    if (!current || !guard() || current.backup && current.sync) return null;
    try { return await destination(repo, options, current, signal); }
    catch (error) {
      signal.throwIfAborted();
      if (checkingApproval && error instanceof Trouble && (error.kind === "locked" || error.kind === "unfinished")) throw error;
      if (error instanceof Trouble || error instanceof GitError && error.kind === "invalid-input") return null;
      throw error;
    }
  }

  async function approved(repo: GitRepository, signal: AbortSignal) {
    const where = await inspect(repo, signal, true);
    if (!where || (await automation(options)).active) return null;
    const local = await deviceFiles(options);
    const saved = await local.storage.read(local.approval);
    const active = choice();
    return active && guard() && saved === where.binding && (active.team === undefined || active.team === where.team) ? saved : null;
  }

  async function review(signal: AbortSignal, maintainer = false): Promise<Checks> {
    signal.throwIfAborted();
    const timers = await automation(options);
    const result: Checks = { backup: null, restore: null, ignore: null, lock: null };
    if (timers.canRestore) result.restore = offer("restore", stamp(timers.stamp), {
      en: "Restore the Obsidian Git timers saved on this device.", zh: "恢复这台设备原先的 Obsidian Git 定时设置。",
    });
    const active = choice();
    if (!active || active.runner !== "orbit") return result;
    const repo = await open(timers, signal).catch(error => {
      if (error instanceof GitError && result.restore && !signal.aborted) return null;
      throw error;
    });
    if (!repo) return result;
    try {
      const lock = guard() && await repo.staleLock?.(signal);
      if (lock) result.lock = offer("lock", stamp(repo.folder, lock), {
        en: "This index lock is over ten minutes old. Remove it only if no Git command is running.",
        zh: "索引锁已存在超过十分钟。请确认没有 Git 命令在运行，再移除它。",
      });
      if (guard() && (maintainer || active.team === undefined)) {
        const plan = await ignorePlan(options);
        if (plan) result.ignore = offer("ignore", stamp(repo.folder, plan.stamp), {
          en: "Update only Orbit’s rules in .gitignore. Keep plugin settings and private files out of Git.",
          zh: "仅更新 .gitignore 中 Orbit 管理的规则，不把插件设置和私人文件加入 Git。",
        });
      }
      const where = await inspect(repo, signal);
      if (where) {
        if (active.team !== undefined && active.team !== where.team && !maintainer) throw new Refusal("forbidden", needsTeam);
        result.backup = offer("backup", stamp(where.binding, timers.stamp), describe(where, timers.active));
      }
      return result;
    } finally { await repo.dispose(); }
  }

  const confirm: GitDesk["confirm"] = async (action, version, signal, authorize, handback) => {
    const token = shown.get(action);
    if (!token || token.version !== version) return false;
    shown.delete(action);
    const protect = guard(), active = choice(), generation = protect?.generation;
    const check = () => {
      signal.throwIfAborted();
      if (guard() !== protect || protect?.generation !== generation || choice() !== active) changed();
    };
    if (protect !== token.guard) return false;
    try {
      const local = await deviceFiles(options);
      return await locked(local.directory, options, signal, async verify => {
        const timers = await automation(options);
        if (action === "restore") {
          if (!timers.canRestore || stamp(timers.stamp) !== token.stamp) return false;
          await verify();
          check();
          if (active?.runner === "orbit" && (active.backup || active.sync)) {
            if (!handback) return false;
            handingBack = true;
            try {
              await handback();
              await timers.restore(() => {
                signal.throwIfAborted();
                if (choice()?.runner !== "obsidian-git") changed();
              });
            } finally { handingBack = false; }
          } else await timers.restore(check);
          return true;
        }
        if (active?.runner !== "orbit") return false;
        const repo = await open(timers, signal);
        try {
          return await locked(repo.folder, options, signal, async owns => {
            const ready = async () => { await Promise.all([verify(), owns()]); check(); };
            if (action === "lock") {
              const lock = await repo.staleLock?.(signal);
              if (!lock || !repo.clearStaleLock || stamp(repo.folder, lock) !== token.stamp) return false;
              await ready();
              return repo.clearStaleLock(lock, signal);
            }
            if (!protect) return false;
            if (action === "ignore") {
              const plan = await ignorePlan(options);
              if (!plan || stamp(repo.folder, plan.stamp) !== token.stamp) return false;
              await ready();
              await plan.write(protect, check, onIgnoreChanged);
              return true;
            }
            const where = await inspect(repo, signal);
            if (!where || stamp(where.binding, timers.stamp) !== token.stamp) return false;
            await ready();
            if (active.team !== undefined && active.team !== where.team) {
              if (!authorize) return false;
              await authorize(where.team);
            }
            signal.throwIfAborted();
            if (guard() !== protect || protect.generation !== generation) return false;
            const reviewed = choice();
            if (!reviewed || reviewed.team !== undefined && reviewed.team !== where.team) return false;
            const valid = () => {
              signal.throwIfAborted();
              if (guard() !== protect || protect.generation !== generation || choice() !== reviewed) changed();
            };
            await timers.pause(valid, () => local.storage.write(local.approval, where.binding, valid));
            return true;
          }, undefined, syncWait);
        } finally { await repo.dispose(); }
      }, "orbit-git-" + fingerprint(local.key) + ".lock");
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Refusal && error.reason === "stale" || error instanceof Trouble && error.kind === "locked") return false;
      throw error;
    }
  };

  async function activate(current: GitChoice, signal: AbortSignal) {
    const check = () => {
      signal.throwIfAborted();
      if (current !== choice()) changed();
    };
    if (current.runner === "obsidian-git") {
      if (handingBack) return;
      const timers = await automation(options);
      if (timers.canRestore) await timers.restore(check);
    } else if (current.sync && !current.backup && guard()) {
      const timers = await automation(options);
      if (!timers.active) return;
      const repo = await open(timers, signal);
      try {
        if (!await inspect(repo, signal)) throw new Trouble("moved");
        await locked(repo.folder, options, signal, async verify => {
          await verify();
          await timers.pause(check);
        });
      } finally { await repo.dispose(); }
    }
  }

  return {
    async review(signal: AbortSignal, maintainer?: boolean) {
      try { return await review(signal, maintainer); }
      catch (error) {
        signal.throwIfAborted();
        if (error instanceof Refusal) throw error;
        if (error instanceof GitError || error instanceof Trouble) throw new Refusal("failed", explained(error)[1]);
        changed();
      }
    },
    confirm, approved, activate,
  };
}
