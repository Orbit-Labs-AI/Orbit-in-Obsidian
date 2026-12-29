import { modules } from "../../../../src/modules/index.ts";
import type { Module, Orbit, Setup } from "../../../../src/kernel/index.ts";
import { Device, World } from "../../../kit/world/world.ts";

export type Workspace = Setup["workspace"];
export const solo: Workspace = { kind: "solo", name: "" }, team: Workspace = { kind: "team", name: "Birds" };
interface More { readonly modules?: readonly Module[]; readonly services?: (orbit: () => Orbit) => NonNullable<Setup["services"]> }

/** The whole product without a window, alone or in a team, on one device that can be cut off and opened again. */
export class GuideDevice extends Device {
  workspace: Workspace;
  readonly #services: More["services"];
  constructor(world: World, workspace: Workspace, more: More = {}) {
    super(world, [...modules, ...more.modules ?? []]);
    this.workspace = workspace;
    this.#services = more.services;
  }
  override setup(): Setup {
    const setup = super.setup();
    return { ...setup, workspace: this.workspace, services: [...setup.services ?? [], ...this.#services?.(() => this.orbit) ?? []] };
  }
}

export async function guideDevice(workspace: Workspace, more?: More) {
  const world = new World(), device = new GuideDevice(world, workspace, more), orbit = await device.open();
  return { world, device, orbit };
}
