import { test } from "node:test";
import assert from "node:assert/strict";
import { open, dataset } from "./adapter.ts";
import { Disk, turn } from "./disk.ts";

for (const size of (process.env.ORBIT_SIZE ? [Number(process.env.ORBIT_SIZE)] : [10_000])) {
  test("count work to change one visible task among " + size, async t => {
    const disk = new Disk(), local = new Disk(), { files, id } = await dataset(size, 500);
    disk.data = new Map(files);
    const cold = await open(20, { disk, local }, false);
    const initial = { files: files.length, bytes: disk.bytes, reads: disk.counts.read, readBytes: disk.counts.bytesRead };
    disk.reset();
    await cold.loadTasks();
    assert.equal(cold.tasks().length, size);
    const firstView = { reads: disk.counts.read, readBytes: disk.counts.bytesRead };
    await cold.save();
    await cold.close();
    disk.reset();
    local.reset();
    const d = await open(21, { disk, local }, false);
    await d.loadTasks();
    assert.equal(d.task(id(size))?.status, "open");
    const warm = { reads: disk.counts.read, listed: disk.counts.listed, localReads: local.counts.read, localBytes: local.counts.bytesRead };
    await d.start("tasks");
    const stop = new AbortController();
    let compared = 0, tested = 0, shown = 0;
    d.watch(() => { tested++; return true; }, rows => { shown = rows.length; }, stop.signal,
      (x, y) => { compared++; return x.title < y.title ? -1 : 1; });
    await d.still();
    const visits = d.observeReads();
    compared = tested = 0;
    disk.reset();
    local.reset();
    await d.edit(id(size), { status: "doing" });
    await d.receive();
    assert.equal(shown, 200);
    const edit = { tested, compared, readsOfRow: visits(), diskReads: disk.counts.read, logWrites: disk.counts.write,
      logBytes: disk.counts.bytesWritten, namesListed: disk.counts.listed };
    disk.reset();
    d.clock.advance(300_001);
    await turn();
    await d.still();
    const idle = { pageBytes: disk.counts.bytesWritten, checkpointBytes: local.counts.bytesWritten, checkpointWrites: local.counts.write };
    disk.reset();
    assert.equal((await d.history(id(size))).length, 2);
    const history = { filesRead: disk.counts.read, bytesRead: disk.counts.bytesRead };
    t.diagnostic(JSON.stringify({ size, initial, firstView, warm, edit, idle, history }));
    assert.ok(edit.readsOfRow < 100 && edit.compared < 100 && edit.tested < 100, JSON.stringify(edit));
    assert.ok(idle.checkpointBytes < 100_000, JSON.stringify(idle));
    stop.abort();
    await d.close();
  });
}
