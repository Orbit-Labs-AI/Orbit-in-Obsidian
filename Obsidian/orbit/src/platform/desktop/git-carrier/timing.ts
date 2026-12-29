import { orbitFolder } from "../../../shared/orbit-root.ts";
import type { GitChoice } from "../../../contracts/git-backup.ts";
import type { Clock } from "../../../kernel/index.ts";

const minute = 60_000;
const quiet = 3_000, longest = 15_000, hint = 2_000;
export const recordDelay = 400;

function waitFor(path: string) {
  const active = path.toLowerCase().startsWith(orbitFolder.toLowerCase());
  const name = active ? path.slice(orbitFolder.length) : /^Agent\/collaboration\/(.*)$/i.exec(path)?.[1];
  if (name === undefined) return quiet;
  if (/^(?:log\/)?diagnostics\//.test(name)) return 240 * minute;
  if (/^(?:state\/)?accounts\//.test(name)) return 10 * minute;
  if (active) return name.startsWith("log/") ? recordDelay : minute;
  if (/^(?:(?:log\/)?(?:events|purged|flags|admin|documents)|(?:records\/)?releases|(?:state\/)?conflicts)\//.test(name)) return recordDelay;
  return /^(?:(?:state\/)?(?:devices|anchors|index|boards)|(?:log\/)?(?:history|explorer)|explorer-history)\//.test(name) ? minute : quiet;
}

export class EditWindow {
  #first = Infinity;
  #edit = Infinity;
  #state = Infinity;
  #fast = false;
  #sent: number[] = [];

  get due() { return Math.min(this.#edit, this.#state); }
  get editing() { return this.#edit !== Infinity; }

  touch(path: string, now: number) {
    const delay = waitFor(path);
    if (delay > quiet) {
      this.#state = Math.min(this.#state, now + delay);
      return;
    }
    if (!this.editing) {
      this.#first = now;
      this.#sent = this.#sent.filter(at => now - at < minute);
      this.#fast = delay === recordDelay && this.#sent.length < 4;
    } else if (delay !== recordDelay) this.#fast = false;
    this.#edit = this.#fast ? this.#first + recordDelay : Math.min(this.#first + longest, now + quiet);
  }

  take(now: number) {
    if (this.#fast && this.#edit <= now) this.#sent.push(now);
    this.#clear();
  }

  reset() {
    this.#sent = [];
    this.#clear();
  }

  #clear() {
    this.#edit = this.#state = Infinity;
    this.#fast = false;
  }
}

const github = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i;

export class RemoteChecks {
  readonly #clock: Clock;
  readonly #interval: number;
  readonly #ask: ((signal: AbortSignal) => Promise<string | null>) | undefined;
  #last = -Infinity;
  #asked = -Infinity;
  #writing = -Infinity;
  #news = -Infinity;
  #live = true;

  constructor(clock: Clock, remote: { fetch: string; branch: string }, choice?: Pick<GitChoice, "interval" | "probe">) {
    this.#clock = clock;
    this.#interval = (choice?.interval ?? 10) * 1_000;
    const match = github.exec(remote.fetch), probe = choice?.probe;
    if (probe && match && !/^\.+$/.test(match[2]!)) {
      const repository = match[1] + "/" + match[2];
      this.#ask = signal => probe(repository, remote.branch, signal);
    }
  }

  edited() { this.#writing = this.#clock.now(); }

  checked(changed: boolean) {
    this.#last = this.#asked = this.#clock.now();
    if (changed) this.#news = this.#last;
  }

  #intervalNow(now: number) {
    if (now - this.#writing < longest) return quiet;
    if (now - this.#news < 2 * minute) return 5_000;
    return this.#interval;
  }

  due(front = false) {
    const now = this.#clock.now(), interval = this.#intervalNow(now);
    return now - this.#last >= (front ? Math.min(interval, 10_000) : interval) || !!this.#ask && this.#live && now - this.#asked >= hint;
  }

  async fetch(tip: string, signal: AbortSignal) {
    if (signal.aborted || !this.#ask || !tip) return !signal.aborted;
    const stop = new AbortController(), either = AbortSignal.any([signal, stop.signal]);
    try {
      const answer = await Promise.race([
        this.#ask(either),
        this.#clock.wait(3_000, either).then(() => null),
      ]);
      if (signal.aborted) return false;
      this.#asked = this.#clock.now();
      this.#live = !!answer && /^[a-f0-9]{40}$/i.test(answer);
      return !this.#live || answer?.toLowerCase() !== tip || this.#asked - this.#last >= this.#intervalNow(this.#asked);
    } catch {
      this.#live = false;
      return !signal.aborted;
    } finally {
      stop.abort();
    }
  }
}
