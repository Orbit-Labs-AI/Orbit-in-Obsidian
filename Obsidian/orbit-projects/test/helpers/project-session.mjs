import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createSandbox } from "../../../orbit-collab-core/test/load.cjs";
import { answer, openSession } from "./session-fixture.mjs";
export { answer, cardUrl, item, repo } from "./session-fixture.mjs";
import { createMockApp, installObsidianMock } from "./mock-env.mjs";

installObsidianMock();
const host = createRequire(import.meta.url)("obsidian");
const root = new URL("../../../", import.meta.url);

export function projectModules(overrides = {}) {
  const box = createSandbox(host, { overrides });
  return name => box.require(fileURLToPath(new URL((name.includes("/") ? name : "orbit-projects/src/" + name) + ".js", root)));
}

export const turn = () => new Promise(resolve => setImmediate(resolve));

export async function projectSession(t, request = () => answer([])) {
  const load = projectModules({ child_process: { execFile() { throw Object.assign(new Error(), { code: "ENOENT" }); } } });
  const h = await openSession({ app: createMockApp(), load, now: Date.now() }, request);
  t.after(async () => { await h.data.dispose(); h.plugin.onunload(); });
  return h;
}
