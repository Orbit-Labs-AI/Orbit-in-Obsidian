import { Platform, type App, type Events, type FileSystemAdapter } from "obsidian";
import { receiptScope } from "../../contracts/git-backup.ts";
import { recordHealth } from "../../contracts/system.ts";
import { deviceCare } from "../services/system-care.ts";
import { personChangeUnavailable } from "../../contracts/identity.ts";
import { privateFiles, type PrivateFiles } from "../../contracts/services.ts";
import { transport } from "../../contracts/sync.ts";
import { anonymous, offer as offerService, Orbit, profile, Refusal, type Clock, type Module, type Setup } from "../../kernel/index.ts";
import { syncVault } from "../obsidian-sync/borrowed.ts";
import type { PagesRuntime } from "../pages/obsidian.ts";
import { createPrivateFiles, isDefaultPrivateFiles } from "../services/private-files.ts";
import { clock } from "./clock.ts";
import { backupProof, device, hash, person, random } from "./device.ts";
import { phone, type Disk } from "./disk.ts";
import { deviceServices, kernel, localDisk, type Host } from "./kernel.ts";
import { busy, changed, failed, lost, rebuilt, type Tell } from "./messages.ts";
import { monitor } from "./location.ts";
import { owner } from "./owner.ts";
import { beforeFirstStore, forRecords } from "./records.ts";
import type { ObsidianSyncRuntime } from "../obsidian-sync/adapter.ts";
import { guarded, offline, recover } from "./storage.ts";

function watch(app: App, time: Clock, life: AbortSignal, arrived: (path?: string) => void, touched: (path: string, folder: boolean, deleted: boolean) => void) {
  const { vault } = app;
  let report: ((path?: string) => void) | undefined;
  const brought = (path: string) => { if (path.startsWith("Orbit/") && !path.includes("/.")) report?.(path.slice(6)); else arrived(path); };
  const notify = (path: string, folder = false, deleted = false) => { touched(path, folder, deleted); brought(path); };
  const refs = [
    vault.on("create", file => notify(file.path)),
    vault.on("modify", file => notify(file.path)),
    vault.on("delete", file => notify(file.path, "children" in file, true)),
    vault.on("rename", (file, old) => { notify(old, "children" in file); notify(file.path); }),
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
    time.woke(() => { arrived(); changed(); }, signal);
    signal.addEventListener("abort", () => { report = undefined; }, { once: true });
  };
  return { observe, brought };
}

interface Options {
  readonly version: string;
  readonly language: "en" | "zh";
  readonly desktop?: boolean;
  readonly pages?: Pick<PagesRuntime, "note">;
  readonly sync: ObsidianSyncRuntime;
  readonly carrier?: "git" | "obsidian-sync" | null;
  restart(newAuthor?: boolean): void;
}

async function askSync(app: App, { language }: Options, signal: AbortSignal) {
  const { Modal, ButtonComponent } = await import("obsidian");
  signal.throwIfAborted();
  const zh = language === "zh";
  const modal = new Modal(app);
  modal.setTitle("Obsidian Sync");
  modal.contentEl.createEl("p", { text: zh
    ? "首次下载已有一分钟没有进展，Orbit 尚未启动。现在启动后，稍后下载的任务和评论会自动加入。"
    : "The first download has made no progress for a minute. Orbit has not started yet. If you start now, tasks and comments that arrive later will be added automatically." });
  const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
  const close = () => modal.close();
  let choice: "start" | "wait" = "wait";
  new ButtonComponent(actions).setButtonText(zh ? "继续等待" : "Wait").onClick(close);
  new ButtonComponent(actions).setButtonText(zh ? "现在启动" : "Start now").setCta().onClick(() => { choice = "start"; close(); });
  return new Promise<"start" | "wait">(resolve => {
    modal.onClose = () => resolve(choice);
    signal.addEventListener("abort", close, { once: true });
    modal.open();
  }).finally(() => signal.removeEventListener("abort", close));
}

async function location(app: App, tell: Tell, desktop?: boolean) {
  const skip = (path: string) => tell({ en: "Orbit skipped an unreadable entry: Orbit/" + path, zh: "Orbit 已跳过无法读取的条目：Orbit/" + path });
  const { adapter } = app.vault;
  const info = app as App & { appId?: string; isMobile?: boolean };
  if (desktop === undefined) {
    try { desktop = !(Platform.isMobile || info.isMobile); }
    catch { desktop = !Platform.isMobile; }
  }
  if (!desktop) {
    if (!info.appId) throw new Error("No vault identifier");
    return { folder: info.appId, files: phone(adapter, skip), mobile: true };
  }
  const { computer } = await import("../desktop/disk.ts");
  const folder = (adapter as FileSystemAdapter).getBasePath();
  return { folder, files: computer(folder, skip), mobile: false };
}

async function askSharing(language: Options["language"], signal: AbortSignal, tell: Tell, choose: (answer: "solo" | "team") => Promise<void>) {
  const { Notice, ButtonComponent } = await import("obsidian");
  if (signal.aborted) return;
  const zh = language === "zh", fragment = document.createDocumentFragment();
  fragment.createDiv({ text: zh
    ? "本机的 Obsidian Sync 尚未完成同步，Orbit 还不知道是否有其他人使用此仓库。关闭提示可下次再选。"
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

async function askMove(offer: { from: string; samePath: boolean; device: string; accept(): Promise<boolean>; decline(): Promise<void> }, options: Options, signal: AbortSignal, tell: Tell) {
  const { Notice, ButtonComponent } = await import("obsidian");
  if (signal.aborted) return;
  const key = "orbit:move:" + offer.device;
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "asked");
  const zh = options.language === "zh", fragment = document.createDocumentFragment();
  const question = offer.samePath
    ? { en: "Did you restore the vault that was here?", zh: "你恢复了原来位于这里的仓库吗？" }
    : { en: `Did this vault move here from ${offer.from}?`, zh: `此仓库是从 ${offer.from} 移来的吗？` };
  fragment.createDiv({ text: zh ? question.zh + "如果是，请接续原来的草稿和密钥。" : question.en + " If so, bring your drafts and key with it." });
  const actions = fragment.createDiv({ cls: "setting-item-control" });
  const notice = new Notice(fragment, 30_000);
  signal.addEventListener("abort", () => { notice.hide(); notice.containerEl.remove(); }, { once: true });
  const keep = offer.samePath ? { en: "New vault", zh: "这是新仓库" } : { en: "Keep as copy", zh: "这是副本" };
  new ButtonComponent(actions).setButtonText(keep[options.language]).onClick(async event => {
    if (!event.isTrusted || signal.aborted) return;
    notice.hide();
    try { await offer.decline(); } catch { if (!signal.aborted) tell(failed); }
  });
  new ButtonComponent(actions).setButtonText(zh ? "接续原设备" : "Use previous device").setCta().onClick(async event => {
    if (!event.isTrusted || signal.aborted) return;
    notice.hide();
    try {
      if (await offer.accept()) options.restart();
      else tell(busy);
    } catch { if (!signal.aborted) tell(failed); }
  });
}

export interface Running {
  readonly host: Host & { readonly person: Awaited<ReturnType<typeof person>> };
  readonly orbit: Orbit;
  close(): Promise<void>;
}

async function run(app: App, modules: readonly Module[], setup: Omit<Setup, "workspace">, tell: Tell, options: Options, signal: AbortSignal): Promise<Running> {
  signal.throwIfAborted();
  const place = await location(app, tell, options.desktop);
  const memory = await owner(place, signal, tell, (app as App & { appId?: string }).appId);
  const lifetime = new AbortController();
  let orbit: Orbit | undefined, carrying: Promise<void> | undefined;
  async function close() {
    try { await orbit?.close(); }
    finally { lifetime.abort(); await carrying; await memory.close(); }
  }
  try {
    signal.throwIfAborted();
    const { sync } = options;
    const pending = "sync/first-download";
    const saved = await memory.local.read(["device", pending]);
    const answer = saved.get(pending);
    const answered = answer === "solo" || answer === "team";
    let provisional = false;
    if (!saved.has("device") || saved.has(pending)) {
      provisional = !await beforeFirstStore(sync, signal, until => askSync(app, options, until));
      if (answered && sync.inspect().phase === "not-set-up") provisional = true;
      if (provisional && !saved.has(pending)) await memory.local.write(new Map([[pending, true]]));
      if (!provisional && saved.has(pending)) await memory.local.write(new Map(), [pending]);
    }
    signal.throwIfAborted();
    const time = clock(window, document, lifetime.signal, place.mobile);
    const status = monitor(app.vault.adapter, app.vault.configDir, app.vault.getName(), () => {
      if (signal.aborted || lifetime.signal.aborted) return;
      tell({ en: "Team data detected. Orbit is restarting in team mode. Drafts stay here. Check Orbit/private/ and its history before sharing this vault.",
        zh: "检测到团队数据，Orbit 正以团队模式重新启动。草稿保留在本机。共享仓库前请检查 Orbit/private/ 及其历史。" });
      options.restart();
    });
    const desktop = place.mobile ? undefined : await import("../desktop/git-carrier/obsidian.ts");
    const gitHost = desktop?.gitCarrier({ app, clock: time, pages: options.pages, obsidianSync: () => options.carrier === "obsidian-sync", signal: lifetime.signal });
    const git = gitHost?.carrier;
    const { observe, brought } = watch(app, time, lifetime.signal, status.arrived, (path, folder, deleted) => git?.touched(path, { folder, deleted }));
    const space = provisional && answer !== "solo" ? { kind: "team" as const, name: app.vault.getName() } : await status.open();
    signal.throwIfAborted();
    const storage = guarded(place.files, memory.writable, tell, status.paused);
    const vault = app.vault as { getConfig?(key: string): unknown };
    let userName: unknown;
    try { userName = vault.getConfig?.("userName"); }
    catch { userName = undefined; }
    const who = await person(memory.local, userName, options.language);
    const id = setup.person ?? who.id;
    if (id !== who.id && (!anonymous(who.id) || anonymous(id))) throw new Refusal("forbidden", personChangeUnavailable);
    const account = await profile(localDisk(memory.local), id, space.kind === "solo", true, saved.has("device"));
    const local = account.prefix ? memory.area(account.prefix.slice(0, -1)) : memory.local;
    if (memory.checkDevice && !account.other && !(await local.read(["device"])).size) tell(rebuilt);
    const files = await recover(storage, local, () => tell(changed), space.kind, tell);
    const identity = await device(local, async (id, why) => {
      try { await memory.registration?.remember(id); }
      finally {
        if (why !== "team" && !signal.aborted) {
          options.restart(why === "person");
          tell(why === "copied"
            ? { en: "Another copy is using this device’s key. Orbit created a new device and key here.", zh: "另一份副本正在使用此设备的密钥。Orbit 已在这里创建新的设备身份和密钥。" }
            : why === "person"
              ? { en: "Orbit is restarting with a new author and comparison code; earlier drafts stay with their author.", zh: "Orbit 正以新作者和新核对码重新启动，原有草稿仍由原作者保留。" }
              : { en: "Orbit is restarting with a new comparison code; your drafts stay on this device.", zh: "Orbit 正以新核对码重新启动，你的草稿保留在本机。" });
        }
      }
    }, { root: memory.local, account });
    if (id !== who.id) await memory.local.write(new Map([["person", id]]));
    await memory.registration?.remember(identity.id);
    let cleanBefore = memory.writable() ? time.now() - 86_400_000 : undefined;
    const disk: Disk = {
      ...files, watch: observe,
      get keeps() { return files.keeps; },
      async write(path, text) {
        await files.write(path, text);
        git?.touched("Orbit/" + path);
        await memory.registration?.written(path, text).catch(() => tell(lost));
      },
      async remove(path) {
        await files.remove(path);
        git?.touched("Orbit/" + path, { byOrbit: true, deleted: true });
      },
      async list(folder, _, also) {
        const before = cleanBefore;
        cleanBefore = undefined;
        return files.list(folder, before, also);
      },
    };
    const { carrier } = offline(disk, () => (options.carrier ?? setup.environment?.carrier) === "git" ? "git" : "folder");
    const host: Running["host"] = {
      person: { ...who, id }, profile: account,
      disk, carrier: forRecords(git ?? carrier, sync),
      local, device: identity, clock: time,
      privacy: { tell },
      ...(memory.versions && { versions: account.prefix ? local : memory.versions }),
      lacks: null, form: place.mobile ? "phone" : "computer", hash, random,
    };
    signal.throwIfAborted();
    const form = place.mobile && Platform.isTablet ? "tablet" : host.form;
    const name = place.mobile
      ? Platform.isIosApp ? (form === "tablet" ? "iPad" : "iPhone") : "Android"
      : Platform.isMacOS ? "Mac" : Platform.isWin ? "Windows" : "Linux";
    const called = typeof userName === "string" ? userName.trim().slice(0, 80).toWellFormed() : "";
    const services = memory.writable() ? deviceServices(identity, { name, form, called }) : [];
    const proof = backupProof(() => syncVault(app), identity);
    const configured = [...setup.services ?? [], offerService(receiptScope, { current: proof.scope })];
    if (git) configured.push(offerService(transport, git));
    const hasCustomPrivateFiles = configured.some(([service, provider]) => service === privateFiles && !isDefaultPrivateFiles(provider));
    const supplied = hasCustomPrivateFiles
      ? configured
      : [...configured.filter(([service]) => service !== privateFiles), offerService<PrivateFiles>(privateFiles, createPrivateFiles(() => orbit?.store))];
    let aside = 0, update = false, changedAside: ((count: number, newer: boolean) => void) | undefined;
    const health = offerService(recordHealth, { version: options.version, watch(show) {
      changedAside = show;
      show(aside, update);
      return () => { changedAside = undefined; };
    } });
    orbit = await Orbit.open(kernel(host), modules, {
      ...setup, workspace: space, person: host.person.id, language: options.language,
      environment: { ...setup.environment, device: host.form },
      services: [...supplied, ...services, health, deviceCare(() => orbit)],
      onAside(count, newer) {
        aside = count;
        update = newer;
        changedAside?.(count, newer);
        setup.onAside?.(count, newer);
      },
    });
    await orbit.settled;
    carrying = git?.start({ brought: files => { for (const { path } of files) brought(path); } }, lifetime.signal);
    const offer = memory.registration?.offer;
    if (offer && offer.device !== identity.id) for (const [path, file] of orbit.store.log.files) {
      if (!path.startsWith("log/" + offer.device + "/") || !file.holds.toString()) continue;
      await askMove(offer, options, signal, tell);
      break;
    }
    if (provisional && !signal.aborted) {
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
    return { host, orbit, close };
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
}

const windows = new WeakMap<App, WindowRun>();

export function start(app: App, modules: readonly Module[], setup: Omit<Setup, "workspace">, tell: Tell, options: Options) {
  let home = windows.get(app);
  if (!home || home.closing) {
    const stop = new AbortController();
    const ready = Promise.resolve(home?.closing).then(() => run(app, modules, setup, tell, options, stop.signal));
    home = { ready, stop, users: 0 };
    windows.set(app, home);
  }
  const current = home;
  current.users++;
  let released = false;
  return {
    ready: current.ready,
    async close() {
      if (released) return current.closing;
      released = true;
      if (--current.users) return;
      current.stop.abort();
      const finish = current.ready.then(value => value.close(), () => {});
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, 5_000); });
      return current.closing = Promise.race([finish, limit]).finally(() => {
        clearTimeout(timer);
        if (windows.get(app) === current) windows.delete(app);
      });
    },
  };
}
