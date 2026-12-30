import { legacyPrivateFolder, orbitFolder, privateFolder } from "../../shared/orbit-root.ts";
import type { App, Events, FileSystemAdapter } from "obsidian";
import type { HostDevice } from "../../contracts/platform.ts";
import type { LastPictures } from "../../contracts/ui.ts";
import { gitDesk, gitProgram, receiptScope, type GitDesk } from "../../contracts/git-backup.ts";
import { recordHealth } from "../../contracts/system.ts";
import type { NoteVersionsController } from "../history/index.ts";
import { deviceCare, sharedCare } from "../services/system-care.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { privateFiles, vaultHistory, type PrivateFiles } from "../../contracts/services.ts";
import { guardGit, installPreflightHost, teamFoundHost, teamOrigin } from "../../contracts/guard-team.ts";
import { conflictFiles } from "../../contracts/conflict.ts";
import { gitCarries, syncDevice, transport } from "../../contracts/sync.ts";
import { offer as offerService, Orbit, privatePath, Refusal, type Clock, type Module, type Setup } from "../../kernel/index.ts";
import { syncVault } from "../obsidian-sync/borrowed.ts";
import type { PagesRuntime } from "../pages/obsidian.ts";
import { createPrivateFiles, isDefaultPrivateFiles } from "../services/private-files.ts";
import { deviceName } from "./form.ts";
import { backupProof, canResumeDevice, device, ephemeralDevice, hash, random, type HostRenewal, type ThisDevice } from "./device.ts";
import { phone, watched, type Disk, type Storage } from "./disk.ts";
import { deviceServices, kernel, type Host } from "./kernel.ts";
import type { Local } from "./local.ts";
import { busy, changed, failed, lost, rebuilt, type Tell } from "./messages.ts";
import { checkWorkspace, markTeam, monitor, teamMarker } from "./location.ts";
import { clearFoundTicket, consumeFoundTicket, duringFounding, saveFoundTicket, type FoundTicketStore, type PendingFoundTicket } from "./found-ticket.ts";
import { abortable, owner } from "./owner.ts";
import {
  changePerson,
  currentOf,
  discoverVaultPersons,
  loadRoster,
  othersOf,
  profileFor,
  recoveryCandidates,
  touchPresent,
  type PersonChange,
  type Roster,
  type VaultPerson,
} from "./people.ts";
import { createLastPictures } from "./pictures.ts";
import { beforeFirstStore, forRecords } from "./records.ts";
import type { ObsidianSyncRuntime } from "../obsidian-sync/adapter.ts";
import { vaultPrivacy } from "./privacy.ts";
import { attachRole } from "./role.ts";
import { guarded, offline, projection, recover } from "./storage.ts";

export function watch(app: App, time: Clock, life: AbortSignal, arrived: (path?: string) => void, touched: (path: string, folder: boolean, deleted: boolean) => void,
  renamed: (from: string, to: string, folder: boolean) => void) {
  const { vault } = app;
  let report: ((path?: string) => void) | undefined;
  const brought = (path: string) => {
    if (path.startsWith(orbitFolder) && !path.includes("/.")) report?.(path.slice(orbitFolder.length));
    arrived(path);
  };
  const notify = (path: string, folder = false, deleted = false) => { touched(path, folder, deleted); brought(path); };
  const refs = [
    vault.on("create", file => notify(file.path)),
    vault.on("modify", file => notify(file.path)),
    vault.on("delete", file => notify(file.path, "children" in file, true)),
    vault.on("rename", (file, old) => { renamed(old, file.path, "children" in file); brought(old); brought(file.path); }),
    (vault as Events).on("raw", path => {
      if (typeof path !== "string") return;
      if (path.startsWith(vault.configDir + "/")) arrived(path);
      else if (path.includes(".git")) touched(path, false, false);
    }),
  ];
  life.addEventListener("abort", () => { for (const ref of refs) vault.offref(ref); }, { once: true });
  const observe: Disk["watch"] = (changed, signal) => {
    if (signal.aborted) return;
    report = changed;
    time.woke(() => arrived(), signal);
    signal.addEventListener("abort", () => { report = undefined; }, { once: true });
  };
  return { observe, brought };
}

export interface PendingIdentity {
  readonly kind: "solo" | "team";
  readonly candidates: readonly VaultPerson[];
  choose(choice: "new" | string): Promise<void>;
}

interface Options {
  readonly version: string;
  readonly language: () => "en" | "zh";
  readonly clock: Clock;
  readonly device: HostDevice;
  readonly pages?: Pick<PagesRuntime, "note" | "carriedMoves" | "bindStorage" | "conflicts">;
  readonly sync?: ObsidianSyncRuntime;
  readonly backupHistory?: NoteVersionsController["backupHistory"];
  readonly carrier?: "git" | "obsidian-sync" | null;
  readonly foundTickets?: FoundTicketStore;
  leave?(): Promise<void>;
  leaveFailed?(hung?: boolean): void;
  askIdentity?(pending: PendingIdentity): void;
  readonly onPictures?: (pictures: LastPictures) => void;
  readonly onOwner?: () => void | Promise<void>;
  restart(newAuthor?: boolean): void;
}


async function location(app: App, tell: Tell, signal: AbortSignal, desktop: boolean) {
  const skip = (path: string) => tell({ en: `Orbit skipped an unreadable entry: ${orbitFolder}` + path, zh: `Orbit 已跳过无法读取的条目：${orbitFolder}` + path });
  const { adapter } = app.vault;
  const info = app as App & { appId?: string };
  if (!desktop) {
    if (!info.appId) throw new Error("No vault identifier");
    return { folder: info.appId, files: phone(adapter, skip), mobile: true };
  }
  const { computer } = await import("../desktop/disk.ts");
  const folder = (adapter as FileSystemAdapter).getBasePath();
  return { folder, files: computer(folder, skip, { signal }), mobile: false };
}

async function askSharing(language: Options["language"], signal: AbortSignal, tell: Tell, choose: (answer: "solo" | "team") => Promise<void>) {
  const { Notice, ButtonComponent } = await import("obsidian");
  if (signal.aborted) return;
  const zh = language() === "zh", fragment = document.createDocumentFragment();
  fragment.createDiv({ text: zh
    ? "这台设备的 Obsidian Sync 尚未完成同步，Orbit 还不知道是否有其他人使用这个仓库。关闭提示可下次再选。"
    : "Obsidian Sync has not finished on this device. Orbit cannot tell if others use this vault. Close to decide next time." });
  const actions = fragment.createDiv({ cls: "modal-button-container" });
  const notice = new Notice(fragment, 0);
  const hide = () => notice.hide();
  signal.addEventListener("abort", hide, { once: true });
  let answering = false;
  const button = (label: string, answer: "solo" | "team") => new ButtonComponent(actions).setButtonText(label).onClick(async event => {
    if (!event.isTrusted || signal.aborted || answering) return;
    answering = true;
    signal.removeEventListener("abort", hide);
    hide();
    try { await choose(answer); }
    catch { if (!signal.aborted) tell(failed); }
  });
  button(zh ? "只有我使用" : "Only I use it", "solo");
  button(zh ? "还有其他人使用" : "Others use it too", "team");
}

async function askContestedIdentity(offer: { device: string; accept(): Promise<boolean>; decline(): Promise<void> }, options: Options, signal: AbortSignal, tell: Tell) {
  const { Notice, ButtonComponent } = await import("obsidian");
  if (signal.aborted) return;
  const key = "orbit:move:" + offer.device;
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "asked");
  const zh = options.language() === "zh", fragment = document.createDocumentFragment();
  fragment.createDiv({ text: zh
    ? "另一个正在打开的仓库正在使用同一台设备身份。如果要把这份作为独立副本，请使用新的设备身份；如果已关闭另一处，请重试接续。"
    : "Another open vault is currently using this device identity. Use a separate device for this copy, or try again after closing the other window." });
  const actions = fragment.createDiv({ cls: "setting-item-control" });
  const notice = new Notice(fragment, 30_000);
  signal.addEventListener("abort", () => { notice.hide(); notice.containerEl?.remove(); }, { once: true });
  new ButtonComponent(actions).setButtonText(zh ? "作为独立副本" : "Use separate device").onClick(async event => {
    if (!event.isTrusted || signal.aborted) return;
    notice.hide();
    try { await offer.decline(); } catch { if (!signal.aborted) tell(failed); }
  });
  new ButtonComponent(actions).setButtonText(zh ? "重试接续" : "Try again").setCta().onClick(async event => {
    if (!event.isTrusted || signal.aborted) return;
    notice.hide();
    try {
      if (await offer.accept()) options.restart();
      else tell(busy);
    } catch { if (!signal.aborted) tell(failed); }
  });
}

async function hasDeviceLog(files: Storage, deviceId: string): Promise<boolean> {
  const listed = await files.list("log/" + deviceId).catch(() => []);
  for (const entry of listed) {
    if (!entry.path.endsWith(".jsonl")) continue;
    const text = await files.read(entry.path).catch(() => "");
    if (text && text.trim().length > 0) return true;
  }
  return false;
}

async function chooseFirst(): Promise<never> {
  throw new Refusal("read-only", {
    en: "Choose who you are on this device before writing.",
    zh: "请先选择这台设备的使用者，再写入内容。",
  });
}

function unclaimedStorage(files: Storage): Storage {
  return {
    get keeps() { return files.keeps; },
    async list(folder, _, also, scan) {
      if (privatePath(folder)) return [];
      const seen = await files.list(folder, undefined, also && !privatePath(also) ? also : undefined, scan);
      return seen.filter(file => !privatePath(file.path));
    },
    read: async path => privatePath(path) ? undefined : files.read(path),
    ...(files.readBytes && { readBytes: async path => privatePath(path) ? undefined : files.readBytes!(path) }),
    ...(files.stat && { stat: async path => privatePath(path) ? undefined : files.stat!(path) }),
    write: chooseFirst,
    ...(files.writeBytes && { writeBytes: chooseFirst }),
    remove: chooseFirst,
  };
}

function memoryLocal(): Local {
  const data = new Map<string, unknown>();
  return {
    async read(keys) { return new Map(keys.filter(key => data.has(key)).map(key => [key, data.get(key)])); },
    async keys(prefix) { return [...data.keys()].filter(key => key.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const key of remove) data.delete(key);
      for (const [key, value] of put) data.set(key, value);
    },
  };
}

export interface Running {
  readonly host: Host & { readonly person: { readonly id: string; readonly name: string } };
  readonly orbit: Orbit;
  readonly pendingIdentity?: PendingIdentity;
  readonly pendingFound?: PendingFoundTicket;
  changePerson(target: PersonChange): Promise<void>;
  readonly pictures: LastPictures;
  close(): Promise<void>;
}

async function run(app: App, modules: readonly Module[], setup: Omit<Setup, "workspace" | "person">, tell: Tell, options: Options, signal: AbortSignal): Promise<Running> {
  signal.throwIfAborted();
  const place = await location(app, tell, signal, options.device.form === "computer");
  const appId = (app as App & { appId?: string }).appId;
  let memory = await owner(place, signal, tell, appId);
  if (memory.writable()) await options.onOwner?.();
  let contestedOffer: { device: string; accept(): Promise<boolean>; decline(): Promise<void> } | undefined;
  const initialOffer = memory.registration?.offer;
  if (initialOffer && await abortable(hasDeviceLog(place.files, initialOffer.device), signal)) {
    const taken = await initialOffer.accept();
    if (taken) {
      await memory.close();
      memory = await owner(place, signal, tell, appId);
      if (memory.writable()) await options.onOwner?.();
      tell({
        en: "Continued with your previous device and drafts. Start this device anew in Identity if this is a separate copy.",
        zh: "已接续原来的设备身份和草稿。如果这是一份独立副本，可以在“身份与设备”里重新开始。",
      });
    } else {
      contestedOffer = initialOffer;
    }
  }

  const lifetime = new AbortController();
  let orbit: Orbit | undefined, carrying: Promise<void> | undefined;
  let desk: (Pick<GitDesk, "status" | "latest"> & { close(): Promise<void> }) | undefined;
  const stopCarrying = async () => {
    lifetime.abort();
    const active = desk;
    desk = undefined;
    await Promise.all([active?.close(), carrying]);
  };
  let leavingDone: Promise<void> | undefined;
  let transitioning: Promise<void> | undefined;
  let closed = false;

  const leaveAndCloseOrbit = async () => {
    if (!leavingDone) {
      leavingDone = (async () => {
        await options.leave?.();
        try { await orbit?.close(); }
        finally {
          orbit = undefined;
          await stopCarrying();
        }
      })();
    }
    const stop = new AbortController();
    let timedOut = false;
    try {
      await Promise.race([
        leavingDone,
        options.clock.wait(LEAVE_LIMIT_MS, stop.signal).then(() => { timedOut = true; }),
      ]);
    } finally {
      stop.abort();
    }
    if (timedOut) {
      void leavingDone.catch(() => {});
      throw new LeaveUnfinished();
    }
  };

  let releaseStorage: (() => void) | undefined;
  function open(host: Running["host"], setup: Setup) {
    signal.throwIfAborted();
    releaseStorage = options.pages?.bindStorage(host.local);
    return Orbit.open(kernel(host), modules, setup);
  }

  async function close() {
    if (closed) return;
    closed = true;
    try {
      if (transitioning) await transitioning.catch(() => {});
      await orbit?.close();
    } finally {
      orbit = undefined;
      try { await stopCarrying(); } finally {
        releaseStorage?.();
        await memory.close();
      }
    }
  }

  try {
    signal.throwIfAborted();
    const { sync } = options;
    const pending = "sync/first-download";
    const saved = await memory.local.read(["device", "persons", pending]);
    const answer = saved.get(pending);
    const answered = answer === "solo" || answer === "team";
    let provisional = false;
    if (sync && (!saved.has("device") && !saved.has("persons") || saved.has(pending))) {
      provisional = !await beforeFirstStore(sync, signal, async () => {
        tell({ zh: "首次下载暂时停滞。Orbit 已启动，稍后下载的记录会自动加入。", en: "The first download stalled. Orbit is starting; later records will join automatically." });
        return "start";
      });
      if (answered && sync.inspect().phase === "not-set-up") provisional = true;
      if (provisional && !saved.has(pending)) await memory.local.write(new Map([[pending, true]]));
      if (!provisional && saved.has(pending)) await memory.local.write(new Map(), [pending]);
    }
    signal.throwIfAborted();
    const time = options.clock;
    let foundingInProgress = false;
    const status = monitor(app.vault.adapter, app.vault.configDir, app.vault.getName(), time, () => {
      if (signal.aborted || lifetime.signal.aborted || foundingInProgress) return;
      options.restart();
      tell({ en: `Team data detected. Orbit is restarting in team mode. Drafts stay here. Check ${privateFolder}, ${legacyPrivateFolder} and the vault history before sharing.`,
        zh: `检测到团队数据，Orbit 正以团队模式重新启动。草稿保留在这台设备上。共享仓库前请检查 ${privateFolder}、${legacyPrivateFolder} 和仓库历史。` });
    });
    const desktop = place.mobile ? undefined : await import("../desktop/git-carrier/obsidian.ts");
    const gitHost = desktop?.gitCarrier({ app, clock: time, pages: options.pages, obsidianSync: () => options.carrier === "obsidian-sync", signal: lifetime.signal });
    const git = gitHost?.carrier;
    const { observe, brought } = watch(app, time, lifetime.signal, status.arrived, (path, folder, deleted) => git?.touched(path, { folder, deleted }),
      (from, to, folder) => git?.renamed(from, to, folder));
    const space = provisional && answer !== "solo" ? { kind: "team" as const, name: app.vault.getName() } : await abortable(status.open(), signal);
    signal.throwIfAborted();
    const method = options.carrier ?? setup.environment?.carrier;
    if (space.kind === "team" && !provisional && await markTeam(app.vault.adapter, tell)) git?.touched(orbitFolder + teamMarker);
    if (!provisional && memory.writable()) {
      let proof: Promise<boolean> | undefined;
      const excluded = async () => {
        try {
          if (space.kind === "solo" && method !== "git" && !await app.vault.adapter.stat(".git")) return true;
          return await git?.privateFolderProof(signal) === "excluded";
        } catch {
          signal.throwIfAborted();
          return false;
        }
      };
      await place.files.migrateRoot(memory.local, tell, () => {
        signal.throwIfAborted();
        if (!memory.writable()) throw new Refusal("read-only", lost);
        return checkWorkspace(status.paused);
      }, async path => {
        proof ??= excluded();
        if (!await proof) return false;
        if (space.kind === "solo" || !sync?.active) return true;
        const sharing = sync.carries(path, 1);
        return !sharing.yes && sharing.why === "excluded";
      });
    }

    const finishChange = async (work: () => Promise<void>) => {
      if (transitioning) return transitioning;
      transitioning = work().finally(() => { transitioning = undefined; });
      return transitioning;
    };

    const loaded = memory.writable() ? await loadRoster(memory.local, time.now()) : null;
    let roster: Roster | null = loaded?.roster ?? null;
    let pendingCandidates: readonly VaultPerson[] | undefined;

    if (roster) {
      const { prefix, device } = currentOf(roster);
      const record = prefix ? (await memory.local.read([prefix + "device"])).get(prefix + "device") : saved.get("device");
      if (!canResumeDevice(record, !!device)) {
        const discovered = space.kind === "solo" ? await abortable(discoverVaultPersons(place.files, true), signal) : [];
        pendingCandidates = await recoveryCandidates(memory.local, roster, discovered);
      }
    } else if (memory.writable()) {
      const discovered = await abortable(discoverVaultPersons(place.files, space.kind === "solo"), signal);
      if (discovered.length === 0) {
        const init = await changePerson(memory.local, { kind: "fresh" }, { now: time.now() });
        roster = init.roster;
      } else {
        pendingCandidates = discovered;
      }
    }

    let identityReader: IdentityReads | undefined;
    let capturedOutgoingName: string | undefined;
    const captureOutgoingName = () => {
      try {
        const value = identityReader?.here().called?.trim();
        if (value) capturedOutgoingName = value;
      } catch {}
      return capturedOutgoingName;
    };

    const performPersonChange = (target: PersonChange): Promise<void> =>
      finishChange(async () => {
        if (!memory.writable()) throw new Error("Local storage is unavailable");
        const outgoingName = captureOutgoingName();
        try {
          await leaveAndCloseOrbit();
          const changed = await changePerson(memory.local, target, { now: time.now(), outgoingName });
          await memory.registration?.remember(changed.device.id);
          if (!signal.aborted) options.restart();
        } catch (error) {
          options.leaveFailed?.(error instanceof LeaveUnfinished);
          throw error;
        }
      });

    const formBase = place.mobile ? "phone" as const : "computer" as const;
    if (pendingCandidates || (!loaded && memory.checkDevice)) tell(rebuilt);
    if (pendingCandidates) {
      const storage = unclaimedStorage(place.files);
      const local = memoryLocal();
      const identity = ephemeralDevice();
      const disk: Disk = {
        ...storage, watch: observe,
        get keeps() { return storage.keeps; },
      };
      const { carrier } = offline(disk, () => method === "git" ? "git" : "folder");
      const unclaimedProfile = {
        prefix: "",
        other: true as const,
        others: {
          persons: pendingCandidates.map(c => c.id),
          groups: space.kind === "solo" ? pendingCandidates.flatMap(c => c.groups) : [],
        },
      };
      const host: Running["host"] = {
        person: { id: "unclaimed", name: options.language() === "zh" ? "我" : "Me" },
        profile: unclaimedProfile,
        disk, carrier: sync ? forRecords(carrier, sync) : carrier,
        local, device: identity, clock: time,
        privacy: vaultPrivacy(git, () => options.carrier ?? setup.environment?.carrier, AbortSignal.any([signal, lifetime.signal]), tell, {
          workspace: space.kind,
          hasGitDir: async () => Boolean(await app.vault.adapter.stat(".git")),
          desk: () => desk,
        }),
        lacks: null, form: formBase, hash, random,
      };
      const opened = orbit = await open(host, {
        ...setup, workspace: space, person: host.person.id, language: options.language,
        environment: { ...setup.environment, device: host.form },
      });
      await opened.settled;
      const pendingIdentity: PendingIdentity = {
        kind: space.kind,
        candidates: pendingCandidates,
        choose(choice) {
          if (closed || signal.aborted || lifetime.signal.aborted) return chooseFirst();
          const target: PersonChange = choice === "new"
            ? { kind: "fresh", mode: space.kind, peers: pendingCandidates }
            : {
                kind: "adopt",
                person: pendingCandidates!.find(c => c.id === choice) ?? (() => { throw new Error("Unknown person choice"); })(),
                peers: pendingCandidates!,
                mode: space.kind,
              };
          return performPersonChange(target);
        },
      };
      if (!signal.aborted && !lifetime.signal.aborted) options.askIdentity?.(pendingIdentity);
      const pictures = createLastPictures(local);
      if (!signal.aborted) options.onPictures?.(pictures);
      return { host, orbit: opened, pictures, pendingIdentity, changePerson: chooseFirst, close };
    }

    const storage = guarded(place.files, memory.writable, tell, status.paused);
    const writable = memory.writable();
    const account = roster ? await profileFor(memory.local, roster) : { prefix: "" };
    const local = account.prefix ? memory.area(account.prefix.slice(0, -1)) : (writable ? memory.local : projection());
    const pictures = createLastPictures(local);
    if (!signal.aborted) options.onPictures?.(pictures);
    const files = await recover(storage, local, () => tell(changed), space.kind, tell);
    const current = roster ? currentOf(roster) : { id: random(32), prefix: "", lastDay: "", groups: [] as readonly string[] };
    const others = roster ? othersOf(roster) : [];

    const announceRenewal = (why: HostRenewal) => {
      tell(why === "copied"
        ? { en: "Another copy is using this device’s key. Orbit created a new device and key here. See “Identity and devices” for details.", zh: "另一份副本正在使用这台设备的密钥。Orbit 已在这里创建新的设备身份和密钥。详情见“身份与设备”。" }
        : why === "person" || typeof why === "object"
          ? { en: "Orbit is restarting with a new author and comparison code; earlier drafts stay with their author.", zh: "Orbit 正以新作者和新核对码重新启动，原有草稿仍由原作者保留。" }
          : { en: "Orbit is restarting with a new comparison code; your drafts stay on this device.", zh: "Orbit 正以新核对码重新启动，你的草稿保留在这台设备。" });
    };

    const identity: ThisDevice = await device(local, async (id, why) => {
      try { await memory.registration?.remember(id); }
      finally {
        if (why !== "team" && !signal.aborted) {
          options.restart();
          announceRenewal(why);
        }
      }
    }, {
      root: memory.local,
      others,
      now: () => time.now(),
      outgoingName: () => capturedOutgoingName,
      beforeChange: async () => {
        captureOutgoingName();
        await leaveAndCloseOrbit();
      },
    });

    const wrappedRenew = identity.renew.bind(identity);
    const guardedDevice: ThisDevice = {
      get id() { return identity.id; },
      get key() { return identity.key; },
      get previous() { return identity.previous; },
      get former() { return identity.former; },
      get others() { return identity.others; },
      sign: (purpose, line) => identity.sign(purpose, line),
      renew: why => finishChange(async () => {
        try { await wrappedRenew(why); }
        catch (error) { options.leaveFailed?.(error instanceof LeaveUnfinished); throw error; }
      }),
    };

    if (roster && writable) {
      const record = (await local.read(["device"])).get("device") as { id: string; key: string | null } | undefined;
      if (loaded?.migrated || record) {
        roster = await touchPresent(memory.local, roster, record ?? { id: identity.id, key: identity.key }, time.now());
      }
    }
    await memory.registration?.remember(identity.id);
    let cleanBefore = memory.writable() ? time.now() - 86_400_000 : undefined;
    const disk = watched({
      ...files,
      get keeps() { return files.keeps; },
      async write(path, text) {
        await files.write(path, text);
        git?.touched(orbitFolder + path);
        await memory.registration?.written(path, text).catch(() => tell(lost));
      },
      async remove(path) {
        await files.remove(path);
        git?.touched(orbitFolder + path, { byOrbit: true, deleted: true });
      },
      async list(folder, _, also, scan) {
        const before = cleanBefore;
        if (!place.mobile) cleanBefore = undefined;
        return files.list(folder, before, also, scan);
      },
    }, time, observe);
    const { carrier } = offline(disk, () => method === "git" ? "git" : "folder");
    const who = { id: current.id, name: current.name ?? (options.language() === "zh" ? "我" : "Me") };
    const host: Running["host"] = {
      person: who, profile: account,
      disk, carrier: forRecords(git ?? carrier, sync, { syncCarries: space.kind === "solo" }),
      ...(git && { leaving: (prepare, signal) => git.leaving(prepare, signal) }),
      local, device: guardedDevice, clock: time,
      privacy: vaultPrivacy(git, () => options.carrier ?? setup.environment?.carrier, AbortSignal.any([signal, lifetime.signal]), tell, {
        workspace: space.kind,
        hasGitDir: async () => Boolean(await app.vault.adapter.stat(".git")),
        desk: () => desk,
      }),
      ...(memory.versions && { versions: account.prefix ? local : memory.versions }),
      lacks: null, form: formBase, hash, random,
    };
    signal.throwIfAborted();
    const called = current.name ?? "";
    const services = memory.writable() ? deviceServices(guardedDevice, { name: deviceName(options.device), form: options.device.form, called }) : [];
    const proof = backupProof(() => space.kind === "solo" ? syncVault(app) : null, guardedDevice);
    const configured = [...setup.services ?? [], offerService(receiptScope, { current: proof.scope })];
    if (git && gitHost && desktop) {
      const previous = desktop.deviceSync(gitHost.options, (version, bytes) => local.write(new Map([["sync/aside/" + version, bytes]])));
      configured.push(offerService(transport, git), offerService(syncDevice, previous));
    }
    if (desktop && gitHost) {
      const { root, configDir } = gitHost.options;
      if (!configured.some(([key]) => key === vaultHistory)) configured.push(offerService(vaultHistory, desktop.createVaultHistory(root, lifetime.signal)));
      if (!configured.some(([key]) => key === installPreflightHost)) configured.push(offerService(installPreflightHost, desktop.createInstallPreflightHost(root, { configDir })));
      if (writable && modules.some(part => part.of.id === "git") && !configured.some(([key]) => key === gitDesk)) {
        const backup = desktop.backupDesk({
          ...gitHost, ...proof, local, backupHistory: options.backupHistory,
          mixed: () => method === "obsidian-sync",
          paused: () => !memory.writable() || status.paused() || gitHost.carrier.onHold,
        });
        desk = backup;
        configured.push(offerService(gitDesk, backup));
      }
    }
    if (git && desktop && gitHost && space.kind === "solo" && memory.writable() && !configured.some(([key]) => key === teamFoundHost)) {
      const readSyncOn = () => {
        try { return Boolean(orbit?.me.setting(gitCarries)); }
        catch { return false; }
      };
      const readGitProgram = () => {
        try { return orbit?.me.setting(gitProgram); }
        catch { return undefined; }
      };
      configured.push(offerService(teamFoundHost, desktop.createTeamFoundHost({
        carrier: git,
        gitOptions: gitHost.options,
        program: readGitProgram,
        syncOn: readSyncOn,
        beforeMarker: event => duringFounding(on => { foundingInProgress = on; }, async () => {
          if (options.foundTickets) {
            await saveFoundTicket(memory.local, options.foundTickets, {
              called: event.called,
              folder: event.folder,
              enableGitSync: event.enableGitSync,
              now: time.now(),
            });
          }
        }),
        onMarkerFailed: async () => {
          foundingInProgress = false;
          if (options.foundTickets) await clearFoundTicket(memory.local, options.foundTickets);
        },
        onMarkerWritten: () => {
          git.touched(orbitFolder + teamMarker);
          if (!signal.aborted && !lifetime.signal.aborted) options.restart();
        },
      })));
    }
    const pendingFound = space.kind === "team" && memory.writable() && options.foundTickets
      ? (await consumeFoundTicket(memory.local, options.foundTickets, time.now())) ?? undefined
      : undefined;
    if (git && space.kind === "team") {
      configured.push(offerService(teamOrigin, { mayBegin: git.team.mayBegin.bind(git.team) }));
      if (method === "git") {
        configured.push(offerService(guardGit, git.team));
        if (writable && memory.writable()) configured.push(sharedCare(git.cleanup));
      }
    }
    const hasCustomPrivateFiles = configured.some(([service, provider]) => service === privateFiles && !isDefaultPrivateFiles(provider));
    const supplied = hasCustomPrivateFiles
      ? configured
      : [...configured.filter(([service]) => service !== privateFiles), offerService<PrivateFiles>(privateFiles, createPrivateFiles(() => orbit?.store))];
    let aside = 0, update = false;
    const asideWatchers = new Set<(count: number, newer: boolean) => void>();
    lifetime.signal.addEventListener("abort", () => asideWatchers.clear(), { once: true });
    const health = offerService(recordHealth, { version: options.version, watch(show) {
      if (!lifetime.signal.aborted) asideWatchers.add(show);
      show(aside, update);
      return () => { asideWatchers.delete(show); };
    } });
    const opened = orbit = await open(host, {
      ...setup, workspace: space, person: host.person.id, language: options.language,
      environment: { ...setup.environment, device: host.form, ...(method && { carrier: method }) },
      services: [...supplied, ...services, health, deviceCare(() => orbit),
        ...(options.pages?.conflicts ? [offerService(conflictFiles, options.pages.conflicts)] : [])],
      onAside(count, newer) {
        aside = count;
        update = newer;
        for (const show of [...asideWatchers]) show(count, newer);
        setup.onAside?.(count, newer);
      },
    });
    const stopIdentityReads = opened.me.items(identityReads, items => { identityReader = items[0]?.code; });
    if (lifetime.signal.aborted) stopIdentityReads();
    else lifetime.signal.addEventListener("abort", stopIdentityReads, { once: true });
    attachRole(opened, AbortSignal.any([signal, lifetime.signal]));
    await opened.settled;
    carrying = git?.start({
      brought: files => { for (const { path } of files) brought(path); },
      ...(options.pages?.conflicts && { join: options.pages.conflicts.join }),
    }, lifetime.signal);
    if (contestedOffer && contestedOffer.device !== identity.id) {
      await askContestedIdentity(contestedOffer, options, lifetime.signal, tell);
    }
    if (provisional && sync && !signal.aborted) {
      const checking = new AbortController(), until = AbortSignal.any([signal, lifetime.signal, checking.signal]);
      const resume = ({ phase }: ReturnType<typeof sync.inspect>) => {
        if (until.aborted || phase !== "settled") return;
        checking.abort();
        options.restart();
      };
      const stop = sync.watch(resume);
      until.addEventListener("abort", stop, { once: true });
      resume(sync.inspect());
      if (!answered) await askSharing(options.language, until, tell, async choice => {
        await memory.local.write(new Map([[pending, choice]]));
        if (choice === "solo" && !until.aborted) {
          checking.abort();
          options.restart();
        }
      });
    }
    return { host, orbit: opened, pictures, ...(pendingFound && { pendingFound }), changePerson: performPersonChange, close };
  } catch (error) {
    await close();
    throw error;
  }
}

interface WindowRun {
  ready: Promise<Running>;
  stop: AbortController;
  users: number;
  closing?: Promise<void>;
  closed?: Promise<void>;
}

const windows = new WeakMap<App, WindowRun>();
const LEAVE_LIMIT_MS = 10_000;

class LeaveUnfinished extends Error {
  constructor() { super("leaving did not finish in time"); }
}

export function start(app: App, modules: readonly Module[], setup: Omit<Setup, "workspace" | "person">, tell: Tell, options: Options) {
  let home = windows.get(app);
  if (!home || home.closing) {
    const stop = new AbortController();
    const closing = home?.closing;
    const ready = (async () => {
      if (closing) {
        const limitStop = new AbortController();
        let closed = false;
        try {
          await Promise.race([
            closing.then(() => { closed = true; }),
            options.clock.wait(LEAVE_LIMIT_MS, limitStop.signal),
          ]);
        } finally {
          limitStop.abort();
        }
        if (!closed) throw new Error("The earlier Orbit window did not finish closing");
      }
      stop.signal.throwIfAborted();
      return run(app, modules, setup, tell, options, stop.signal);
    })();
    ready.catch(() => {});
    home = { ready, stop, users: 0 };
    windows.set(app, home);
  }
  const current = home;
  current.users++;
  let released = false;
  return {
    ready: current.ready,
    async close() {
      if (released) return current.closed;
      released = true;
      if (--current.users) return;
      current.stop.abort();
      const finish = current.closing = current.ready
        .then(value => value.close(), () => {})
        .catch(() => {})
        .finally(() => {
          if (windows.get(app) === current) windows.delete(app);
        });
      const limitStop = new AbortController();
      return current.closed = Promise.race([finish, options.clock.wait(5_000, limitStop.signal)])
        .finally(() => { limitStop.abort(); });
    },
  };
}
