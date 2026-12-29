import assert from "node:assert/strict";
import { test } from "node:test";
import { pagePrivacy } from "../../../src/contracts/document.ts";
import { pathPrivacy } from "../../../src/contracts/guard.ts";
import {
  createInPane, createSnapshot, deviceRules, importRules, inspectPath, listHistory, listPanes, markKind, moveDeviceRulesToVault,
  openAgent, openFiles, openFolderPicker, openHistory, panes, places, restoreSnapshot, scopePane, switchSection, toggleKindVisibility,
  togglePane, toggleUnified, undoDeviceChange, undoLastChange, updatePane, updateRules, vaultRules,
} from "../../../src/contracts/split.ts";
import { resolveConflict, undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { type Device, World } from "../../kit/world/world.ts";
import { openSplit } from "./kit.ts";

const seed = Number(process.env.SPLIT_SEED ?? 245017);
const team = { kind: "team", name: "Studio" } as const;
const pin = (path: string) => ({ path, icon: "folder" });
const rule = (pattern: string) => ({ pattern, target: "agent" as const, negated: false, foldersOnly: false });
type Client = Awaited<ReturnType<typeof openSplit>>;
const local = (d: Client) => [...d.orbit.me.all(deviceRules)][0];

for (const joining of [false, true]) test(`shuffled split operations: ${joining ? "solo then team" : "two people"}, seed ${seed}`,
  { tags: ["split.section-rules", "split.move-section", "split.section-history", "split.manage-panes"] }, async () => {
  const world = new World(seed), hub = new Hub(world), random = new World(seed);
  let connected = !joining, folder = "Reserved", ignored = "Excluded";
  const open = (person: string, device?: Device) => openSplit({
    person, world, withGuard: true, confirmedFolder: "", ...(device && { device }), workspace: connected ? team : { kind: "solo" },
    host: { async showExplorer() { return true; }, moveActiveFile: () => true },
    privacy: path => pagePrivacy(team, path, { privacy: p => pathPrivacy(p, { folder, ignored: p.split("/")[0] === ignored }) }),
  });
  const clients = [await open("ann")];
  if (connected) clients.push(await open("ben"));
  const lines = new Set<string>();
  const expected = new Map<Device, Map<string, string>>();
  const ledger = (d: Client) => {
    if (!expected.has(d.dev)) expected.set(d.dev, new Map());
    return expected.get(d.dev)!;
  };
  let step = 0;
  const verify = async (name: string) => {
    const label = `${seed}/${++step} ${name}`;
    await world.finish(Promise.all(clients.map(c => c.orbit.still())));
    const forbidden = new RegExp(`Private|私有|${folder}|${ignored}`);
    for (const d of clients) {
      const me = d.orbit.me;
      assert.deepEqual(d.orbit.problems.map(p => [p.where, String(p.error)]), [], label);
      for (const file of d.dev.disk.names("log/")) for (const line of d.dev.disk.peek(file)!.split("\n")) {
        if (!line || lines.has(line)) continue;
        lines.add(line);
        if (connected) assert.ok(!forbidden.test(line), label + " new shared bytes: " + line.match(/.{0,45}(?:Private|私有|Reserved|Excluded|Policy|Ignore).{0,45}/)?.[0]);
      }
      if (!connected) continue;
      const active = [...me.all(places)].filter(p => p.section || p.kind || p.file || p.$.open.length);
      for (const row of active) assert.match(row.path, /^split:[0-9a-z]{20}$/, label);
      const current = JSON.stringify([active, me.get(panes, "default"), me.get(vaultRules, "default")]);
      assert.ok(!forbidden.test(current), label + " active shared path: " + current.match(forbidden)?.[0]);
      const mine = local(d);
      for (const [path, value] of ledger(d)) {
        const message = label + " " + me.me + " lost " + path + " (" + value + ")";
        if (value === "pin") assert.ok(mine?.paneFolders.upper?.some(f => f.path === path), message);
        else if (value === "rule") assert.ok(mine?.patterns.some(r => r.pattern === path), message);
        else if (value === "exception") assert.ok(mine?.hiddenExceptions.includes(path), message);
        else assert.equal(value === "agent" ? mine?.places[path]?.section : mine?.places[path]?.kind, value, message);
      }
    }
  };
  const meet = async () => {
    if (clients.length === 2) for (const d of [...clients, ...clients]) await world.finish(hub.meet(d.dev, "git"));
    await verify("meet");
  };
  for (let round = 0; round < 2; round++) {
    if (round && !connected) {
      const first = clients[0]!;
      await world.finish(first.orbit.close());
      connected = true;
      clients[0] = await open("ann", first.dev);
      await verify("connect");
    }
    const jobs = ["section", "kind", "rules", "pin", "layout", "legacy", "promote", "rename", "policy", "snapshot", "undo", "local", "menu", "read"];
    if (clients.length === 2) jobs.push("rivals");
    while (jobs.length) {
      const job = jobs.splice(random.below(jobs.length), 1)[0]!;
      const d = random.pick(clients), call = d.orbit.me.call, keep = ledger(d);
      const id = job + round, mine = "Private/" + id, shared = "Shared/" + id, key = { key: "request-" + id };
      switch (job) {
        case "section":
          await world.finish(call(switchSection, { paths: [mine, shared], section: "agent" }, key));
          keep.set(mine, "agent");
          break;
        case "kind":
          await world.finish(call(markKind, { paths: [shared, mine], kind: "audit" }, key));
          keep.set(mine, "audit");
          break;
        case "rules": {
          const pattern = "/私有/" + id;
          await world.finish(call(updateRules, { scope: "vault", patterns: [rule(pattern), rule("/" + shared)],
            hiddenExceptions: ["audit:!" + mine, shared] }, key));
          if (connected) {
            keep.set(pattern, "rule");
            keep.set("audit:!" + mine, "exception");
          }
          break;
        }
        case "pin":
          await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [pin(mine), pin(shared)] }, key));
          for (const [path, kind] of keep) if (kind === "pin") keep.delete(path);
          keep.set(mine, "pin");
          break;
        case "layout": {
          const created = (await world.finish(call(updatePane, { action: "create", section: "human" }))).out.panes;
          const pane = created.at(-1)!.id;
          await verify("create");
          for (const action of ["reorder", "hide", "show", "set-catch-all", "remove"] as const) {
            await world.finish(call(updatePane, { action, pane, ...(action === "reorder" && { order: created.map(p => p.id).reverse() }) }));
            await verify(action);
          }
          break;
        }
        case "legacy":
          await world.finish(call(importRules, { scope: "vault", patterns: [rule("/" + mine), rule("/" + shared)] }));
          keep.set("/" + mine, "rule");
          break;
        case "promote":
          await world.finish(call(markKind, { paths: [mine, shared], kind: "record", scope: "device" }));
          keep.set(mine, "record");
          await verify("before promotion");
          await world.finish(call(moveDeviceRulesToVault, {}));
          for (const [path, kind] of keep) {
            if (!/^(Policy|Ignore)/.test(path) || path === folder || path === ignored) continue;
            assert.equal([...d.orbit.me.all(places)].find(row => row.file === path)?.kind, kind);
            keep.delete(path);
          }
          break;
        case "rename":
          await world.finish(call(markKind, { paths: [shared], kind: "audit" }));
          await verify("before move");
          d.emitFilesChanged({ moved: [{ from: shared, to: mine, folder: true, origin: { is: "other" } }], files: [] });
          await world.run(world.now + 500);
          keep.set(mine, "audit");
          break;
        case "policy": {
          const root = "Policy" + round, skip = "Ignore" + round;
          await world.finish(call(markKind, { paths: [root, skip], kind: "record" }));
          await meet();
          folder = root;
          ignored = skip;
          for (const c of clients) {
            c.policy();
            ledger(c).set(root, "record").set(skip, "record");
          }
          await world.run(world.now + 500);
          break;
        }
        case "snapshot": {
          const { snapshot } = (await world.finish(call(createSnapshot, { name: id }))).out;
          await world.finish(call(switchSection, { paths: [mine, shared], section: "agent" }));
          keep.set(mine, "agent");
          await verify("before restore");
          await world.finish(call(restoreSnapshot, { snapshot }));
          keep.delete(mine);
          assert.ok(!local(d)?.places[mine]);
          break;
        }
        case "undo": {
          const { act } = await world.finish(call(markKind, { paths: [shared + "-kernel"], kind: "audit" }));
          await verify("before kernel undo");
          await world.finish(call(undo, { act: act! }));
          await verify("after kernel undo");
          await world.run(world.now + 10);
          await world.finish(call(switchSection, { paths: [shared], section: "agent" }));
          await verify("before split undo");
          await world.finish(call(undoLastChange, {}));
          assert.equal((await world.finish(call(inspectPath, { path: shared }))).out.section, "human");
          break;
        }
        case "local":
          await world.finish(call(updateRules, { scope: "device", patterns: [...local(d)?.patterns ?? [], rule("/" + mine)] }));
          keep.set("/" + mine, "rule");
          await verify("device rule");
          await world.finish(call(undoDeviceChange, {}));
          keep.delete("/" + mine);
          break;
        case "rivals": {
          const [a, b] = clients;
          await world.finish(a!.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/First/" + id)] }));
          const { act } = await world.finish(b!.orbit.me.call(updateRules, { scope: "vault", patterns: [rule("/Second/" + id)] }));
          await meet();
          await world.finish(call(resolveConflict, { of: vaultRules.id, key: "default", field: "patterns", take: act! },
            { expect: d.orbit.me.get(vaultRules, "default")!.$.revision }));
          break;
        }
        case "menu":
          await world.finish(call(scopePane, { pane: "upper", folder: mine }));
          await world.finish(call(toggleKindVisibility, { pane: "upper", kind: "audit", folder: mine }));
          await world.finish(call(togglePane, { pane: "upper", collapsed: false }));
          await world.finish(call(toggleUnified, { unified: true }));
          await world.finish(call(openAgent, {}));
          await world.finish(call(openFiles, { pane: "middle" }));
          await world.finish(call(openFolderPicker, { path: mine }));
          await world.finish(call(createInPane, { kind: "note", folder: "Notes", name: id }));
          break;
        case "read":
          await world.finish(call(inspectPath, { path: mine }));
          await world.finish(call(listPanes, {}));
          await world.finish(call(listHistory, {}));
          await world.finish(call(openHistory, {}));
          break;
      }
      await verify(id);
      await meet();
    }
  }
  for (const d of clients) await world.finish(d.orbit.close());
});
