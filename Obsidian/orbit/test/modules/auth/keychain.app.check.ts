import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";

const key = sampleKeys.anthropic, other = "sk-ant-sample-0002-not-a-key", providers = new StandInProviders(), server = await providers.serve();
providers.accepted.add(other);
const session = await openOrbitApp({ name: "auth-keychain", deadlineMs: 150_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));

type Way = "connect" | "replace" | "remove" | "check" | "use" | "list";
const ask = (way: Way, given: object = {}) => hand.run(async (way, given) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, points = orbit.part("auth").of.points, press = () => orbit.press();
  const item = await new Promise<any>(done => { const stop = orbit.me.items(points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { done(items[0]); setTimeout(() => stop()); }); });
  const entry = await item.load(), call = async (id: string, input: object, more = {}) => (await orbit.me.call(orbit.named(id), input, more)).out;
  try {
    if (way === "connect" || way === "replace") return await entry[way](given, { caller: orbit.me, press: press() });
    if (way === "remove") { await call("auth.delete-account", given, { press: press() }); await orbit.still(); }
    if (way === "check") return await call("auth.check-account", given);
    return (await call("auth.list-accounts", {})).accounts;
  } catch (error: any) { return { refused: error.code, says: error.message }; }
}, way, given) as Promise<any>;
const begin = async () => {
  await hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
};
const secretsKept = () => hand.run(() => (window as any).app.secretStorage.listSecrets().filter((id: string) => id.startsWith("orbit-")).length);
async function found(folder: string, words: readonly string[]): Promise<string[]> {
  const all: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), bytes = await readFile(path).catch(() => Buffer.alloc(0));
    if (words.some(word => bytes.includes(word) || bytes.includes(Buffer.from(word, "utf16le")))) all.push(path.slice(session.root.length));
  }
  return all;
}

let account = "", failed = 0;
const steps: readonly (readonly [string, () => Promise<unknown>])[] = [
  ["the kernel runs and the providers stand on this machine", begin],
  ["a key that the provider refuses makes an account that says so", async () => {
    providers.accepted.delete(key);
    const { account: made, state, blocked } = await ask("connect", { provider: "anthropic", label: "Work key", key });
    account = made;
    assert.deepEqual([state, blocked.why, await secretsKept()], ["refused", "refused", 1]);
  }],
  ["another key works, and the keychain holds one", async () => {
    assert.deepEqual(await ask("replace", { account, key: other }), { account, state: "ready", blocked: null });
    assert.deepEqual([providers.asked.map(one => one.key), await secretsKept()], [[key, other], 1]);
  }],
  ["after a restart the account is there and the keychain still opens it", async () => {
    await session.relaunch();
    await begin();
    assert.deepEqual((await ask("list")).map((one: any) => [one.account, one.state]), [[account, "ready"]]);
    assert.deepEqual(await ask("check", { account }), { state: "ready", blocked: null });
    assert.deepEqual([providers.asked.at(-1)!.key, providers.asked.length], [other, 3]);
  }],
  ["neither key stands readable in the vault or in the profile", async () => {
    assert.ok((await found(session.root, ["Work key"])).length, "the search finds nothing at all, so it proves nothing");
    assert.deepEqual(await found(session.root, [key, other]), []);
  }],
  ["removing the account empties the keychain", async () => { assert.deepEqual([await ask("remove", { account }), await secretsKept()], [[], 0]); }],
];
try {
  await session.launch({ enableOrbit: true });
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); break; }
  }
  const errors = session.host.consoleErrors;
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  await server.close();
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
