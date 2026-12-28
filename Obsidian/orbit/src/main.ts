import { getLanguage, Notice, Plugin } from "obsidian";
import type { Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { Shell } from "./ui/shell/shell.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";

export default class OrbitPlugin extends Plugin {
  readonly setup: Setup = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  ready: Promise<void> | undefined;
  shell: Shell | undefined;
  readonly #opening = new AbortController();
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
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
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    const loaded = Promise.all([
      import("./platform/host/start.ts"),
      import("./modules/index.ts"),
      import("./platform/services/obsidian.ts"),
      import("./ui/shell/shell.ts"),
    ]).then(async ([{ start }, { modules }, { createHostServices, mergeSetup }, { Shell }]) => {
      if (this.#closing) return;
      const shell = this.shell = this.addChild(new Shell(this, modules, language));
      const services = await createHostServices({
        app: this.app,
        signal: this.#opening.signal,
        registerEditorExtension: extension => this.registerEditorExtension(extension),
        ...(this.setup.person !== undefined ? { person: this.setup.person } : {}),
      });
      if (this.#closing) {
        await services.dispose();
        return;
      }
      this.#services = services;
      const setup = mergeSetup(this.setup, services);
      return { start, modules: [...services.modules, ...modules], setup: { ...setup, services: [...setup.services ?? [], shell.service], refused: shell.refused }, services, shell };
    });
    const restart = () => {
      const previous = this.#window;
      this.running = undefined;
      this.services = undefined;
      this.shell?.detach();
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        const { start, modules, setup, services, shell } = runtime;
        this.#window = start(this.app, modules, setup, tell, { language, desktop: services.desktop, restart });
        const running = await this.#window.ready;
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (!this.#closing && this.ready === opening) {
          shell.attach(running.orbit);
          this.services = services;
          this.running = running;
        }
      }).catch(async () => {
        if (this.#closing || this.ready !== opening) return;
        if (this.shell) this.shell.detach([failed.zh, failed.en]);
        tell(failed);
        await this.close();
      });
    };
    restart();
  }

  close(): Promise<void> {
    this.running = undefined;
    this.services = undefined;
    return this.#closing ??= (async () => {
      if (!this.#services) this.#opening.abort();
      try {
        await this.#services?.leaving.trigger();
      } finally {
        try { await this.#window?.close(); }
        finally {
          await this.#services?.dispose();
          this.#services = undefined;
        }
      }
    })();
  }

  override onunload() { return this.close(); }
}
