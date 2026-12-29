import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectShots, parseGateOutLine } from "./shots.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

test("shots: parseGateOutLine reads the pair, side and directory of a returned gate output line", () => {
  const line = "gate: returned 2 files ORBIT_GATE_OUT: /tmp/gate/gate-out/abc123/here";
  assert.deepEqual(parseGateOutLine(line), { dir: "/tmp/gate/gate-out/abc123/here", pair: "abc123", side: "here" });
  assert.equal(parseGateOutLine("gate: returned nothing"), null);
  assert.equal(parseGateOutLine("gate: returned 1 file ORBIT_GATE_OUT: /tmp/other/here"), null);
});

test("shots: collectShots copies validated PNGs from each side directory and keeps names unique", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-shots-"));
  try {
    const here = join(dir, "here");
    const mini = join(dir, "mini");
    await mkdir(here, { recursive: true });
    await mkdir(mini, { recursive: true });
    await writeFile(join(here, "paragraphs-after-here.png"), PNG);
    await writeFile(join(mini, "paragraphs-after-mini.png"), PNG);
    const target = join(dir, "shots");
    const saved = await collectShots(
      { here, mini },
      [
        { side: "here", shots: ["paragraphs-after-here.png"] },
        { side: "mini", shots: ["paragraphs-after-mini.png"] },
      ],
      target
    );
    assert.deepEqual(saved.map(file => file.slice(target.length + 1)), ["paragraphs-after-here.png", "paragraphs-after-mini.png"]);
    assert.deepEqual(await readFile(join(target, "paragraphs-after-here.png")), PNG);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("shots: a missing side directory, a null report or a missing shot is skipped while the finished side still copies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-shots-"));
  try {
    const here = join(dir, "here");
    await mkdir(here, { recursive: true });
    await writeFile(join(here, "paragraphs-after-here.png"), PNG);
    const target = join(dir, "shots");
    const saved = await collectShots(
      { here },
      [
        null,
        { side: "mini", shots: ["paragraphs-after-mini.png"] },
        { side: "here", shots: ["paragraphs-after-here.png", "missing.png"] },
      ],
      target
    );
    assert.deepEqual(saved.map(file => file.slice(target.length + 1)), ["paragraphs-after-here.png"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("shots: collectShots refuses invalid names and non-PNG bytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-shots-"));
  try {
    const here = join(dir, "here");
    await mkdir(here, { recursive: true });
    await writeFile(join(here, "bad name.png"), PNG);
    await writeFile(join(here, "not-a-png.png"), "not a png");
    const target = join(dir, "shots");
    await assert.rejects(collectShots({ here }, [{ side: "here", shots: ["bad name.png"] }], target), /Invalid shot name/);
    await assert.rejects(collectShots({ here }, [{ side: "here", shots: ["not-a-png.png"] }], target), /Invalid shot: not-a-png.png/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
