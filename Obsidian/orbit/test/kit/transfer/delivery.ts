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
    for (const [path, bytes] of files) this.#put(path, bytes);
    return "delivered";
  }

  #get(path: string): Contents {
    checkPath(path);
    return this.#files.get(path) ?? null;
  }

  #put(path: string, bytes: Contents): void {
    if (bytes === null) this.#files.delete(path);
    else this.#files.set(path, bytes);
  }
}
