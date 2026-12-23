import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const { replaceTeamFile } = createRequire(import.meta.url)("../team-file.js");
const FILE = "Tools/obsidian/plugins/alpha.json", TEXT = "{}\n";

test("a first team file whose text was refused is filled by the next attempt, and one that holds a text by then is left alone", async t => {
  const disk = createMemoryDisk(), adapter = createAdapter(disk);
  t.after(() => disk.end());
  disk.faults.fail("writeFile", { path: FILE, code: "EBUSY" });
  await assert.rejects(replaceTeamFile(adapter, FILE, null, TEXT), { code: "EBUSY" });
  await replaceTeamFile(adapter, FILE, null, TEXT);
  assert.equal(disk.text(FILE), TEXT);
  await assert.rejects(replaceTeamFile(adapter, FILE, null, "other"), { code: "NOT_READY" });
  assert.equal(disk.text(FILE), TEXT);
});

test("a first team file is finished by the next attempt wherever Obsidian ended between its steps", async () => {
  const create = at => at.source("orbit-collab-core/team-file.js").replaceTeamFile(createAdapter(at.disk, { clock: at.time }), FILE, null, TEXT);
  await everyCrash({
    start: () => createProgram({ files: {} }), stages: ["after"], run: create,
    check: async at => { if (at.disk.text(FILE) !== TEXT) await create(at); assert.equal(at.disk.text(FILE), TEXT); },
  });
});
