import { identitySeed, personChangeUnavailable, thisDevice, type FirstCard, type ThisDevice as DeviceService } from "../../contracts/identity.ts";
import { offer, Refusal, type Clock, type Disk as Files, type Host as KernelHost, type Name } from "../../kernel/index.ts";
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

export function deviceServices(device: ThisDevice, first: FirstCard) {
  const { id, key, previous } = device;
  const provider = offer<DeviceService>(thisDevice, {
    for({ module, signal }) {
      const check = () => {
        if (signal.aborted || id !== device.id) throw new Refusal("over", thisDevice.missing);
      };
      const handle: DeviceService = {
        id, name: first.name, form: first.form,
        get key() { return module === "identity" && id !== device.id ? null : key; },
        async sign(purpose, line) {
          check();
          if (purpose !== module || (purpose !== "identity" && purpose !== "delivery") || typeof line !== "string") throw new Refusal("forbidden", thisDevice.missing);
          const signed = await device.sign(purpose, line).catch(() => {
            throw new Refusal("failed", { en: "This device could not sign.", zh: "这台设备无法签名。" });
          });
          check();
          return signed;
        },
        async renew(why) {
          check();
          if (module !== "identity") throw new Refusal("forbidden", thisDevice.missing);
          if (why !== "removed") throw new Refusal("forbidden", why === "person" ? personChangeUnavailable : thisDevice.missing);
          await device.renew(why).catch(() => {
            throw new Refusal("failed", { en: "Orbit could not restart this device.", zh: "Orbit 无法让这台设备重新开始。" });
          });
        },
      };
      if (module === "identity" && previous) Object.defineProperty(handle, "previous", { get: () => id === device.id ? previous : undefined });
      return Object.freeze(handle);
    },
  });
  return [provider, offer(identitySeed, Object.freeze(first))];
}

const images = new WeakMap<Local, Files>();

function whole(files: Pick<Files, "list" | "read" | "write" | "remove" | "watch" | "logs">): Files {
  const split = (): never => { throw new Error("This host only accepts whole writes"); };
  return { ...files, writeWhole: files.write, flush: split, rename: split };
}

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
      remove: path => local.write(new Map(), [path]),
      watch() { throw new Error("The local image has only one owner"); },
    });
    images.set(local, image);
  }
  return image;
}

export function kernel(host: Host): KernelHost {
  const { disk, local } = host;
  const keys = logKeys(host.device, host.person?.id);
  return {
    ...host, local: localDisk(local), ...(keys && { keys }),
    disk: {
      ...whole({ ...disk,
        async list(folder) { return (await disk.list(folder)).map(file => file.path); },
        async logs(skipped) { return (await disk.list("log", undefined, "private/log", skipped && { retry: path => skipped(path ?? "") })).map(file => file.path); },
      }),
      get keeps() { return disk.keeps; },
    },
  };
}
