import { identityModule, identityReads, listDevices } from "../../../src/contracts/identity.ts";
import type { Card, DeviceRow, IdentityReads, Signed } from "../../../src/contracts/identity.ts";
import { Orbit } from "../../../src/kernel/index.ts";
import type { offer, Operation } from "../../../src/kernel/index.ts";
import { device as thisDeviceOf, logKeys, person as personOf, random as hexRandom, type HostRenewal, type ThisDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

let seats = 0;

export interface SeatOptions {
  readonly team?: boolean;
  readonly form?: Card["form"];
  readonly unsigned?: boolean;
  readonly unsignedLog?: boolean;
  readonly language?: "zh" | "en";
  readonly called?: string;
  readonly services?: readonly ReturnType<typeof offer>[];
}

export class Seat {
  readonly team: boolean;
  readonly name: string;
  readonly form: Card["form"];
  readonly unsigned: boolean;
  readonly unsignedLog: boolean;
  language: "zh" | "en";
  readonly called: string;
  readonly services: readonly ReturnType<typeof offer>[];
  readonly #random = random(++seats * 7919);
  disk = new Disk();
  local = new Disk();
  secrets = projection();
  readonly clock = new Time();
  host!: ThisDevice;
  orbit!: Orbit;
  identity!: IdentityReads;
  person = "";
  renewCalls: HostRenewal[] = [];

  private constructor(name: string, options: SeatOptions) {
    this.team = !!options.team;
    this.name = name;
    this.form = options.form ?? "computer";
    this.unsigned = !!options.unsigned;
    this.unsignedLog = !!options.unsignedLog;
    this.language = options.language ?? "en";
    this.called = options.called ?? "";
    this.services = options.services ?? [];
  }

  static async at(name: string, options: Card["form"] | SeatOptions = {}): Promise<Seat> {
    const resolved = typeof options === "string" ? { form: options } : options;
    const seat = new Seat(name, resolved);
    await seat.open();
    return seat;
  }

  async #makeHost(): Promise<ThisDevice> {
    if (this.unsigned) {
      let id = (await this.secrets.read(["unsigned-id"])).get("unsigned-id") as string | undefined;
      if (!id) {
        id = hexRandom(32);
        await this.secrets.write(new Map([["unsigned-id", id]]));
      }
      const seat = this;
      return {
        get id() { return id!; },
        get key() { return null; },
        async sign() { throw new Error("This device cannot sign"); },
        async renew(why) {
          seat.renewCalls.push(why);
          id = hexRandom(32);
          await seat.secrets.write(new Map([["unsigned-id", id]]));
          if (why === "person" || typeof why === "object") {
            await seat.secrets.write(new Map([["person", typeof why === "object" ? why.person : hexRandom(32)]]));
          }
        },
      };
    }
    return thisDeviceOf(this.secrets, async (_id, why) => { this.renewCalls.push(why); });
  }

  async open(options: { readonly settle?: boolean; readonly renewOnCopy?: boolean } = {}): Promise<void> {
    this.host = await this.#makeHost();
    this.person = (await personOf(this.secrets, this.called || undefined, this.language)).id;
    const { host } = this;
    const keys = this.unsigned || this.unsignedLog ? undefined : logKeys(host, this.person);
    const module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };
    this.orbit = await Orbit.open(
      {
        disk: this.disk,
        local: this.local,
        clock: this.clock,
        device: options.renewOnCopy ? host : { id: host.id, ...(host.key === null && { key: null }) },
        ...(keys && { keys }),
        hash: async text => hash(text),
        random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.#random(36)]).join(""),
      },
      [module],
      {
        workspace: { kind: this.team ? "team" : "solo", name: "Vault" },
        language: this.language,
        person: this.person,
        services: [...deviceServices(host, { name: this.name, form: this.form, called: this.called }), ...this.services],
      },
    );
    await this.orbit.caughtUp();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("identity did not start: " + this.orbit.problems.map(one => String(one.error)).join("; "))), 2000);
      timer.unref();
      this.orbit.me.items(identityReads, ([item]) => {
        if (item?.code) {
          clearTimeout(timer);
          this.identity = item.code;
          resolve();
        }
      });
    });
    if (options.settle !== false) await this.rest();
  }

  async rest(): Promise<void> {
    for (let n = 0; n < 4; n++) {
      await this.orbit.still();
      await new Promise(resolve => setTimeout(resolve, 2));
    }
  }

  async restart(): Promise<void> {
    await this.orbit.close();
    await this.open();
  }

  async press<I, O>(operation: Operation<I, O, never>, input: I): Promise<O> {
    const { out } = await this.orbit.me.call(operation, input, { press: this.orbit.press() });
    await this.rest();
    return out;
  }

  async devices(): Promise<readonly DeviceRow[]> {
    return (await this.orbit.me.call(listDevices, {})).out;
  }

  async is(other: Seat): Promise<string> {
    const key = other.host.key ?? `unsigned:${other.host.id}`;
    return (await this.devices()).find(row => row.source === key)?.is ?? "unseen";
  }

  ask(to: Seat, agent = "alphaino", as: Partial<{ person: string; device: string }> = {}): Promise<Signed> {
    return this.host.sign(
      "delivery",
      JSON.stringify({
        to: { agent, device: to.host.id, key: to.host.key },
        device: as.device ?? this.host.id,
        by: { person: as.person ?? this.person },
        what: "Put the tide levels into a table.",
      }),
    );
  }
}

export async function meet(...seats: readonly Seat[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    const all = new Map(seats.flatMap(seat => [...seat.disk.data]));
    for (const seat of seats) {
      for (const [path, text] of all) {
        if (!seat.disk.data.has(path)) seat.disk.data.set(path, text);
      }
      seat.disk.notify();
      await seat.rest();
    }
  }
}

export async function mayStart(at: Seat, signed: Signed, rule: (person: string) => boolean = () => false): Promise<string> {
  const { identity } = at;
  const parsed = JSON.parse(signed.line) as { to?: { agent: string; device: string; key: string } };
  const checked = parsed.to ? await identity.mayAsk("delivery", signed, parsed.to) : await identity.verify("delivery", signed);
  if (!checked.ok) return checked.why;
  return checked.mine || rule(checked.person) ? "start" : "rule";
}
