import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createDesktopPdfBackend } from "../../../src/platform/desktop/pdf-desktop.ts";
import { replaceFile, type FileSystem } from "../../../src/platform/desktop/replace-file.ts";

const NEW = new TextEncoder().encode("new export");

async function inFolder(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orbit-replace-"));
  try {
    await run(dir);
  } finally {
    await fs.chmod(dir, 0o700);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function fullDisk(): FileSystem {
  return {
    ...fs,
    async open(target, flags, mode) {
      const handle = await fs.open(target, flags, mode);
      return {
        async writeFile(bytes: Uint8Array) {
          await handle.writeFile(bytes.subarray(0, 3));
          throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
        },
        sync: () => handle.sync(),
        close: () => handle.close(),
      };
    },
  };
}

describe("writing an exported file", () => {
  it("keeps the file that was there when the disk is full, and leaves nothing else", async () => {
    await inFolder(async dir => {
      const target = path.join(dir, "report.docx");
      await fs.writeFile(target, "edited by hand");
      await assert.rejects(() => replaceFile(target, NEW, fullDisk()), /ENOSPC/);
      assert.equal(await fs.readFile(target, "utf8"), "edited by hand");
      assert.deepEqual(await fs.readdir(dir), ["report.docx"]);
    });
  });

  it("removes its temporary file when the last step fails", async () => {
    await inFolder(async dir => {
      const target = path.join(dir, "report.docx");
      await fs.writeFile(target, "old");
      const rename = async () => { throw Object.assign(new Error("EBUSY: file is open"), { code: "EBUSY" }); };
      await assert.rejects(() => replaceFile(target, NEW, { ...fs, rename }), /EBUSY/);
      assert.equal(await fs.readFile(target, "utf8"), "old");
      assert.deepEqual(await fs.readdir(dir), ["report.docx"]);
    });
  });

  it("is the same for PDF and Word: new file, replaced file, linked file", async () => {
    const write = createDesktopPdfBackend().writeFile;
    for (const extension of ["pdf", "docx"]) {
      await inFolder(async dir => {
        const target = path.join(dir, "report." + extension);
        await write(target, NEW);
        await write(target, new TextEncoder().encode("second"));
        assert.equal(await fs.readFile(target, "utf8"), "second");
        const link = path.join(dir, "link");
        await fs.symlink(target, link);
        await write(link, NEW);
        assert.equal(await fs.readFile(target, "utf8"), "new export");
        assert.ok((await fs.lstat(link)).isSymbolicLink());
        assert.deepEqual((await fs.readdir(dir)).sort(), ["link", "report." + extension]);
      });
    }
  });

  it("doesn't replace a file that is write-protected, and keeps the rights of one that isn't", async () => {
    await inFolder(async dir => {
      const target = path.join(dir, "report.docx");
      await fs.writeFile(target, "old");
      await fs.chmod(target, 0o440);
      await assert.rejects(() => replaceFile(target, NEW), /EACCES/);
      assert.equal(await fs.readFile(target, "utf8"), "old");
      await fs.chmod(target, 0o600);
      await replaceFile(target, NEW);
      assert.equal((await fs.stat(target)).mode & 0o777, 0o600);
    });
  });

  it("never lets cleanup unlink or close failures hide the original write or open error", async () => {
    await inFolder(async dir => {
      const target = path.join(dir, "report.docx");
      const openFails: FileSystem = {
        ...fs,
        open: async () => { throw Object.assign(new Error("EROFS: read-only file system"), { code: "EROFS" }); },
        unlink: async () => { throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" }); },
      };
      await assert.rejects(() => replaceFile(target, NEW, openFails), /EROFS/);

      const writeAndCloseFail: FileSystem = {
        ...fs,
        async open(temp, flags, mode) {
          const handle = await fs.open(temp, flags, mode);
          return {
            writeFile: async () => { throw Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" }); },
            sync: () => handle.sync(),
            close: async () => {
              await handle.close();
              throw Object.assign(new Error("EIO: close failed"), { code: "EIO" });
            },
          };
        },
        unlink: async () => { throw Object.assign(new Error("EPERM: unlink failed"), { code: "EPERM" }); },
      };
      await assert.rejects(() => replaceFile(target, NEW, writeAndCloseFail), /ENOSPC/);
    });
  });
});
