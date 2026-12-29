import { offer, Orbit, type Gesture, type Provider } from "../../../src/kernel/index.ts";
import { net, processes, secrets, type Processes, type Secrets } from "../../../src/contracts/services.ts";
import { oldSecret } from "../../../src/contracts/transfer.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { authModule } from "../../../src/contracts/auth.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { forgeModule, gitHubEntry, readGitHub, type Entry } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { FakeGitHub, repo } from "./fake-github.ts";

export const forgeModules = [
  ...taskModules,
  { of: authModule, load: () => import("../../../src/modules/auth/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
];

export async function seedProject({ world, orbit }: Device, name: string) {
  return asMaintainer(orbit, async () => (await world.finish(orbit.me.call(createProject, { name, repositories: [repo] }))).out.project);
}

export async function asMaintainer<T>(orbit: Orbit, seed: () => Promise<T>): Promise<T> {
  if (orbit.me.workspace.kind === "solo") return seed();
  const role = orbit.me.role();
  orbit.setRole("maintainer");
  try {
    return await seed();
  } finally {
    orbit.setRole(role);
  }
}

export async function start(options: { team?: boolean; processes?: Provider<Processes>; old?: (key: string) => Promise<string | null>; ephemeral?: boolean } = {}) {
  const world = new World(), modules = forgeModules;
  const device = new Device(world, modules, "ada");
  const fake = new FakeGitHub(), raw = new Map<string, string>();
  const vault: Secrets = {
    get: async key => raw.get(key),
    set: async (key, value) => { if (value === null) raw.delete(key); else raw.set(key, value); },
  };
  const begin = async () => {
    device.orbit = await world.finish(Orbit.open(device.host(), modules, {
      ...device.setup(), ...(options.team && { workspace: { kind: "team" as const, name: "Team" } }),
      services: [offer(net, fake.controller.service), ...options.ephemeral ? [] : [offer(secrets, vault)],
        ...options.processes ? [offer<Processes>(processes, options.processes)] : [], ...options.old ? [offer(oldSecret, { get: options.old })] : []],
    }));
    await world.finish(device.orbit.caughtUp());
  };
  await begin();
  const me = () => device.orbit.me;
  const project = await seedProject(device, "Tools");
  async function entryOf() {
    let load: (() => Promise<Entry>) | undefined;
    const stop = me().items(gitHubEntry, items => { load = items[0]?.load; });
    await world.run();
    stop();
    return world.finish(load!());
  }
  const entry = await entryOf();
  const change = (token: string | null, press: Gesture = device.orbit.press()) => entry.change(token, me(), press).then(result => "login" in result ? result.login : result.problem);
  const read = async (name = repo) => (await world.finish(me().call(readGitHub, { repository: name, mode: "refresh" }))).out;
  return { entry, entryOf, device, world, me, fake, raw, vault, change, project, begin, read };
}
