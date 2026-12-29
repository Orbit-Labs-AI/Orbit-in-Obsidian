import { continueTidy, getRun, listChanges, listRuns, tidyAll, undoTidy, type Look, type RunKey, type Tidied } from "../../contracts/property.ts";
import { Refusal, type Call, type Caller, type Of } from "../../kernel/index.ts";
import { pair, state, together, type Words } from "../../ui/index.ts";
import type { Progress } from "./look.ts";

type Run = Of<typeof listRuns.output>["runs"][number];
type Action = "look" | "tidy" | "undo" | "history" | "choices";
export const interrupted = (run: Run) => run.state === "writing" || run.state === "undoing";

export class TidySession {
  readonly preview = state<Look | null>(null);
  readonly result = state<Tidied | null>(null);
  readonly history = state<readonly Run[]>([]);
  readonly folder = state("");
  readonly busy = state<Action | null>(null);
  readonly progress = state<Progress | null>(null);
  readonly offset = state(0);
  readonly trouble = state<Words | null>(null);
  readonly #from: Caller;
  readonly #report: (error: unknown) => void;
  #cancel: (() => void) | undefined;
  #stopping = false;

  constructor(from: Caller, report: (error: unknown) => void) {
    this.#from = from;
    this.#report = report;
  }

  async #runs() {
    this.history.value = (await this.#from.call(listRuns, {})).out.runs;
    return this.history.peek().find(interrupted);
  }

  #show(value: Tidied, after = 0) {
    together(() => { this.offset.value = after; this.preview.value = null; this.result.value = value; });
  }

  async #work(action: Action, task: () => Promise<void>) {
    if (this.busy.peek()) return;
    this.#stopping = false;
    together(() => { this.busy.value = action; this.progress.value = null; this.trouble.value = null; });
    try {
      await task();
    } catch (error) {
      if (this.#from.signal.aborted) return;
      if (this.#stopping) {
        if (action === "look") { this.preview.value = null; this.result.value = null; }
        else {
          const paused = await this.#runs();
          if (paused) this.#show((await this.#from.call(getRun, { run: paused.run })).out);
        }
      } else if (error instanceof Refusal) {
        this.trouble.value = pair(error.says);
        if (error.code === "look-again") this.preview.value = null;
      } else {
        this.trouble.value = ["未能完成，请重试。", "Could not finish. Try again."];
        this.#report(error);
      }
    } finally {
      this.#cancel = undefined;
      this.busy.value = null;
    }
  }

  stop() {
    if (!this.#cancel) return;
    this.#stopping = true;
    this.#cancel();
  }

  async #follow<T>(call: Call<T, Progress>) {
    this.#cancel = () => call.cancel();
    const watch = async () => { for await (const step of call) this.progress.value = step; };
    const [done] = await Promise.all([call, watch()]);
    this.#cancel = undefined;
    return done.out;
  }

  async open(history: boolean) {
    let scan = false;
    await this.#work("history", async () => {
      const paused = await this.#runs(), latest = paused ?? (history ? this.history.peek()[0] : undefined);
      if (latest) this.#show((await this.#from.call(getRun, { run: latest.run })).out);
      else scan = !history;
    });
    if (scan) await this.scan();
  }

  show(run: RunKey, after = 0) {
    return this.#work("history", async () => { this.#show((await this.#from.call(getRun, { run, after })).out, after); });
  }

  scan() {
    return this.#work("look", async () => {
      const folder = this.folder.peek().trim();
      const preview = await this.#follow(this.#from.call(listChanges, folder ? { folder } : {}));
      together(() => { this.offset.value = 0; this.folder.value = preview.choice.folder ?? ""; this.preview.value = preview; this.result.value = null; });
    });
  }

  choose(which: "removeTags" | "removeProperties", name: string, remove: boolean) {
    return this.#work("choices", async () => {
      const choice = this.preview.peek()!.choice;
      const values = new Set(choice[which]);
      if (remove) values.add(name);
      else values.delete(name);
      this.preview.value = await this.#follow(this.#from.call(listChanges, { look: choice.look, [which]: [...values] }));
      this.offset.value = 0;
    });
  }

  next(after: number) {
    return this.#work("choices", async () => {
      const { look } = this.preview.peek()!.choice;
      this.preview.value = await this.#follow(this.#from.call(listChanges, { look, after }));
      this.offset.value = after;
    });
  }

  async #finish(call: Call<Tidied, Progress>) {
    this.#show(await this.#follow(call));
    await this.#runs();
  }

  tidy() {
    return this.#work("tidy", () => this.#finish(this.#from.call(tidyAll, this.preview.peek()!.choice)));
  }

  resume() {
    const { run, state } = this.result.peek()!;
    return this.#work(state === "undoing" ? "undo" : "tidy", () => this.#finish(this.#from.call(continueTidy, { run })));
  }

  undo() {
    return this.#work("undo", () => this.#finish(this.#from.call(undoTidy, { run: this.result.peek()!.run })));
  }
}
