import type { App } from "obsidian";
import type { Clock } from "../../../src/kernel/index.ts";

type Heard = { readonly name: string; readonly hear: (what?: string) => void };

/** What of Obsidian 1.16.2 has to do with themes: its settings folder, its configuration and `customCss`, which reads and loads one thing after the other, and a theme by itself a tenth of a second after it was named. */
export class ObsidianThemes {
  readonly files = new Map<string, string>();
  readonly folders = new Set<string>([".obsidian"]);
  readonly config: Record<string, unknown> = {};
  /** Every change on the disk and every theme that was named. */
  readonly done: string[] = [];
  /** Runs before each change on the disk: throws when it fails, or never comes back when Obsidian ends there. */
  before: (step: string) => void | Promise<void> = () => {};
  /** Themes that Obsidian holds back, as a company can order. */
  held = new Set<string>();
  /** How long this device takes to read a theme from its disk. */
  reading = 0;
  readonly #heard = new Set<Heard>();
  readonly #clock: Pick<Clock, "wait">;
  #installed = new Set<string>();
  #shown = "";
  #turn = 0;
  #last: Promise<void> = Promise.resolve();

  constructor(clock: Pick<Clock, "wait">) { this.#clock = clock; }

  get listeners(): number { return this.#heard.size; }
  /** The style sheet that the window wears. */
  get shown(): string { return this.#shown; }

  readonly customCss = {
    theme: "", loadedTheme: "",
    readThemes: () => this.#inTurn(async () => {
      const nameOf = (text: string) => { try { return (JSON.parse(text) as { name?: unknown }).name; } catch { return undefined; } };
      this.#installed = new Set([...this.folders].flatMap(folder => {
        const name = /^\.obsidian\/themes\/([^/]+)$/.exec(folder)?.[1], said = this.files.get(folder + "/manifest.json");
        return name && said && this.files.has(folder + "/theme.css") && nameOf(said) === name ? [name] : [];
      }));
    }),
    loadTheme: () => this.#inTurn(async () => {
      const { theme } = this.customCss, name = this.held.has(theme) || !this.#installed.has(theme) ? "" : theme;
      if (name && this.reading) await this.#pause(this.reading);
      const sheet = name && (this.files.get(`.obsidian/themes/${name}/theme.css`) ?? "");
      if (sheet !== this.#shown) { this.#shown = sheet; this.trigger("css-change"); }
      this.customCss.loadedTheme = name;
    }),
    setTheme: (name: string) => {
      this.done.push("theme " + name);
      this.customCss.theme = name;
      if (this.config["cssTheme"] !== name) { this.config["cssTheme"] = name; this.trigger("config-changed", "cssTheme"); }
      void this.#soon();
    },
  };

  readonly #pause = (ms: number) => this.#clock.wait(ms, new AbortController().signal);
  #inTurn(work: () => Promise<void>): Promise<void> { return this.#last = this.#last.then(work, work); }
  async #soon(): Promise<void> {
    const turn = ++this.#turn;
    await this.#pause(100);
    if (turn === this.#turn) await this.customCss.loadTheme();
  }

  trigger(name: string, what?: string): void { for (const one of [...this.#heard]) if (one.name === name) one.hear(what); }
  readonly #events = {
    on: (name: string, hear: Heard["hear"]) => { const one = { name, hear }; this.#heard.add(one); return one; },
    offref: (one: Heard) => { this.#heard.delete(one); },
  };
  /** The configuration of another device has arrived. */
  arrives(theme: string): void { this.config["cssTheme"] = this.customCss.theme = theme; this.trigger("config-changed", "cssTheme"); void this.#soon(); }

  install(name: string, sheet = `/* ${name} */`): void {
    this.folders.add(".obsidian/themes").add(`.obsidian/themes/${name}`);
    this.files.set(`.obsidian/themes/${name}/theme.css`, sheet);
    this.files.set(`.obsidian/themes/${name}/manifest.json`, JSON.stringify({ name }));
  }
  /** The same vault opened again: the disk and the configuration stay, everything else is new. */
  reopen(clock: Pick<Clock, "wait"> = this.#clock): ObsidianThemes {
    const next = new ObsidianThemes(clock);
    for (const [path, text] of this.files) next.files.set(path, text);
    for (const folder of this.folders) next.folders.add(folder);
    Object.assign(next.config, this.config);
    next.customCss.theme = String(this.config["cssTheme"] ?? "");
    return next;
  }
  async start(): Promise<void> { await this.customCss.readThemes(); await this.customCss.loadTheme(); }

  async #change(step: string, work: () => void): Promise<void> {
    await this.before(step);
    this.done.push(step);
    work();
  }
  /** A file where a folder would have to be: the disk answers as a real one does. */
  #belowFile(path: string): string | undefined {
    for (const file of this.files.keys()) if (path !== file && path.startsWith(file + "/")) return file;
    return undefined;
  }
  #enotdir(path: string): Error {
    return Object.assign(new Error("ENOTDIR: not a directory, scandir '" + path + "'"), { code: "ENOTDIR" });
  }
  readonly app = {
    customCss: this.customCss,
    vault: {
      ...this.#events,
      configDir: ".obsidian",
      getConfig: (key: string) => this.config[key],
      adapter: {
        exists: async (path: string) => { if (this.#belowFile(path)) throw this.#enotdir(path); return this.files.has(path) || this.folders.has(path); },
        read: async (path: string) => { if (this.#belowFile(path)) throw this.#enotdir(path); const text = this.files.get(path); if (text === undefined) throw new Error("ENOENT " + path); return text; },
        write: (path: string, text: string) => this.#change("write " + path, () => {
          if (this.#belowFile(path)) throw this.#enotdir(path);
          if (!this.folders.has(path.slice(0, path.lastIndexOf("/")))) throw new Error("ENOENT " + path);
          this.files.set(path, text);
        }),
        remove: (path: string) => this.#change("remove " + path, () => { if (this.#belowFile(path)) throw this.#enotdir(path); if (!this.files.delete(path)) throw new Error("ENOENT " + path); }),
        mkdir: (path: string) => this.#change("mkdir " + path, () => { if (this.#belowFile(path)) throw this.#enotdir(path); this.folders.add(path); }),
        rmdir: (path: string) => this.#change("rmdir " + path, () => {
          if (this.#belowFile(path)) throw this.#enotdir(path);
          if ([...this.files.keys(), ...this.folders].some(one => one.startsWith(path + "/"))) throw new Error("ENOTEMPTY " + path);
          this.folders.delete(path);
        }),
      },
    },
    workspace: this.#events,
  } as unknown as App & { customCss?: unknown };

  /** Everything that a person would find changed. */
  state(): unknown { return { files: Object.fromEntries([...this.files].sort()), folders: [...this.folders].sort(), config: { ...this.config }, theme: this.customCss.theme }; }
}
