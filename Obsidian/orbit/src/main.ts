import { ButtonComponent, Notice, Platform, Plugin, requireApiVersion } from "obsidian";
import { beginBuild } from "./platform/services/system-build.ts";
import { readLanguage, readLocale } from "./platform/language.ts";
import { uiLanguage, type LanguageChoice } from "./contracts/ui.ts";
import { filesHeld, guardModule, restoreKept } from "./contracts/guard.ts";
import { enableObsidianSyncOtherTypes, openObsidianSyncSettings, type ObsidianSyncReport } from "./contracts/obsidian-sync.ts";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { handback, listDevices, transferHost, type TransferSupport } from "./contracts/transfer.ts";
import { transferDevice } from "./platform/services/transfer.ts";
import { layoutHost } from "./contracts/layout.ts";
import { guideHost } from "./contracts/system-guide.ts";
import { storeInspection } from "./contracts/store.ts";
import { checkDiagrams, diagramFitWidth, diagramFullSizeButton, diagramHost, diagramOrbitTheme } from "./contracts/diagram.ts";
import type { FieldsService } from "./contracts/editor.ts";
import { exportHost } from "./contracts/export.ts";
import { offer, type Name, type Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { PagesRuntime } from "./platform/pages/obsidian.ts";
import type { ExportModule } from "./modules/index.ts";
import type { OfferedEditorServices } from "./ui/editor-fields.ts";
import type { Shell } from "./ui/shell/shell.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";
import type { ObsidianDiagramRuntime } from "./platform/diagram-adapter.ts";

declare const ORBIT_USAGE: false | { readonly version: string; readonly to: string };
class Registrations extends Plugin {}

export default class OrbitPlugin extends Plugin {
  readonly transferSupport: TransferSupport = {};
  readonly setup: Omit<Setup, "workspace"> = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  pages: PagesRuntime | undefined;
  fields: FieldsService | undefined;
  ready: Promise<void> | undefined;
  shell: Shell | undefined;
  exportModule: ExportModule | undefined;
  readonly #opening = new AbortController();
  #build: ReturnType<typeof beginBuild> | undefined;
  #startNotice: Notice | undefined;
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: PagesRuntime | undefined;
  #home: Running | undefined;
  #editor: OfferedEditorServices | undefined;
  #diagrams: ObsidianDiagramRuntime | undefined;
  #diagramStop: (() => void) | undefined;
  #closing: Promise<void> | undefined;
  #clearWarning: (() => void) | undefined;

  #watchSync(shell: Shell, services: HostServicesRuntime) {
    const warning = shell.host.pageWarning;
    if (!warning) return;
    let told = false, notice: Notice | undefined;
    const clear = () => { notice?.hide(); notice = undefined; warning.value = null; };
    const update = (report: ObsidianSyncReport) => {
      if (!report.otherTypesOff && notice) { notice.hide(); notice = undefined; }
      if (report.phase !== "failed" && report.phase !== "paused") return clear();
      const action = report.canEnableOtherTypes ? enableObsidianSyncOtherTypes : report.canOpenSettings ? openObsidianSyncSettings : null;
      if (report.otherTypesOff && !told) {
        told = true;
        notice = new Notice(report.summary[shell.host.language.peek()], 10_000);
      }
      const shown = warning.peek();
      if (shown?.text[1] === report.summary.en && shown.action?.label[1] === action?.name.en) return;
      warning.value = {
        text: [report.summary.zh, report.summary.en],
        ...action && { action: {
          label: [action.name.zh, action.name.en],
          onPress: ({ event }) => {
            const press = shell.pressed(event);
            if (press && this.running) return this.running.orbit.me.call(action, {}, { press });
          },
        } },
      };
    };
    const stop = services.obsidianSync.watch(update);
    const active = this.app.workspace.on("active-leaf-change", () => services.obsidianSync.refreshOnline());
    this.#clearWarning = () => { this.app.workspace.offref(active); stop(); clear(); };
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
    const shown = new Set<string>();
    const tell = (words: Name) => {
      if (shown.has(words.en)) return;
      shown.add(words.en);
      if (this.shell) this.shell.say([words.zh, words.en]);
      else new Notice(words[readLanguage(choice)], 10000);
    };
    const missing = lacks();
    if (missing) return tell(missing);
    const life = new AbortController();
    this.register(() => life.abort());
    const updateProblem = { zh: "未能保存或恢复本机版本。当前启动不受影响。", en: "Could not save or restore this build. Startup is unaffected." };
    const boot = this.#build = beginBuild(this.app, this.manifest.version, requireApiVersion, !Platform.isMobile, life.signal, {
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
    const [{ loadTransfer }, { obsidianHost }, { state }] = await Promise.all([
      import("./modules/index.ts"), import("./ui/obsidian.ts"), import("./ui/component.ts"),
    ]);
    const language = state(readLanguage(choice));
    const current = () => language.peek();
    const refresh = () => { language.value = readLanguage(choice); };
    this.registerDomEvent(window, "languagechange", refresh);
    const { Switch, openSwitch } = await loadTransfer();
    if (life.signal.aborted || this.#closing) return;
    const device = transferDevice(this.app, life.signal, this.transferSupport);
    const gate = new Switch(device);
    let sleeping = false, owner: Registrations | undefined, line: HTMLElement | undefined;
    const back = async () => {
      const orbit = this.running?.orbit;
      if (orbit) await orbit.me.call(handback, {}, { press: orbit.press() });
      else await gate.back();
    };
    let dialog: ReturnType<typeof obsidianHost> | undefined;
    const open = () => openSwitch(dialog ??= obsidianHost(this.app, {
      language, leaving: life.signal, report: error => console.error(error),
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
    }), gate, sleeping, back, device.details, async () => {
      const orbit = this.running?.orbit;
      return orbit ? (await orbit.me.call(listDevices, {})).out : null;
    });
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
    const pause = async () => {
      if (sleeping) return this.#closing;
      sleeping = true;
      boot.close();
      if (owner) {
        const closing = this.close();
        this.removeChild(owner);
        this.shell = undefined;
        await closing;
      }
      status({ zh: "新版 Orbit 已暂停，查看切换方式", en: "Orbit is asleep. Review the switch" });
    };
    device.watch(id => gate.owns(id), pause, () => {
      if (!sleeping) void gate.sleep().then(stop => { if (stop) return pause(); }).catch(console.error);
    });
    if (await gate.sleep()) return pause();
    if (sleeping || life.signal.aborted || this.#closing) return;
    const earlier = gate.installed().length > 0;
    if (earlier) {
      status({ zh: "切回旧版 Orbit", en: "Switch back to legacy Orbit" });
      try { await gate.awake(); }
      catch (error) {
        console.error(error);
        tell({ zh: "未能读取旧版设置或添加快捷键，仍可切回旧版。", en: "Could not read old settings or add shortcuts. You can still switch back." });
      }
      if (sleeping || life.signal.aborted) return;
      if (await gate.sleep()) return pause();
    }
    if (sleeping || life.signal.aborted || this.#closing) return;
    const active = owner = this.addChild(new Registrations(this.app, this.manifest));
    active.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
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
    ]).then(async ([{ start }, { modules, inspectOrbitStore }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { createGuideHost }, { noteLayer, trackNoteCommands }, { createObsidianDiagramAdapter }]) => {
      if (this.#closing) return;
      active.registerEditorExtension(noteLayer);
      active.register(trackNoteCommands(this.app));
      const shell = this.shell = active.addChild(new Shell(active, modules, language));
      const services = await createHostServices({
        app: this.app, language: current,
        signal: this.#opening.signal,
        versions: () => this.#home?.host.versions,
        pages: () => this.#pages?.service,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        ...(this.setup.person !== undefined ? { person: this.setup.person } : {}),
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
        storage: () => this.#home?.host.local,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
      });
      this.#services = services;
      this.#watchSync(shell, services);
      this.#pages = pages;
      const tab = createObsidianSettingsTab(this.app, active, { device: {
        form: services.desktop ? "computer" : "phone",
        get carrier() { return services.surroundings.service.carrier; },
      }, guide: shell.host.guide, language: () => shell.host.language.peek() });
      active.register(() => tab.dispose());
      const layout = createObsidianLayoutHost(active, this.app, { desktop: services.desktop });
      active.register(() => layout.dispose());
      const setup = mergeSetup(this.setup, services), editor = this.#editor = createEditorServices(this.app, {
        language,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        registerMarkdownPostProcessor: processor => active.registerMarkdownPostProcessor(processor),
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
      return { start, modules: allModules, setup: { ...setup, services: [boot.entry, offer(transferHost, { open, versions: device.versions(this.manifest.version), inspect: () => gate.inspect(), handback: () => gate.back() }), pages.entry, offer(diagramHost, diagrams.host), ...editor.entries, ...setup.services ?? [], shell.service, offer(settingsTab, { for: () => tab }), offer(layoutHost, layout), offer(guideHost, createGuideHost(this.app, document)), this.#exports(active, () => readLocale(choice)), storeService], refused: shell.refused }, services, pages, shell, editor, diagrams };
    });
    const restart = (newAuthor = false) => {
      const previous = this.#window;
      if (previous) shown.clear();
      this.running = undefined;
      this.services = undefined;
      this.pages = undefined;
      this.fields = undefined;
      this.shell?.detach();
      this.shell?.setPictures(null);
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        if (newAuthor) {
          const { person, ...automatic } = runtime.setup;
          runtime.setup = automatic;
        }
        const { start, modules, setup, services, pages, shell, editor, diagrams } = runtime;
        shell.setRestart(() => restart());
        this.#window = start(this.app, modules, setup, tell, {
          language: current, version: this.manifest.version, pages, device: services.surroundings.service, clock: services.clock, sync: services.obsidianSync, restart,
          onPictures: pictures => { if (!this.#closing && this.ready === opening) shell.setPictures(pictures); },
          get carrier() { return services.surroundings.service.carrier; },
        });
        const running = this.#home = await this.#window.ready;
        if (this.#closing || this.ready !== opening) return;
        const { me } = running.orbit;
        const follow = () => { choice = me.setting(uiLanguage); refresh(); };
        follow();
        me.settings([uiLanguage], follow);
        if (modules.some(({ of }) => of.id === guardModule.id)) {
          const guard = running.orbit.part(guardModule.id);
          if (guard.on) await guard.start().catch(error => running.orbit.report(guardModule.id, error));
        }
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (this.#closing || this.ready !== opening) return;
        const { recovered, kept } = await pages.recover();
        if (!this.#closing && this.ready === opening) {
          shell.attach(running.orbit);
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
          running.orbit.me.items(startsWithOrbit, () => {});
          this.services = services;
          this.pages = pages;
          this.fields = editor.fields;
          this.running = running;
          this.#diagramStop?.();
          const syncDiagrams = () => diagrams.host.applySettings({
            orbitTheme: running.orbit.me.setting(diagramOrbitTheme),
            fitWidth: running.orbit.me.setting(diagramFitWidth),
            fullSizeButton: running.orbit.me.setting(diagramFullSizeButton),
          });
          syncDiagrams();
          this.#diagramStop = running.orbit.me.settings([diagramOrbitTheme, diagramFitWidth, diagramFullSizeButton], syncDiagrams);
          if (earlier && !this.transferSupport.carrierRunning?.()) {
            const warning = { zh: "新版同步未运行，点此切回旧版", en: "Orbit sync is not running. Switch back" };
            status(warning);
            tell(warning);
          }
        }
      }).catch(async error => {
        if (this.#closing || this.ready !== opening) return;
        boot.failed();
        console.error(error);
        if (this.shell) { this.shell.detach([failed.zh, failed.en]); this.shell.setPictures(null); }
        tell(failed);
        await this.close();
      });
      void opening.then(() => {
        if (!this.#closing && this.ready === opening && this.running?.orbit) boot.attached(this.running.orbit);
      }).catch(() => tell(updateProblem));
    };
    restart();
    await this.ready;
  }

  #exports(active: Plugin, paperLocale: () => string) {
    return offer(exportHost, { for: () => ({
      open: async () => {
        const [{ createObsidianExportAdapter }, { createObsidianWordAdapter }] = await Promise.all([import("./platform/export-adapter.ts"), import("./platform/word-adapter.ts")]);
        return { adapter: createObsidianExportAdapter(active, paperLocale), word: createObsidianWordAdapter(active) };
      },
      runs: module => { this.exportModule = module as ExportModule | undefined; },
    }) });
  }

  get exportPdf() { return this.exportModule?.pdf; }

  async checkDiagrams(target: string) {
    if (this.running) return (await this.running.orbit.me.call(checkDiagrams, { target })).out;
    throw new Error("Diagrams has not started.");
  }

  close(): Promise<void> {
    this.#build?.close();
    this.#clearWarning?.();
    this.#clearWarning = undefined;
    this.running = undefined;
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
