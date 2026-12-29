import type { Clock, Disk as Files, Host as KernelHost, Name } from "../../kernel/index.ts";
import { logKeys, type ThisDevice } from "./device.ts";
import type { Local } from "./local.ts";
import type { Disk } from "./disk.ts";

export interface Host {
  readonly local: Local;
  readonly profile?: NonNullable<KernelHost["profile"]>;
  readonly versions?: Local;
  readonly disk: Disk;
  readonly device: ThisDevice;
  readonly person?: { readonly id: string; readonly name: string };
  readonly clock: Clock;
  readonly carrier: NonNullable<KernelHost["carrier"]>;
  readonly privacy?: NonNullable<KernelHost["privacy"]>;
  readonly form: "computer" | "phone";
  readonly lacks: Name | null;
  random(length: number): string;
  hash(text: string): Promise<string>;
}

const images = new WeakMap<Local, Files>();

function whole(files: Pick<Files, "list" | "read" | "write" | "readBytes" | "writeBytes" | "stat" | "remove" | "watch" | "logs">): Files {
  const split = (): never => { throw new Error("This host only accepts whole writes"); };
  return { ...files, writeWhole: files.write, flush: split, rename: split };
}

interface StoredBytes { readonly bytes: Uint8Array; readonly changed: number }
const storedBytes = (value: unknown): StoredBytes | undefined => {
  if (value instanceof Uint8Array) return { bytes: value, changed: 0 };
  if (value && typeof value === "object" && "bytes" in value && (value as { bytes: unknown }).bytes instanceof Uint8Array) {
    const raw = value as { bytes: Uint8Array; changed?: unknown };
    return { bytes: raw.bytes, changed: typeof raw.changed === "number" ? raw.changed : 0 };
  }
  return undefined;
};

export function localDisk(local: Local): Files {
  let image = images.get(local);
  if (!image) {
    image = whole({
      async list(folder) { return [...await local.keys(folder + "/")]; },
      async read(path) {
        const value = (await local.read([path])).get(path);
        if (value !== undefined && typeof value !== "string") throw new Error("Invalid local record " + path);
        return value;
      },
      write: (path, text) => local.write(new Map([[path, text]])),
      async readBytes(path) {
        const value = (await local.read([path])).get(path);
        if (value === undefined) return undefined;
        const entry = storedBytes(value);
        if (!entry) throw new Error("Invalid local binary record " + path);
        return new Uint8Array(entry.bytes);
      },
      writeBytes: (path, bytes, at) => local.write(new Map([[path, { bytes: new Uint8Array(bytes), changed: at ?? Date.now() }]])),
      async stat(path) {
        const entry = storedBytes((await local.read([path])).get(path));
        return entry ? { bytes: entry.bytes.byteLength, changed: entry.changed } : undefined;
      },
      remove: path => local.write(new Map(), [path]),
      watch() { throw new Error("The local image has only one owner"); },
    });
    images.set(local, image);
  }
  return image;
}

export function kernel(host: Host): KernelHost {
  const { disk, local } = host;
  const { writeBytes, ...rest } = disk;
  const keys = logKeys(host.device, host.person?.id);
  return {
    ...host, local: localDisk(local), ...(keys && { keys }),
    disk: {
      ...whole({ ...rest,
        ...(writeBytes && { writeBytes: (path, bytes) => writeBytes(path, bytes) }),
        async list(folder) { return (await disk.list(folder)).map(file => file.path); },
        async logs() { return (await disk.list("log", undefined, "private/log")).map(file => file.path); },
      }),
      get keeps() { return disk.keeps; },
    },
  };
}
