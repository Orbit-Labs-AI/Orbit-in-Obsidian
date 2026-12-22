import { createAdapter, parentOf } from "../../../orbit-testkit/adapter.mjs";
import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createFolderDisk, createMemoryDisk, openFolderDisk } from "../../../orbit-testkit/disk.mjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";
import { createComponentClasses } from "../../../orbit-testkit/obsidian/components.mjs";

export const { Component: FakeComponent } = createComponentClasses(createClock());

function countedAdapter(disk, reader) {
  const adapter = createAdapter(disk, { clock: disk.clock });
  const io = { exists: 0, list: 0, stat: 0, read: 0, write: 0, mkdir: 0, remove: 0, readBytes: 0, writeBytes: 0 };
  return {
    io,
    resetIo() { for (const key of Object.keys(io)) io[key] = 0; },
    async exists(path) { io.exists++; return disk.exists(path); },
    async stat(path) {
      io.stat++;
      try {
        const info = await reader.stat(disk.at(path));
        return { type: info.isDirectory() ? "folder" : "file", ctime: info.ctimeMs, mtime: info.mtimeMs, size: info.size };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return null;
      }
    },
    async list(path) {
      io.list++;
      const result = { files: [], folders: [] };
      if (!disk.exists(path)) return result;
      const prefix = path ? path.replace(/\/+$/, "") + "/" : "";
      for (const entry of await reader.readdir(disk.at(path), { withFileTypes: true })) {
        if (entry.isDirectory()) result.folders.push(prefix + entry.name);
        else if (entry.isFile()) result.files.push(prefix + entry.name);
      }
      return result;
    },
    async read(path) {
      io.read++;
      const text = await reader.readFile(disk.at(path), "utf8");
      io.readBytes += Buffer.byteLength(text);
      return text;
    },
    async write(path, value) {
      io.write++;
      const folder = parentOf(path);
      if (folder && !disk.exists(folder)) await adapter.mkdir(folder);
      io.writeBytes += Buffer.byteLength(value);
      await adapter.write(path, value);
    },
    async mkdir(path) { io.mkdir++; await adapter.mkdir(path); },
    async remove(path) { io.remove++; await adapter.remove(path); },
  };
}

export function createMemoryAdapter(initialFiles = {}, initialFolders = []) {
  const disk = createMemoryDisk(initialFiles, { platform: "linux", clock: createClock() });
  for (const folder of initialFolders) disk.outside.mkdir(folder);
  return countedAdapter(disk, { stat: disk.fs.statSync, readdir: disk.fs.readdirSync, readFile: disk.fs.readFileSync });
}

export function createInstrumentedDiskAdapter(baseDir) {
  const disk = openFolderDisk(baseDir, { clock: createClock(), now: null });
  return { ...countedAdapter(disk, disk.fs.promises), getBasePath: () => disk.base };
}

export function createFakeWorkspace(doc) {
  const { workspace } = createObsidian();
  workspace.containerEl = doc?.body || null;
  workspace.layoutReady = true;
  return workspace;
}

export function createObsidianStub() {
  return createObsidian().obsidian;
}

export async function withTempDir(prefix, fn) {
  const disk = createFolderDisk(null, {}, { prefix });
  try {
    return await fn(disk.base);
  } finally {
    disk.dispose();
  }
}
