import { strict as assert } from "node:assert";
import { test } from "node:test";
import { phone } from "../../../src/platform/host/disk.ts";

test("a phone only publishes by rename and never claims to have flushed a file", { tags: ["host.atomic-write"] }, async () => {
  const dirs = new Set<string>(), files = new Map<string, string>();
  let refuse = false;
  const disk = phone({
    async stat(name) {
      if (!dirs.has(name) && !files.has(name)) return null;
      return { type: dirs.has(name) ? "folder" : "file", size: files.get(name)?.length ?? 0, mtime: 9, ctime: 2 };
    },
    async list(dir) {
      const within = (path: string) => path.slice(0, path.lastIndexOf("/")) === dir;
      return { files: [...files.keys()].filter(within), folders: [...dirs].filter(within) };
    },
    async mkdir(dir) { dirs.add(dir); },
    async write(path, text) { assert.match(path, /^Orbit\/log\/me\/\..+\.part$/); files.set(path, text); },
    async read(path) { return files.get(path)!; },
    async rename(from, to) {
      if (refuse) throw new Error("ENOSPC");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    async remove(path) { files.delete(path); },
  });
  const path = "log/me/a.jsonl";
  assert.equal(disk.keeps, "app");
  await disk.write(path, "old");
  refuse = true;
  await assert.rejects(disk.write(path, "new"), /ENOSPC/);
  assert.equal(await disk.read(path), "old");
  assert.deepEqual([...files.keys()], ["Orbit/" + path]);
  assert.deepEqual(await disk.list("log"), [{ path, bytes: 3, changed: 9 }]);
  await assert.rejects(disk.write("../outside", "new"));
});
