import { createHash } from "node:crypto";
import { identityModule, identityReads, trustDevice, type IdentityReads } from "../../../src/contracts/identity.ts";
import type { Act, Change, Module, Operation, Options } from "../../../src/kernel/index.ts";
import { device as deviceOf, logKeys, person as personOf, type ThisDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { carrier } from "../../kit/world/carriers.ts";
import type { SigningWorld } from "../../kit/world/signing-world.ts";
import { Device } from "../../kit/world/world.ts";

type File = readonly [path: string, text: string];
interface Pocket { readonly name: string; readonly secrets: ReturnType<typeof projection>; readonly host: ThisDevice; readonly person: string }

const identity: Module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };
const sha20 = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 20);
const actsIn = (text: string): Act[] => text.split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(line => Array.isArray(line.do));

class SignedDevice extends Device {
  readonly #pocket: Pocket;
  readonly #team: boolean;
  constructor(world: SigningWorld, modules: readonly Module[], pocket: Pocket, team: boolean) {
    super(world, [identity, ...modules], pocket.person, { device: { id: pocket.host.id }, keys: logKeys(pocket.host, pocket.person)!, carrier: carrier(() => true), privacy: { tell() {} } });
    this.#pocket = pocket;
    this.#team = team;
  }
  override setup() {
    const setup = super.setup(), { host, name } = this.#pocket;
    return {
      ...setup, workspace: { kind: this.#team ? "team" as const : "solo" as const, name: "Team" },
      services: [...setup.services ?? [], ...deviceServices(host, { name, form: "computer", called: name })],
    };
  }
}

export function identityOf(device: Device): Promise<IdentityReads> {
  const reads = Promise.withResolvers<IdentityReads>();
  const stop = device.orbit.me.items(identityReads, ([item]) => { if (item?.code) reads.resolve(item.code); });
  return device.world.finish(reads.promise).finally(stop);
}

/** Somebody at a computer with keys of its own: the real identity and a signed log. */
export class SignedSeat {
  readonly world: SigningWorld;
  readonly pocket: Pocket;
  readonly device: SignedDevice;
  readonly #modules: readonly Module[];
  identity!: IdentityReads;

  private constructor(world: SigningWorld, modules: readonly Module[], pocket: Pocket, team: boolean) {
    this.world = world;
    this.pocket = pocket;
    this.#modules = modules;
    this.device = new SignedDevice(world, modules, pocket, team);
  }
  static async at(world: SigningWorld, name: string, modules: readonly Module[], team = true): Promise<SignedSeat> {
    const secrets = projection(), host = await deviceOf(secrets, async () => {}), { id: person } = await personOf(secrets, name, "en");
    return new SignedSeat(world, modules, { name, secrets, host, person }, team).#open();
  }
  async #open(): Promise<this> {
    await this.device.open();
    this.identity = await identityOf(this.device);
    await this.still();
    return this;
  }
  /** The same computer after its vault has become a team. What was written there alone is unsigned and says "me", as before the keys. */
  async inTeam(): Promise<SignedSeat> {
    await this.close();
    for (const [path, text] of this.files()) {
      const acts = actsIn(text);
      if (!acts.length) continue;
      this.device.disk.drop(path);
      this.device.disk.put(...unsigned(this, acts.map(act => ({ ...act, by: { ...act.by, person: "me" } }))));
    }
    const next = new SignedSeat(this.world, this.#modules, this.pocket, true);
    next.device.disk = this.device.disk;
    next.device.local = this.device.local;
    return next.#open();
  }

  get me() { return this.device.orbit.me; }
  get person(): string { return this.pocket.person; }
  still(): Promise<unknown> { return this.world.finish(this.device.orbit.still()); }
  close(): Promise<unknown> { return this.world.finish(this.device.close()); }
  async call<I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}): Promise<O> {
    const { out } = await this.world.finish(this.me.call(operation, input, operation.agent === "never" ? { press: this.device.orbit.press(), ...options } : options));
    await this.still();
    return out;
  }
  files(): File[] { return this.device.disk.names("log/").flatMap(path => { const text = this.device.disk.peek(path); return text === undefined ? [] : [[path, text] as const]; }); }
  async receive(...files: readonly File[]): Promise<void> {
    for (const [path, text] of files) if (this.device.disk.peek(path) !== text) this.device.disk.put(path, text);
    await this.still();
  }
}

export async function sync(...seats: readonly SignedSeat[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    const all = new Map(seats.flatMap(seat => seat.files()));
    for (const seat of seats) await seat.receive(...all);
  }
}
/** Everybody confirms the computers of everybody else. */
export async function join(...seats: readonly SignedSeat[]): Promise<void> {
  await sync(...seats);
  for (const one of seats) for (const other of seats) if (one !== other) await one.call(trustDevice, { key: other.pocket.host.key!, person: other.person });
  await sync(...seats);
}

/** A file without a signature in the log folder of somebody, as anybody can put it there who can write to the vault. */
export function unsigned({ pocket: { host } }: SignedSeat, acts: readonly Act[]): File {
  const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n", body = lines + JSON.stringify({ seal: "", of: acts.length, sum: sha20(lines) }) + "\n";
  return [`log/${host.id}/${acts[0]!.act.split(".")[0]}-${acts[0]!.n}-${acts.at(-1)!.n}.${sha20(body)}.jsonl`, body];
}
/** A file with an act that says it is of `seat`, though nobody at that computer has written it. */
export const forged = (seat: SignedSeat, writer: string, op: string, change: Change): File => unsigned(seat, [{
  v: 1, act: `${writer}.1`, n: 1, at: new Date(seat.world.now).toISOString(), by: { person: seat.person }, device: seat.pocket.host.id, via: "window", op, do: [change],
}]);
