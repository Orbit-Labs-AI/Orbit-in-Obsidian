import type { TestContext } from "node:test";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport, type CarrierState, type HeldWhy, type Transport } from "../../../src/contracts/sync.ts";
import { start } from "../../../src/contracts/transfer.ts";
import { files, offer, updateSettings, type FileInfo, type Files, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { legacyVault } from "../../../src/platform/services/transfer.ts";
import { Device, World } from "../../kit/world/world.ts";

const settledState: CarrierState = { phase: "settled", waiting: 0, since: "2026-12-29T10:00:00.000Z", says: null, cause: null };

class SettledTransport implements Transport {
  state: CarrierState = settledState;
  readonly files = new Map<string, HeldWhy>();
  watch() { return () => {}; }
  held() { return this.files; }
  choices() { return null; }
  async choose() { return false; }
  async keepBranch() { return false; }
  async followAgain() { return false; }
  place() { return null; }
  use() {}
  nudge() {}
  suspend() {}
  async drained() {}
  async now() {}
}

class MemoryVault implements Files {
  readonly texts = new Map<string, string>();
  readonly empty = new Set<string>();
  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [path, text] of Object.entries(initial)) {
      if (path.endsWith("/")) this.empty.add(path.slice(0, -1));
      else this.texts.set(path, text);
    }
  }
  #folders(): Set<string> {
    const out = new Set(this.empty);
    for (const path of [...this.texts.keys(), ...this.empty]) {
      for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) out.add(path.slice(0, i));
    }
    return out;
  }
  *all(): Iterable<FileInfo> {
    for (const path of this.#folders()) yield { path, bytes: 0, changed: 1, folder: true };
    for (const [path, text] of this.texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false };
  }
  get(path: string) { return [...this.all()].find(one => one.path === path); }
  async read(path: string) { return this.texts.get(path)!; }
  async bytes(path: string) { return new TextEncoder().encode(this.texts.get(path)); }
  async write(path: string, seen: string | null, text: string) {
    if (seen === null && this.texts.has(path)) return false;
    this.texts.set(path, text);
    return true;
  }
  async move(from: string, to: string) {
    if (this.get(to)) return false;
    for (const [path, text] of [...this.texts]) {
      if (path === from || path.startsWith(from + "/")) {
        this.texts.delete(path);
        this.texts.set(to + path.slice(from.length), text);
      }
    }
    if (this.empty.delete(from)) this.empty.add(to);
    return true;
  }
  async trash() {}
}

function fakeApp(vaultFiles: ReadonlyMap<string, string>, storage: Readonly<Record<string, string>> = {}) {
  return {
    appId: "risk-vault",
    loadLocalStorage: (key: string) => storage[key] ?? null,
    vault: {
      configDir: ".obsidian",
      getFiles: () => [...vaultFiles.keys()].filter(path => !path.split("/").some(part => part.startsWith("."))).map(path => ({ path })),
      adapter: {
        stat: async (path: string) => vaultFiles.has(path) ? { type: "file", size: Buffer.byteLength(vaultFiles.get(path)!) } : null,
        read: async (path: string) => vaultFiles.get(path)!,
        exists: async (path: string) => vaultFiles.has(path) || [...vaultFiles.keys()].some(name => name.startsWith(path + "/")),
        list: async (path: string) => {
          const children = [...vaultFiles.keys()].filter(name => name.startsWith(path + "/"));
          const top = (name: string) => name.split("/").slice(0, path.split("/").length + 1).join("/");
          return { files: children.filter(name => name === top(name)), folders: [...new Set(children.filter(name => name !== top(name)).map(top))] };
        },
      },
    },
  } as unknown as Parameters<typeof legacyVault>[0];
}

export async function openTeamTransfer(
  t: TestContext,
  vaultFiles: Readonly<Record<string, string>>,
  preconfigurePrivateFolder: string | null,
  storage: Readonly<Record<string, string>> = {},
  kind: "team" | "solo" = "team",
  { world = new World(), person = "gh-ada" } = {},
) {
  const vault = new MemoryVault(vaultFiles);
  const app = fakeApp(vault.texts, storage);
  const device = new Device(world, modules, person, { privacy: { git: async () => "excluded" } });
  const road = new SettledTransport();
  device.setup = (): Setup => ({
    person,
    language: () => "en",
    workspace: { kind, name: "TestVault" },
    environment: { device: "computer", role: "maintainer" },
    services: [
      offer(files, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, road),
      ...legacyVault(app, () => ({ me: person, team: kind === "team" })),
    ],
  });
  const open = async () => {
    const orbit = await device.open();
    await world.finish(orbit.still());
    await world.finish(orbit.part("sync").start());
    await world.finish(orbit.part("guard").start());
    await world.finish(orbit.part("document").start());
    await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
    if (preconfigurePrivateFolder !== null) {
      await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: preconfigurePrivateFolder }, for: "team" }));
    }
    await world.finish(orbit.still());
  };
  await open();
  t.after(() => device.close());
  const runTransfer = () => world.finish(device.orbit.me.call(start, {}, { press: device.orbit.press() }));
  const restart = async () => { device.cut("killed"); return open(); };
  return { world, device, get orbit() { return device.orbit; }, vault, runTransfer, restart };
}
