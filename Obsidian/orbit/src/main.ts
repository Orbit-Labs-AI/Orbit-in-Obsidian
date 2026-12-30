import { ButtonComponent, Notice, Platform, Plugin, requireApiVersion, type App } from "obsidian";
import { beginBuild } from "./platform/services/system-build.ts";
import { readLanguage, readLocale } from "./platform/language.ts";
import { uiLanguage, type LanguageChoice } from "./contracts/ui.ts";
import { filesHeld, guardModule, restoreKept } from "./contracts/guard.ts";
import { enableObsidianSyncOtherTypes, openObsidianSyncSettings, type ObsidianSyncReport } from "./contracts/obsidian-sync.ts";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { syncStatus } from "./contracts/sync.ts";
import { listDevices, transferHost, type TransferSupport } from "./contracts/transfer.ts";
import { legacyVault, transferDevice } from "./platform/services/transfer.ts";
import { registerCommand } from "./platform/command.ts";
import { takeOutside } from "./ui/shell/external.ts";
import { layoutHost } from "./contracts/layout.ts";
import { guideHost } from "./contracts/system-guide.ts";
import { storeInspection } from "./contracts/store.ts";
import { checkDiagrams, diagramHost } from "./contracts/diagram.ts";
import type { FieldsService } from "./contracts/editor.ts";
import { release } from "./contracts/services.ts";
import { exportHost } from "./contracts/export.ts";
import { offer, type Name, type Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { PersonChange } from "./platform/host/people.ts";
import { completePendingFound, createFoundTicketStore } from "./platform/host/found-ticket.ts";
import type { PendingIdentity, Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { PagesRuntime } from "./platform/pages/obsidian.ts";
import type { ExportModule } from "./modules/index.ts";
import type { OfferedEditorServices } from "./ui/editor-fields.ts";
import { isOpaqueId } from "./shared/author.ts";
import { AlertBar, Button, h, openDialog, Segmented, SettingIntro, SettingSheet, state, type Option, type Words } from "./ui/index.ts";
import { guideHint } from "./ui/parts/page/guide.ts";
import type { Shell } from "./ui/shell/shell.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";
import type { ObsidianDiagramRuntime } from "./platform/diagram-adapter.ts";

declare const ORBIT_USAGE: false | { readonly version: string; readonly to: string };

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function recoveryDayWords(day: string, nowMs: number): Words {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return [day, day];
  const year = Number(match[1]), month = Number(match[2]), date = Number(match[3]);
  if (month < 1 || month > 12 || date < 1 || date > 31) return [day, day];
  const currentYear = new Date(nowMs).getUTCFullYear();
  return [
    year !== currentYear ? `${year}年${month}月${date}日` : `${month}月${date}日`,
    year !== currentYear ? `${date} ${MONTHS_EN[month - 1]} ${year}` : `${date} ${MONTHS_EN[month - 1]}`,
  ];
}

class Registrations extends Plugin {}

export default class OrbitPlugin extends Plugin {
  readonly transferSupport: TransferSupport = {};
  readonly setup: Omit<Setup, "workspace" | "person"> = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  pages: PagesRuntime | undefined;
  fields: FieldsService | undefined;
  ready: Promise<void> | undefined;
  shell: Shell | undefined;
  exportModule: ExportModule | undefined;
  readonly #opening = new AbortController();
  readonly #foundTickets = createFoundTicketStore();
  #build: ReturnType<typeof beginBuild> | undefined;
  #startNotice: Notice | undefined;
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: PagesRuntime | undefined;
  #home: Running | undefined;
  #editor: OfferedEditorServices | undefined;
  #diagrams: ObsidianDiagramRuntime | undefined;
  #diagramStop: (() => void) | undefined;
  #languageStop: (() => void) | undefined;
  #closing: Promise<void> | undefined;
  #clearWarning: (() => void) | undefined;
  #pendingRestart: PromiseWithResolvers<void> | undefined;
  #syncWarning: NonNullable<Shell["host"]["pageWarning"]>["value"] = null;
  #identityWarning: NonNullable<Shell["host"]["pageWarning"]>["value"] = null;

  #refreshWarning(shell: Shell) {
    const warning = shell.host.pageWarning;
    if (!warning) return;
    warning.value = this.#identityWarning ?? this.#syncWarning;
  }

  #askIdentity(shell: Shell, pending: PendingIdentity, nowMs: number) {
    const counts = new Map<string, number>();
    const options: Option[] = pending.candidates.map(candidate => {
      const [zhDay, enDay] = recoveryDayWords(candidate.lastDay, nowMs);
      const named = candidate.name?.trim() && !isOpaqueId(candidate.name.trim()) ? candidate.name.trim() : null;
      if (named) {
        return {
          id: candidate.id,
          label: [named, named],
          note: [`最后写于${zhDay}`, `Last wrote on ${enDay}`],
        };
      }
      const n = (counts.get(candidate.lastDay) ?? 0) + 1;
      counts.set(candidate.lastDay, n);
      const suffixZh = n > 1 ? `（${n}）` : "";
      const suffixEn = n > 1 ? ` (${n})` : "";
      return {
        id: candidate.id,
        label: [`写到${zhDay}的那位作者${suffixZh}`, `Whoever wrote here until ${enDay}${suffixEn}`],
      };
    });
    options.push({
      id: "new",
      label: ["新使用者", "Somebody new"],
      note: ["以新身份开始，不接续之前的草稿", "Start fresh without earlier drafts"],
    });
    const busy = state(false);
    const failure = state<Words | null>(null);
    let settled = false;
    const promptText: Words = pending.kind === "solo"
      ? [
          "本机草稿可能已丢失。请选择你之前使用的身份，或以新使用者开始。选择前只能浏览共享内容。",
          "Local drafts may be missing. Choose your earlier identity or start as somebody new. Until then, you can only read shared records.",
        ]
      : [
          "本机草稿可能已丢失。选择之前的作者只会关联署名，不会恢复权限。授予权限前请重新核对设备码。",
          "Local drafts may be missing. Choosing an earlier author links names only. Verify the new device code before granting access.",
        ];
    const openPrompt = () => {
      if (shell.host.life.ended || settled) return;
      const choice = state<string>("");
      openDialog(shell.here, shell.host.life, {
        key: "orbit:identity-recovery",
        width: "small",
        title: ["现在是谁在这台设备上使用？", "Who is using this device now?"],
        start: {},
        draw: form => h(
          SettingSheet,
          {
            act: h(Button, {
              label: ["继续", "Continue"],
              tone: "main",
              blocked: busy.value ? ["正在处理…", "Working…"] : !choice.value ? ["请先选择使用者", "Choose who you are first"] : undefined,
              onPress: async () => {
                if (!choice.peek() || busy.peek() || settled) return;
                busy.value = true;
                failure.value = null;
                try {
                  await pending.choose(choice.peek());
                  settled = true;
                  this.#identityWarning = null;
                  this.#refreshWarning(shell);
                  form.layer.close("done");
                } catch (error) {
                  failure.value = [
                    `未能完成选择：${error instanceof Error ? error.message : String(error)}`,
                    `Could not finish choosing: ${error instanceof Error ? error.message : String(error)}`,
                  ];
                } finally {
                  busy.value = false;
                }
              },
            }),
          },
          h(SettingIntro, { text: promptText }),
          h(Segmented, {
            label: ["选择这台设备的使用者", "Choose who uses this device"],
            along: "column",
            options,
            value: choice,
          }),
          failure.value && h(AlertBar, { tone: "crit", text: failure.value }),
        ),
        onClose: () => {
          if (settled || shell.host.life.ended) return;
          this.#identityWarning = {
            text: ["请先选择这台设备的使用者，再写入内容。", "Choose who you are on this device before writing."],
            action: {
              label: ["选择使用者", "Choose author"],
              onPress: () => { openPrompt(); },
            },
          };
          this.#refreshWarning(shell);
        },
      });
    };
    openPrompt();
  }

  #watchSync(shell: Shell, services: HostServicesRuntime) {
    const warning = shell.host.pageWarning;
    if (!warning) return;
    let told = false, notice: Notice | undefined;
    const clear = () => { notice?.hide(); notice = undefined; this.#syncWarning = null; this.#refreshWarning(shell); };
    const update = (report: ObsidianSyncReport) => {
      if (!report.otherTypesOff && notice) { notice.hide(); notice = undefined; }
      if (report.phase !== "failed" && report.phase !== "paused") return clear();
      const action = report.canEnableOtherTypes ? enableObsidianSyncOtherTypes : report.canOpenSettings ? openObsidianSyncSettings : null;
      if (report.otherTypesOff && !told) {
        told = true;
        notice = new Notice(report.summary[shell.host.language.peek()], 10_000);
      }
      if (this.#syncWarning?.text[1] === report.summary.en && this.#syncWarning.action?.label[1] === action?.name.en) return;
      this.#syncWarning = {
        text: [report.summary.zh, report.summary.en],
        ...action && { action: {
          label: [action.name.zh, action.name.en],
          onPress: ({ event }) => {
            const press = shell.pressed(event);
            if (press && this.running) return this.running.orbit.me.call(action, {}, { press });
          },
        } },
      };
      this.#refreshWarning(shell);
    };
    const stop = services.obsidianSync.watch(update);
    const active = this.app.workspace.on("active-leaf-change", () => services.obsidianSync.refreshOnline());
    this.#clearWarning = () => { this.app.workspace.offref(active); stop(); this.#identityWarning = null; clear(); };
    update(services.obsidianSync.inspect());
  }

  override async onload() {
    this.ready = this.#open().catch(error => {
      this.#build?.failed();
      console.error(error);
      this.#startNotice = new Notice(failed[readLanguage()], 10000);
    });
  }

  async #open() {
    let choice: LanguageChoice = "obsidian";
    const life = new AbortController();
    this.register(() => life.abort());
    const phone = () => {
      const mobile = (this.app as App & { isMobile?: boolean }).isMobile;
      return typeof mobile === "boolean" ? mobile : Boolean(Platform.isMobile);
    };
    const shown = new Set<string>();
    let fallbackNotice = (words: Name, duration = 10_000) => {
      if (life.signal.aborted) return;
      const notice = new Notice(words[readLanguage(choice)], duration);
      life.signal.addEventListener("abort", () => { notice.hide?.(); }, { once: true });
    };
    let showNotice: (words: Name, options?: { key?: string; lasting?: boolean; action?: { label: Name; onPress: () => void } }) => void = words => fallbackNotice(words);
    const tell = (words: Name, action?: { label: Name; onPress: () => void }) => {
      if (shown.has(words.en)) return;
      shown.add(words.en);
      if (this.shell) this.shell.say([words.zh, words.en], action && { label: [action.label.zh, action.label.en], onPress: action.onPress });
      else showNotice(words, { key: words.en, ...(action && { action }) });
    };
    const missing = lacks();
    if (missing) return tell(missing);
    const updateProblem = { zh: "未能保存或恢复本机版本。当前启动不受影响。", en: "Could not save or restore this build. Startup is unaffected." };
    const boot = this.#build = beginBuild(this.app, this.manifest.version, requireApiVersion, !phone(), life.signal, {
      problem: () => { if (!life.signal.aborted) tell(updateProblem); },
      flush: async () => {
        const result = await this.#services?.leaving.trigger();
        if (result?.timedOut) throw new Error("Pending work did not finish");
      },
      offer: restore => {
        if (life.signal.aborted) return;
        this.#startNotice?.hide();
        const body = document.createDocumentFragment();
        const zh = readLanguage(choice) === "zh";
        body.createDiv({ text: zh ? "Orbit 已有两次未能启动。" : "Orbit failed to start twice." });
        const button = new ButtonComponent(body.createDiv({ cls: "setting-item-control" }))
          .setButtonText(zh ? "恢复上次可用的版本" : "Restore the last working build");
        const notice = new Notice(body, 0);
        button.onClick(async event => {
          if (!event.isTrusted || life.signal.aborted) return;
          button.setDisabled(true);
          try {
            if (!await restore()) tell({ zh: "已恢复上次可用的版本。重启 Obsidian 后生效。", en: "Build restored. Restart Obsidian to use it." });
            notice.hide();
          } catch {
            button.setDisabled(false);
            tell(updateProblem);
          }
        });
        life.signal.addEventListener("abort", () => notice.hide(), { once: true });
      },
    });
    this.registerDomEvent(window, "pagehide", boot.close);
    const [{ declaredCommands, loadTransfer, loadTransferReady }, { obsidianHost }, { state, toast }] = await Promise.all([
      import("./modules/index.ts"), import("./ui/obsidian.ts"), import("./ui/index.ts"),
    ]);
    const initial = this.ready;
    const language = state(readLanguage(choice));
    const current = () => language.peek();
    const refresh = () => { language.value = readLanguage(choice); };
    this.registerDomEvent(window, "languagechange", refresh);
    const { Switch, openSwitch } = await loadTransfer();
    if (life.signal.aborted || this.#closing) return;
    const carrierRunning = async () => {
      const me = this.running?.orbit.me;
      if (!me) return false;
      const native = this.#services?.obsidianSync.inspect().phase;
      if (native === "settled" || native === "working") return true;
      if (!me.may(syncStatus, {}).yes) return false;
      const { out } = await me.call(syncStatus, {});
      return out.by.includes("git") && (out.phase === "settled" || out.phase === "working");
    };
    const prepare = async () => {
      const { loadTransferSupport, readers, createOldGuardSupport } = await loadTransferReady();
      const loaded = await loadTransferSupport({
        readers, details: device.readiness,
        guard: () => createOldGuardSupport({ workspace: "team", confirmedGitHubLogin: device.confirmedLogin(), files: device }),
        ...this.running && { running: await carrierRunning() },
      });
      Object.assign(device.support, loaded, this.transferSupport);
    };
    const device = transferDevice(this.app, life.signal, {}, prepare);
    const gate = new Switch(device);
    let sleeping = false, owner: Registrations | undefined, line: HTMLElement | undefined;
    let restart: () => void = () => device.reload();
    let dialog: ReturnType<typeof obsidianHost> | undefined;
    const uiHost = () => this.shell?.host ?? (dialog ??= obsidianHost(this.app, {
      language, leaving: life.signal, report: error => console.error(error),
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
    }));
    showNotice = (words, options = {}) => {
      if (life.signal.aborted) return;
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        fallbackNotice(words, options.lasting ? 0 : 12_000);
        return;
      }
      const show = () => {
        if (life.signal.aborted) return;
        toast(uiHost().home, {
          key: options.key ?? words.en,
          text: [words.zh, words.en],
          tone: "warn",
          ...(options.lasting && { lasting: true }),
          ...(options.action && { action: { label: [options.action.label.zh, options.action.label.en], onPress: options.action.onPress } }),
        });
      };
      this.app.workspace.onLayoutReady(show);
    };
    const open = () => openSwitch(uiHost(), gate, sleeping, device.details, declaredCommands, async () => {
      const orbit = this.running?.orbit;
      return orbit ? (await orbit.me.call(listDevices, {})).out : null;
    }, this.running && this.shell ? { stay: this.running.orbit.me, pressed: this.shell.pressed } : undefined);
    let statusWords: Name | undefined;
    this.register(language.subscribe(now => { if (statusWords) line?.setText(statusWords[now]); }));
    const status = (words: Name) => {
      if (life.signal.aborted) return;
      if (!line) {
        line = this.addStatusBarItem();
        line.dataset.orbitTransfer = "";
        line.setAttribute("role", "button");
        line.tabIndex = 0;
        line.onclick = open;
        line.onkeydown = e => { if (e.key === "Enter" || e.key === " ") open(); };
      }
      statusWords = words;
      line.setText(words[current()]);
    };
    const notStarted = (started: Promise<void>, reason: () => string) => {
      void started.then(() => {
        if (this.ready !== started || this.#closing || life.signal.aborted || sleeping || this.running) return;
        console.error("Orbit did not start: " + reason());
        showNotice({ zh: "Orbit 未能启动。", en: "Orbit did not start." }, {
          key: "orbit:not-started",
          lasting: true,
          action: { label: { zh: "重新启动", en: "Start again" }, onPress: () => restart() },
        });
      });
    };
    if (initial) notStarted(initial, () => "the start ended before Orbit was running");
    const pause = async (why: "start" | "live" | "list") => {
      if (sleeping || life.signal.aborted) return this.#closing;
      sleeping = true;
      boot.close();
      if (owner) {
        const closing = this.close();
        this.removeChild(owner);
        this.shell = undefined;
        await closing;
      }
      if (life.signal.aborted) return;
      if (why === "list") {
        status({ zh: "新版 Orbit 已暂停，重新加载后生效", en: "Orbit is asleep. Reload Obsidian" });
        showNotice(
          {
            zh: "收到旧版插件列表，新版 Orbit 已暂停。在重新加载 Obsidian 前，新旧版本都不会运行。",
            en: "Orbit stopped because an old plugin list arrived. Neither version is running until Obsidian reloads.",
          },
          {
            key: "transfer:arrived",
            lasting: true,
            action: { label: { zh: "重新加载 Obsidian", en: "Reload Obsidian" }, onPress: () => device.reload() },
          },
        );
        return;
      }
      const oldLive = why === "live" || device.live().some(id => gate.owns(id));
      const asleep = oldLive
        ? { zh: "新版 Orbit 已暂停，查看切换方式", en: "Orbit is asleep. Check the switch" }
        : { zh: "新版 Orbit 已暂停，重新加载 Obsidian", en: "Orbit is asleep. Reload Obsidian" };
      status(asleep);
      showNotice(asleep, {
        key: "transfer:asleep",
        lasting: true,
        action: oldLive
          ? { label: { zh: "查看", en: "Check" }, onPress: open }
          : { label: { zh: "重新加载 Obsidian", en: "Reload Obsidian" }, onPress: () => device.reload() },
      });
    };
    device.watch(id => gate.owns(id), () => pause("live"), () => {
      if (!sleeping) void gate.sleep(true).then(stop => { if (stop) return pause("list"); }).catch(console.error);
    });
    if (await gate.sleep()) return pause("start");
    if (sleeping || life.signal.aborted || this.#closing) return;
    const earlier = gate.installed().length > 0;
    if (sleeping || life.signal.aborted || this.#closing) return;
    const active = owner = this.addChild(new Registrations(this.app, this.manifest));
    active.register(() => { this.#languageStop?.(); this.#languageStop = undefined; });
    active.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    let reload: (() => Promise<void> | undefined) | undefined;
    const loaded = Promise.all([
      import("./platform/host/start.ts"),
      typeof ORBIT_USAGE !== "undefined" && ORBIT_USAGE
        ? Promise.all([import("./modules/index.ts"), import("./modules/usage.ts")]).then(([registry, { withUsage }]) => ({
          ...registry, modules: withUsage(registry.modules, ORBIT_USAGE),
        }))
        : import("./modules/index.ts"),
      import("./platform/services/obsidian.ts"),
      import("./platform/pages/obsidian.ts"),
      import("./ui/shell/shell.ts"),
      import("./ui/editor-fields.ts"),
      import("./platform/services/settings-tab.ts"),
      import("./platform/services/layout-host.ts"),
      import("./platform/services/system-guide.ts"),
      import("./ui/note-layer/index.ts"),
      import("./platform/diagram-adapter.ts"),
    ]).then(async ([{ start }, { modules, inspectOrbitStore }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { createGuideHost }, { noteLayer, onNoteEditor, trackNoteCommands }, { createObsidianDiagramAdapter }]) => {
      if (this.#closing) return;
      active.registerEditorExtension(noteLayer);
      active.register(trackNoteCommands(this.app));
      const shell = this.shell = active.addChild(new Shell(active, modules, language, () => reload?.()));
      const withTypes: Plugin & { registerPropertyType?(name: string, kind: string): void } = active;
      const services = await createHostServices({
        app: this.app, language: current,
        signal: this.#opening.signal,
        versions: () => this.#home?.host.versions,
        pages: () => this.#pages?.service,
        watchEditors: refresh => onNoteEditor(refresh, refresh),
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        ...(typeof withTypes.registerPropertyType === "function" && { registerPropertyType: (name: string, kind: string) => withTypes.registerPropertyType!(name, kind) }),
      });
      if (this.#closing) {
        await services.dispose();
        return;
      }
      const pages = createObsidianPages({
        mobile: services.surroundings.service.form !== "computer",
        app: this.app, language: current,
        clock: services.clock,
        emit: (sig, change) => { services.bridge.emit(sig, change); },
        origins: services.files.origins,
        protection: services.protection,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
      });
      this.#services = services;

      this.#pages = pages;
      const tab = createObsidianSettingsTab(this.app, active, { device: {
        form: services.desktop ? "computer" : "phone",
        get carrier() { return services.surroundings.service.carrier; },
      }, guide: shell.host.guide, language: () => shell.host.language.peek(), hint: (element, text) => guideHint(shell.host, element, text), whenShown: open => { shell.notice("settings", "config.tab", open); } });
      active.register(() => tab.dispose());
      const layout = createObsidianLayoutHost(active, this.app, { desktop: services.desktop });
      active.register(() => layout.dispose());
      if (services.desktop) registerCommand(active, async () => { await this.ready; return this.running?.orbit; }, takeOutside, current());
      const setup = mergeSetup(this.setup, services), editor = this.#editor = createEditorServices(this.app, {
        language,
        writing: shell.host.writing,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        registerMarkdownPostProcessor: processor => active.registerMarkdownPostProcessor(processor),
        pasting: shell.pastingExtension,
        report: (where, error) => {
          void this.#window?.ready.then(({ orbit }) => orbit.report(where, error), () => tell(failed));
        },
      });
      const diagrams = this.#diagrams = createObsidianDiagramAdapter({
        app: this.app,
        language: current,
        clipboard: services.clipboard,
      });
      diagrams.start();
      active.register(language.subscribe(() => { services.surroundings.refresh(); }));
      const allModules = [...services.modules, pages.module, ...modules];
      const legacyPaths: readonly string[] = ["Collaboration", "Agent/collaboration", "Orbit/data", "Orbit/store.json"];
      const storeService = offer(storeInspection, inspectOrbitStore(
        () => this.#home,
        allModules,
        async () => {
          const checks = await Promise.all(legacyPaths.map(async p => (await this.app.vault.adapter.exists(p)) ? p : null));
          return checks.filter((p): p is string => p !== null);
        },
      ));
      const legacy = legacyVault(this.app, () => {
        const person = this.#home?.orbit.me;
        return person ? { me: person.me, team: person.workspace.kind === "team" } : undefined;
      }, services.desktop);
      return { start, modules: allModules, setup: { ...setup, services: [boot.entry, ...legacy, offer(transferHost, { open, versions: device.versions(this.manifest.version), inspect: async () => ({ installed: gate.installed(), carrierRunning: await carrierRunning() }) }), pages.entry, offer(release, { version: this.manifest.version }), offer(diagramHost, diagrams.host), ...editor.entries, ...setup.services ?? [], offer(settingsTab, { for: () => tab }), offer(layoutHost, { ...layout, statusBar: shell.statusBar }), offer(guideHost, createGuideHost(this.app, document, person => gate.previousGuide(person))), this.#exports(active, () => readLocale(choice)), storeService], refused: shell.refused }, services, pages, shell, editor, diagrams, layout };
    });
    let leftWindow: ReturnType<typeof start> | undefined;
    const finishPendingRestart = (hung?: boolean) => {
      const handoff = this.#pendingRestart;
      this.#pendingRestart = undefined;
      if (hung) restart = () => device.reload();
      handoff?.resolve();
    };
    restart = () => {
      let phase = "loading the plugin window";
      this.#languageStop?.();
      this.#languageStop = undefined;
      this.#clearWarning?.();
      this.#clearWarning = undefined;
      const previous = this.#window;
      const handoff = this.#pendingRestart;
      this.#pendingRestart = undefined;
      if (previous) shown.clear();
      this.running = undefined;
      this.services = undefined;
      this.pages = undefined;
      this.fields = undefined;
      this.#identityWarning = null;
      if (this.shell) {
        this.#refreshWarning(this.shell);
        this.shell.detach();
      }
      this.shell?.setPictures(null);
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          if (leftWindow !== previous) await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        phase = "starting Orbit";
        const { start, modules, setup, services, pages, shell, editor, diagrams } = runtime;
        shell.setRestart(() => restart());
        const currentWindow = start(this.app, modules, { ...setup, services: [...setup.services ?? [], shell.serviceFor()] }, tell, {
          language: current, version: this.manifest.version, pages,
          device: services.surroundings.service, clock: services.clock,
          sync: services.obsidianSync, backupHistory: services.noteVersions.backupHistory,
          foundTickets: this.#foundTickets,
          restart,
          onOwner: () => services.processes?.reap?.() ?? Promise.resolve(),
          onPictures: pictures => { if (!this.#closing && this.ready === opening) shell.setPictures(pictures); },
          leave: async () => {
            leftWindow = currentWindow;
            phase = "stopping the running window";
            await services.leaving.trigger();
            this.#identityWarning = null;
            this.#refreshWarning(shell);
            shell.detach();
            shell.setPictures(null);
            this.#languageStop?.();
            this.#languageStop = undefined;
            this.#diagramStop?.();
            this.#diagramStop = undefined;
            this.running = undefined;
            if (!this.#pendingRestart) {
              this.#pendingRestart = Promise.withResolvers<void>();
              this.ready = this.#pendingRestart.promise;
              notStarted(this.ready, () => "the window stopped leaving without starting Orbit again");
            }
          },
          leaveFailed: finishPendingRestart,
          get carrier() { return services.surroundings.service.carrier; },
        });
        this.#window = currentWindow;
        const running = this.#home = await currentWindow.ready;
        await editor.ready;
        if (this.#closing || this.ready !== opening) return;
        const { me } = running.orbit;
        const follow = () => { choice = me.setting(uiLanguage); refresh(); };
        follow();
        this.#languageStop?.();
        this.#languageStop = me.settings([uiLanguage], follow);
        if (modules.some(({ of }) => of.id === guardModule.id)) {
          const guard = running.orbit.part(guardModule.id);
          if (guard.on) await guard.start().catch(error => running.orbit.report(guardModule.id, error));
        }
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (this.#closing || this.ready !== opening) return;
        phase = "recovering notes";
        const { recovered, kept } = await pages.recover();
        if (!this.#closing && this.ready === opening) {
          shell.attach(running.orbit, runtime.layout);
          if (recovered.length) shell.sayNote(recovered[0]!, recovered.length === 1
            ? ["已恢复笔记。", "Note recovered."]
            : [`已恢复 ${recovered.length} 篇笔记。`, `Recovered ${recovered.length} notes.`]);
          const offerCopy = (index: number) => {
            const copy = kept[index], more = kept.length - index - 1;
            if (!copy || running.orbit.me.signal.aborted) return;
            const shown = shell.sayNote(copy.path, [
              "笔记可能被截断，已保留较完整的版本。" + (more ? `另有 ${more} 篇。` : ""),
              "This note may be cut short. A fuller version is kept." + (more ? ` ${more} more.` : ""),
            ], {
              label: ["恢复这个版本", "Restore this version"],
              onPress: async ({ event }) => {
                const press = shell.pressed(event);
                if (!press || this.running !== running) throw new Error("Restoring a version requires a press in this window");
                await running.orbit.me.call(restoreKept, { id: copy.id }, { press });
                offerCopy(index + 1);
              },
            });
            if (shown) void copy.told().catch(error => running.orbit.report("pages.recovery", error));
          };
          offerCopy(0);
          running.orbit.me.on(filesHeld, items => {
            for (const group of Map.groupBy(items, item => item.why).values()) {
              const { path, says } = group[0]!, extra = group.length - 1;
              shell.say([`${path}${extra ? " 等 " + group.length + " 个文件" : ""}：${says.zh}`, `${path}${extra ? " and " + extra + " more" : ""}: ${says.en}`]);
            }
          });
          if (running.pendingIdentity) this.#askIdentity(shell, running.pendingIdentity, running.host.clock.now());
          running.orbit.me.items(startsWithOrbit, () => {});
          this.services = services;
          this.pages = pages;
          this.fields = editor.fields;
          phase = "waiting for Orbit to settle";
          await running.orbit.still();
          if (sleeping || life.signal.aborted || this.#closing || this.ready !== opening) return;
          if (earlier) {
            phase = "reading the old settings";
            try { await gate.awake(me, Boolean(running.pendingIdentity)); }
            catch (error) {
              console.error(error);
              tell({ zh: "未能读取旧版设置或添加快捷键，旧文件未作修改。", en: "Could not read old settings or add shortcuts. Old files were not changed." });
            }
            if (sleeping || life.signal.aborted || this.#closing || this.ready !== opening) return;
            if (await gate.sleep(true)) return pause("list");
          }
          this.running = running;
          if (running.pendingFound && !running.pendingIdentity && running.orbit.me.workspace.kind === "team") {
            await completePendingFound(running.orbit, running.pendingFound, AbortSignal.any([life.signal, running.orbit.me.signal]));
            if (sleeping || life.signal.aborted || this.#closing || this.ready !== opening) return;
          }
          if (running.orbit.me.workspace.kind === "solo") this.#watchSync(shell, services);
          this.#diagramStop?.();
          this.#diagramStop = diagrams.connect(running.orbit);
          if (earlier && !(this.transferSupport.carrierRunning?.() ?? await carrierRunning())) {
            status({ zh: "新版同步未运行，查看详情", en: "Orbit sync is not running. Review" });
            tell(
              { zh: "新版同步未运行。", en: "Orbit sync is not running." },
              { label: { zh: "查看详情", en: "Review" }, onPress: open },
            );
          }
        }
      }).catch(async error => {
        if (this.#closing || this.ready !== opening) return;
        boot.failed();
        console.error(error);
        if (this.shell) { this.shell.detach([failed.zh, failed.en]); this.shell.setPictures(null); }
        tell(failed);
        await this.close();
      }).finally(() => { handoff?.resolve(); });
      notStarted(opening, () => phase);
      void opening.then(() => {
        if (!this.#closing && this.ready === opening && this.running?.orbit) boot.attached(this.running.orbit);
      }).catch(() => tell(updateProblem));
    };
    reload = () => { restart(); return this.ready; };
    restart();
    await this.ready;
  }

  #exports(active: Plugin, paperLocale: () => string) {
    return offer(exportHost, { for: () => ({
      open: async checkCreation => {
        const [{ createObsidianExportAdapter }, { createObsidianWordAdapter }] = await Promise.all([import("./platform/export-adapter.ts"), import("./platform/word-adapter.ts")]);
        return { adapter: createObsidianExportAdapter(active, paperLocale, checkCreation), word: createObsidianWordAdapter(active, checkCreation) };
      },
      runs: module => { this.exportModule = module as ExportModule | undefined; },
    }) });
  }

  async changePerson(target: PersonChange): Promise<void> {
    await this.ready;
    if (!this.running) throw new Error("Orbit is not running.");
    const before = this.ready;
    await this.running.changePerson(target);
    if (this.ready && this.ready !== before) await this.ready;
  }

  get exportPdf() { return this.exportModule?.pdf; }

  async checkDiagrams(target: string) {
    if (this.running) return (await this.running.orbit.me.call(checkDiagrams, { target })).out;
    throw new Error("Diagrams has not started.");
  }

  close(): Promise<void> {
    this.#build?.close();
    this.#pendingRestart?.resolve();
    this.#pendingRestart = undefined;
    this.#clearWarning?.();
    this.#clearWarning = undefined;
    this.running = undefined;
    this.shell = undefined;
    this.#languageStop?.();
    this.#languageStop = undefined;
    this.#diagramStop?.();
    this.#diagramStop = undefined;
    this.#diagrams?.dispose();
    this.#diagrams = undefined;
    this.services = undefined;
    this.pages = undefined;
    this.fields = undefined;
    return this.#closing ??= (async () => {
      if (!this.#services) this.#opening.abort();
      try {
        await this.#services?.leaving.trigger();
      } finally {
        try { await this.#pages?.close(); }
        finally {
          this.#pages = undefined;
          this.#home = undefined;
          try { await this.#window?.close(); }
          finally {
            this.#editor?.dispose();
            this.#editor = undefined;
            await this.#services?.dispose();
            this.#services = undefined;
          }
        }
      }
    })();
  }

  override onunload() { this.#startNotice?.hide(); return this.close(); }
}
