import { surroundings, type Surroundings } from "../../../../src/contracts/services.ts";
import { offer, type Module, type Orbit, type Setup } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { Device, World } from "../../../kit/world/world.ts";

export type Workspace = Setup["workspace"];
export const solo: Workspace = { kind: "solo", name: "" }, team: Workspace = { kind: "team", name: "Birds" };
interface More { readonly around?: () => Partial<Surroundings>; readonly modules?: readonly Module[]; readonly skip?: readonly string[]; readonly services?: (orbit: () => Orbit) => NonNullable<Setup["services"]> }

/** The whole product without a window, alone or in a team, on one device that can be cut off and opened again. */
export class GuideDevice extends Device {
  workspace: Workspace;
  readonly #more: More;
  constructor(world: World, workspace: Workspace, more: More = {}) {
    super(world, [...modules.filter(({ of }) => !more.skip?.includes(of.id)), ...more.modules ?? []]);
    this.workspace = workspace;
    this.#more = more;
  }
  override setup(): Setup {
    const setup = super.setup(), more = this.#more;
    const around = offer(surroundings, { form: "computer", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: null, ...more.around?.() });
    return { ...setup, workspace: this.workspace, services: [...setup.services ?? [], around, ...more.services?.(() => this.orbit) ?? []] };
  }
}

export async function guideDevice(workspace: Workspace, more?: More) {
  const world = new World(), device = new GuideDevice(world, workspace, more), orbit = await device.open();
  return { world, device, orbit };
}
