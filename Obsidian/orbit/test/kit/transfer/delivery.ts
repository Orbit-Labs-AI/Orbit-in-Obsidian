type Unavailable = "offline" | "sleeping";
type Contents = Uint8Array | null;
export type Delivery = "delivered" | Unavailable;

export interface CapturedBatch {
  git(to: DeviceFolder): Delivery;
  file(to: DeviceFolder, path: string): Delivery;
}

function checkPath(path: string): void {
  if (/^[a-z]:/i.test(path) || path.includes("\\") || path.includes("\0") ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error(`Invalid device path: ${JSON.stringify(path)}`);
  }
}

export class DeviceFolder {
  state: "online" | Unavailable = "online";
  readonly #files = new Map<string, Uint8Array>();

  paths(): string[] {
    return [...this.#files.keys()].sort();
  }

  bytes(path: string): Contents {
    return this.#get(path)?.slice() ?? null;
  }

  write(path: string, bytes: Contents): void {
    checkPath(path);
    this.#put(path, bytes === null ? null : new Uint8Array(bytes));
  }

  capture(paths: readonly string[]): CapturedBatch {
    if (this.state !== "online") throw new Error(`Cannot send while ${this.state}`);
    const files = new Map<string, Contents>();
    for (const path of paths) files.set(path, this.#get(path));
    return {
      git: to => to.#receive(files),
      file(to, path) {
        const bytes = files.get(path);
        if (bytes === undefined) throw new Error(`Path not captured: ${path}`);
        return to.#receive([[path, bytes]]);
      },
    };
  }

  #receive(files: Iterable<[string, Contents]>): Delivery {
    if (this.state !== "online") return this.state;
    const entries = [...files], next = new Map(this.#files);
    for (const [path, bytes] of entries) if (bytes === null) next.delete(path);
    for (const [path, bytes] of entries) {
      if (bytes === null) continue;
      const conflict = this.#conflict(path, next.keys());
      if (conflict !== undefined) throw new Error(`Path ${JSON.stringify(path)} conflicts with ${JSON.stringify(conflict)}`);
      next.set(path, bytes);
    }
    this.#files.clear();
    for (const [path, bytes] of next) this.#files.set(path, bytes);
    return "delivered";
  }

  #get(path: string): Contents {
    checkPath(path);
    return this.#files.get(path) ?? null;
  }

  #put(path: string, bytes: Contents): void {
    if (bytes === null) { this.#files.delete(path); return; }
    const conflict = this.#conflict(path, this.#files.keys());
    if (conflict !== undefined) throw new Error(`Path ${JSON.stringify(path)} conflicts with ${JSON.stringify(conflict)}`);
    this.#files.set(path, bytes);
  }

  #conflict(path: string, against: Iterable<string>): string | undefined {
    for (const other of against) {
      if (other !== path && (other.startsWith(path + "/") || path.startsWith(other + "/"))) return other;
    }
    return undefined;
  }
}
