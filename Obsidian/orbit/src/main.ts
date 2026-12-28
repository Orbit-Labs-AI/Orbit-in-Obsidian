import { getLanguage, Notice, Plugin } from "obsidian";
import type { Module, Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";

export default class OrbitPlugin extends Plugin {
  readonly modules: readonly Module[] = [];
  readonly setup: Setup = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const tell = (words: Name) => { new Notice(words[language], 10000); };
    const missing = lacks();
    if (missing) return tell(missing);
    const [{ start }, { createHostServices, mergeSetup }] = await Promise.all([
      import("./platform/host/start.ts"),
      import("./platform/services/obsidian.ts"),
    ]);
    if (this.#closing) return;
    const services = await createHostServices({
      app: this.app,
      registerEditorExtension: extension => this.registerEditorExtension(extension),
      ...(this.setup.person !== undefined ? { person: this.setup.person } : {}),
    });
    if (this.#closing) {
      await services.dispose();
      return;
    }
    this.#services = services;
    this.#window = start(this.app, [...services.modules, ...this.modules], mergeSetup(this.setup, services), tell);
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    try {
      const running = await this.#window.ready;
      if (this.#closing) return;
      await services.attach(running.orbit);
      if (!this.#closing) {
        this.services = services;
        this.running = running;
      }
    } catch (error) {
      if (this.#closing) return;
      await this.close();
      tell(failed);
      throw error;
    }
  }

  close(): Promise<void> {
    this.running = undefined;
    this.services = undefined;
    return this.#closing ??= (async () => {
      try {
        await this.#services?.leaving.trigger();
      } catch {}
      try {
        await this.#window?.close();
      } finally {
        await this.#services?.dispose();
        this.#services = undefined;
      }
    })();
  }

  override onunload() { return this.close(); }
}
