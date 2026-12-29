import { getLanguage, Notice, Plugin } from "obsidian";
import { filesHeld } from "./contracts/guard.ts";
import { enableObsidianSyncOtherTypes, openObsidianSyncSettings, type ObsidianSyncReport } from "./contracts/obsidian-sync.ts";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { handback, transferHost, type TransferSupport } from "./contracts/transfer.ts";
import { transferDevice } from "./platform/services/transfer.ts";
import { layoutHost } from "./contracts/layout.ts";
import { checkDiagrams, diagramFitWidth, diagramFullSizeButton, diagramHost, diagramOrbitTheme } from "./contracts/diagram.ts";
import type { FieldsService } from "./contracts/editor.ts";
import { exportHost } from "./contracts/export.ts";
import { offer, type Name, type Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { PersonChange } from "./platform/host/people.ts";
import type { PendingIdentity, Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { PagesRuntime } from "./platform/pages/obsidian.ts";
import type { ExportModule } from "./modules/index.ts";
import type { OfferedEditorServices } from "./ui/editor-fields.ts";
import { isOpaqueId } from "./shared/author.ts";
import { AlertBar, Button, h, openDialog, Segmented, SettingIntro, SettingSheet, state, type Option, type Words } from "./ui/index.ts";
import type { Shell } from "./ui/shell/shell.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";
import type { ObsidianDiagramRuntime } from "./platform/diagram-adapter.ts";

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
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: PagesRuntime | undefined;
  #home: Running | undefined;
  #editor: OfferedEditorServices | undefined;
  #diagrams: ObsidianDiagramRuntime | undefined;
  #diagramStop: (() => void) | undefined;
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
    const choice = state<string>(pending.candidates[0]?.id ?? "new");
    const busy = state(false);
    const failure = state<Words | null>(null);
    let settled = false;
    const promptText: Words = pending.kind === "solo"
      ? [
          "这台设备上的本地记录已经清空，但仓库里有多位作者写过的内容。选择继续使用的作者；回答前可照常浏览，不会写入新内容。",
          "This device’s local memory was cleared, and more than one author has written in this vault. Choose who you are; until you answer, you can read everything and nothing new is written.",
        ]
      : [
          "这台设备上的本地记录已经清空。选择你之前在这里写过内容的身份，或以新使用者开始；回答只用于关联显示名字，不授予任何权限。",
          "This device’s local memory was cleared. Choose which earlier author is you, or start as somebody new; your answer links display names only and gives no rights.",
        ];
    const openPrompt = () => {
      if (shell.host.life.ended || settled) return;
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
              blocked: busy.value ? ["正在处理…", "Working…"] : undefined,
              onPress: async () => {
                if (busy.peek() || settled) return;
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

  #watchSync(shell: Shell, services: HostServicesRuntime, language: "zh" | "en") {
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
        notice = new Notice(report.summary[language], 10_000);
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
      console.error(error);
      new Notice(failed[getLanguage().startsWith("zh") ? "zh" : "en"], 10000);
    });
  }

  async #open() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const shown = new Set<string>();
    const tell = (words: Name) => {
      if (shown.has(words.en)) return;
      shown.add(words.en);
      if (this.shell) this.shell.say([words.zh, words.en]);
      else new Notice(words[language], 10000);
    };
    const missing = lacks();
    if (missing) return tell(missing);
    const life = new AbortController();
    this.register(() => life.abort());
    const [{ loadTransfer }, { obsidianHost }, { state }] = await Promise.all([
      import("./modules/index.ts"), import("./ui/obsidian.ts"), import("./ui/component.ts"),
    ]);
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
      language: state(language), leaving: life.signal, report: error => console.error(error),
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
    }), gate, sleeping, back, device.details);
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
      line.setText(words[language]);
    };
    const pause = async () => {
      if (sleeping) return this.#closing;
      sleeping = true;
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
      import("./modules/index.ts"),
      import("./platform/services/obsidian.ts"),
      import("./platform/pages/obsidian.ts"),
      import("./ui/shell/shell.ts"),
      import("./ui/editor-fields.ts"),
      import("./platform/services/settings-tab.ts"),
      import("./platform/services/layout-host.ts"),
      import("./ui/note-layer/index.ts"),
      import("./platform/diagram-adapter.ts"),
    ]).then(async ([{ start }, { modules }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { noteLayer }, { createObsidianDiagramAdapter }]) => {
      if (this.#closing) return;
      active.registerEditorExtension(noteLayer);
      const shell = this.shell = active.addChild(new Shell(active, modules, language));
      const services = await createHostServices({
        app: this.app,
        signal: this.#opening.signal,
        versions: () => this.#home?.host.versions,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
      });
      if (this.#closing) {
        await services.dispose();
        return;
      }
      const pages = createObsidianPages({
        app: this.app,
        emit: (sig, change) => { services.bridge.emit(sig, change); },
        origins: services.files.origins,
        protection: services.protection,
        storage: () => this.#home?.host.local,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
      });
      this.#services = services;
      this.#watchSync(shell, services, language);
      this.#pages = pages;
      const tab = createObsidianSettingsTab(this.app, active, { device: {
        form: services.desktop ? "computer" : "phone",
        get carrier() { return services.surroundings.service.carrier; },
      } });
      active.register(() => tab.dispose());
      const layout = createObsidianLayoutHost(active, this.app, { desktop: services.desktop });
      active.register(() => layout.dispose());
      const setup = mergeSetup(this.setup, services), editor = this.#editor = createEditorServices(this.app, {
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        report: (where, error) => {
          void this.#window?.ready.then(({ orbit }) => orbit.report(where, error), () => tell(failed));
        },
      });
      const diagrams = this.#diagrams = createObsidianDiagramAdapter({
        app: this.app,
        getLanguage: () => shell.host.language.peek(),
        clipboard: services.clipboard,
      });
      diagrams.start();
      return { start, modules: [...services.modules, pages.module, ...modules], setup: { ...setup, services: [offer(transferHost, { open, inspect: () => gate.inspect(), handback: () => gate.back() }), pages.entry, offer(diagramHost, diagrams.host), ...editor.entries, ...setup.services ?? [], offer(settingsTab, { for: () => tab }), offer(layoutHost, layout), this.#exports(active)], refused: shell.refused }, services, pages, shell, editor, diagrams };
    });
    let leftWindow: ReturnType<typeof start> | undefined;
    const finishPendingRestart = () => {
      const handoff = this.#pendingRestart;
      this.#pendingRestart = undefined;
      handoff?.resolve();
    };
    const restart = () => {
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
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          if (leftWindow !== previous) await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        const { start, modules, setup, services, pages, shell, editor, diagrams } = runtime;
        const currentWindow = start(this.app, modules, { ...setup, services: [...setup.services ?? [], shell.serviceFor()] }, tell, {
          language,
          desktop: services.desktop,
          sync: services.obsidianSync,
          restart,
          leave: async () => {
            leftWindow = currentWindow;
            await services.leaving.trigger();
            this.#identityWarning = null;
            this.#refreshWarning(shell);
            shell.detach();
            this.running = undefined;
            if (!this.#pendingRestart) {
              this.#pendingRestart = Promise.withResolvers<void>();
              this.ready = this.#pendingRestart.promise;
            }
          },
          leaveFailed: finishPendingRestart,
          get carrier() { return services.surroundings.service.carrier; },
        });
        this.#window = currentWindow;
        const running = this.#home = await currentWindow.ready;
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (!this.#closing && this.ready === opening) {
          shell.attach(running.orbit);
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
        console.error(error);
        if (this.shell) this.shell.detach([failed.zh, failed.en]);
        tell(failed);
        await this.close();
      }).finally(() => { handoff?.resolve(); });
    };
    restart();
    await this.ready;
  }

  #exports(active: Plugin) {
    return offer(exportHost, { for: () => ({
      open: async () => {
        const [{ createObsidianExportAdapter }, { createObsidianWordAdapter }] = await Promise.all([import("./platform/export-adapter.ts"), import("./platform/word-adapter.ts")]);
        return { adapter: createObsidianExportAdapter(active), word: createObsidianWordAdapter(active) };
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
    this.#pendingRestart?.resolve();
    this.#pendingRestart = undefined;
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

  override onunload() { return this.close(); }
}
