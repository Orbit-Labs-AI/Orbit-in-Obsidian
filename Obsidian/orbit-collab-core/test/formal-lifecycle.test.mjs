import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { forAll, runStateMachine } from "../../orbit-core/test/helpers/model-check.mjs";

const require = createRequire(import.meta.url);
const RG = require("../reference-providers.js");
const R = require("../lifecycle-service.js");

const SPEC = R.parseDeclarations(JSON.stringify({
  version: 1,
  registries: [{ id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" }],
})).registries[0];

const doc = (path, state = "live", extra = {}) => ({ path, state, ...extra });
const taskRec = (id, extra = {}) => ({ kind: "task", id, category: "tasks", title: id, ...extra });
const rowOf = (path, notes = []) => ({
  path,
  sha256: "00",
  bytes: 16,
  kind: "original",
  original_names: [path.split("/").at(-1)],
  source: "formal",
  registered: "2026-12-01",
  tags: [],
  related_notes: [...notes],
});

describe("formal verification (c): document lifecycle & attachment manifest state machine", () => {
  it("preserves archive-chain, shared-doc preservation, and zero-dangling invariants across randomized document graphs", async () => {
    await forAll({
      name: "lifecycle-reference-graph",
      trials: 120,
      gen: rng => {
        const docCount = rng.int(2, 6);
        const docPaths = Array.from({ length: docCount }, (_, i) => `Notes/doc-${i}.md`);
        const documents = docPaths.map(p => doc(p, rng.bool(0.85) ? "live" : "archived"));
        const livePaths = documents.filter(d => d.state === "live").map(d => d.path);
        const taskCount = rng.int(2, 10);
        const records = [];
        for (let i = 0; i < taskCount; i++) {
          const refs = [];
          const refCount = rng.int(1, Math.min(3, docPaths.length));
          for (let j = 0; j < refCount; j++) {
            const p = rng.pick(docPaths);
            if (!refs.includes(p)) refs.push(p);
          }
          records.push(taskRec(`t${i}`, { refs }));
        }
        for (let i = 1; i < records.length; i++) {
          if (rng.bool(0.35)) {
            const parent = records[rng.int(0, i - 1)];
            parent.chain = [...(parent.chain || []), RG.keyOf("task", records[i].id)];
          }
        }
        const uses = [];
        const attPaths = Array.from({ length: rng.int(1, 4) }, (_, i) => `Attachments/a-${i}.png`);
        for (const p of docPaths) {
          if (rng.bool(0.6)) uses.push({ from: p, to: rng.pick(attPaths) });
        }
        const targetPaths = livePaths.length ? [rng.pick(livePaths)] : [];
        return { documents, records, uses, targetPaths };
      },
      check: ({ documents, records, uses, targetPaths }) => {
        const graph = RG.buildGraph({ documents, records, uses });
        const planned = RG.plan(graph, { paths: targetPaths });
        const plannedKeys = new Set(planned.items.map(i => i.key));
        const sharedKeys = new Set(planned.shared.map(s => s.key));
        for (const key of plannedKeys) {
          assert.equal(sharedKeys.has(key), false, `${key} cannot be both collected and shared`);
        }
        const removedSet = new Set(targetPaths.map(RG.pathKey));
        for (const item of planned.shared) {
          assert.ok(item.before > item.after && item.after >= 1, `shared item must retain >=1 live doc: ${JSON.stringify(item)}`);
        }
        for (const att of planned.attachments.collected) {
          const remainingUsers = uses.filter(u => u.to === att.path && !removedSet.has(RG.pathKey(u.from)) && documents.find(d => d.path === u.from)?.state === "live");
          assert.equal(remainingUsers.length, 0, `collected attachment ${att.path} still has live users`);
        }
        for (const att of planned.attachments.shared) {
          assert.ok(att.after >= 1, `shared attachment ${att.path} must keep >=1 live user`);
        }
        const keptPlan = RG.plan(graph, {
          paths: targetPaths,
          choices: new Map(planned.items.map(i => [i.key, "keep"])),
        });
        for (const item of keptPlan.items) {
          assert.equal(item.choice, "keep");
        }
      },
    });
  });

  it("maintains attachment manifest invariants across randomized create, rename, archive, restore and delete sequences", async () => {
    await runStateMachine({
      name: "attachment-manifest-fsm",
      trials: 25,
      steps: 25,
      setup: async () => {
        const disk = new Set(["Notes/a.md", "Notes/b.md", "Attachments/x.png", "Attachments/y.png"]);
        const manifest = {
          version: 1,
          assets: [
            rowOf("Attachments/x.png", ["Notes/a.md"]),
            rowOf("Attachments/y.png", ["Notes/a.md", "Notes/b.md"]),
          ],
        };
        return { disk, manifest, moves: [], deleted: new Set(), seq: 1 };
      },
      generateCommand: (rng, env) => {
        const op = rng.weighted([[3, "renameAsset"], [3, "renameNote"], [2, "archiveAsset"], [2, "restoreAsset"], [1, "deleteAsset"]]);
        const liveAssets = [...env.disk].filter(p => p.startsWith("Attachments/"));
        const archivedAssets = [...env.disk].filter(p => p.startsWith("Archive/") && p.endsWith(".png"));
        const liveNotes = [...env.disk].filter(p => p.startsWith("Notes/") && p.endsWith(".md"));
        if (op === "renameAsset" && liveAssets.length) return { op, from: rng.pick(liveAssets), to: `Attachments/r-${env.seq++}.png` };
        if (op === "renameNote" && liveNotes.length) return { op, from: rng.pick(liveNotes), to: `Notes/n-${env.seq++}.md` };
        if (op === "archiveAsset" && liveAssets.length) {
          const from = rng.pick(liveAssets);
          return { op, from, to: `Archive/2026-12-04-b${env.seq++}/${from}` };
        }
        if (op === "restoreAsset" && archivedAssets.length) {
          const from = rng.pick(archivedAssets);
          const idx = from.indexOf("/Attachments/");
          if (idx === -1) return null;
          const to = from.slice(idx + 1);
          if (env.disk.has(to)) return null;
          return { op, from, to };
        }
        if (op === "deleteAsset" && liveAssets.length > 1) return { op, target: rng.pick(liveAssets) };
        return null;
      },
      execute: async (env, cmd) => {
        if (cmd.op === "renameAsset" || cmd.op === "archiveAsset" || cmd.op === "restoreAsset") {
          env.disk.delete(cmd.from);
          env.disk.add(cmd.to);
          env.moves.push({ from: cmd.from, to: cmd.to, at: `2026-12-04T00:00:${String(env.seq % 60).padStart(2, "0")}.000Z` });
        } else if (cmd.op === "renameNote") {
          env.disk.delete(cmd.from);
          env.disk.add(cmd.to);
          env.moves.push({ from: cmd.from, to: cmd.to, at: `2026-12-04T00:00:${String(env.seq % 60).padStart(2, "0")}.000Z` });
        } else if (cmd.op === "deleteAsset") {
          env.disk.delete(cmd.target);
          env.deleted.add(cmd.target);
        }
        const forward = R.forwarder(env.moves);
        const facts = {
          exists: p => env.disk.has(p),
          size: p => (env.disk.has(p) ? 16 : null),
          forward,
          noteForward: forward,
          removed: p => env.deleted.has(p),
          counted: note => R.countedNote(note, SPEC, { exists: p => env.disk.has(p) }),
          parsed: new Map(),
        };
        const planned = R.planRegistry(env.manifest, SPEC, facts);
        if (planned.changed && planned.manifest) env.manifest = planned.manifest;
      },
      checkInvariant: async env => {
        const seen = new Set();
        for (const asset of env.manifest.assets) {
          const key = asset.path.toLowerCase();
          assert.equal(seen.has(key), false, `duplicate manifest entry ${asset.path}`);
          seen.add(key);
          assert.equal(env.deleted.has(asset.path), false, `deleted asset ${asset.path} remained in manifest`);
          const noteSet = new Set(asset.related_notes);
          assert.equal(noteSet.size, asset.related_notes.length, `duplicate related_notes on ${asset.path}`);
        }
        const serialized = R.serialize(env.manifest);
        const parsed = JSON.parse(serialized);
        assert.ok(parsed && Array.isArray(parsed.assets));
        assert.deepEqual(parsed.assets, env.manifest.assets);
      },
    });
  });

  it("resolves cyclic and multi-hop rename chains deterministically without infinite loops", async () => {
    await forAll({
      name: "forwarder-chain-termination",
      trials: 100,
      gen: rng => {
        const pool = ["Notes/a.md", "Notes/b.md", "Notes/c.md", "Notes/d.md"];
        const moves = [];
        const len = rng.int(1, 10);
        for (let i = 0; i < len; i++) {
          const from = rng.pick(pool);
          const to = rng.pick(pool.filter(p => p !== from));
          moves.push({ from, to, at: `2026-12-04T00:${String(i).padStart(2, "0")}:00.000Z` });
        }
        return { pool, moves };
      },
      check: ({ pool, moves }) => {
        const fwd = R.forwarder(moves);
        for (const p of pool) {
          const resolved = fwd(p);
          assert.ok(typeof resolved === "string");
        }
      },
    });
  });
});
