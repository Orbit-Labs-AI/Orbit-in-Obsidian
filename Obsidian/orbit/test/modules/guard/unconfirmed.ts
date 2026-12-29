import { importProtected } from "../../../src/contracts/guard-team.ts";
import type { Orbit } from "../../../src/kernel/index.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import type { World } from "../../kit/world/world.ts";

export async function unconfirmedList(world: World, orbit: Orbit) {
  const role = orbit.me.role();
  orbit.setRole("maintainer");
  try {
    await world.finish(orbit.me.call(importProtected.team, {
      key: GUARD_PROTECTED_KEY,
      record: {
        from: "orbit-sync",
        edition: "team",
        place: "Tools/obsidian/protection.json",
        values: { paths: [], allow: [], topLevel: false, gitHook: false, unproven: true },
      },
    }, { press: orbit.press() }));
  } finally {
    orbit.setRole(role);
  }
  await world.finish(orbit.still());
}
