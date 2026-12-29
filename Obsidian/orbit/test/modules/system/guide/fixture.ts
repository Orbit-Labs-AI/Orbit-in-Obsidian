import { modules } from "../../../../src/modules/index.ts";
import type { Setup } from "../../../../src/kernel/index.ts";
import { Device, World } from "../../../kit/world/world.ts";

export type Workspace = Setup["workspace"];
export const solo: Workspace = { kind: "solo", name: "" }, team: Workspace = { kind: "team", name: "Birds" };

/** The whole product without a window, alone or in a team, on one device that can be cut off and opened again. */
export class GuideDevice extends Device {
  workspace: Workspace;
  constructor(world: World, workspace: Workspace) { super(world, modules); this.workspace = workspace; }
  override setup(): Setup { return { ...super.setup(), workspace: this.workspace }; }
}

export async function guideDevice(workspace: Workspace) {
  const world = new World(), device = new GuideDevice(world, workspace), orbit = await device.open();
  return { world, device, orbit };
}
