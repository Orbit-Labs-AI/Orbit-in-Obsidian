import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Refusal } from "../../src/kernel/index.ts";
import { desktopExportFiles, resolveRealPath } from "../../src/platform/desktop/export-files.ts";
import { checkPrivateExportPlace, exportFolder, exportName, relativeInVault, saveVaultExport } from "../../src/platform/export-files.ts";

describe("export file names", () => {
  it("keeps CJK titles, replaces forbidden characters and trims trailing dots", { tags: ["export.word", "export.pdf-batch"] }, () => {
    assert.equal(exportName("中文笔记", "pdf"), "中文笔记.pdf");
    assert.equal(exportName("项目汇报：第一章?", "docx"), "项目汇报：第一章.docx");
    assert.equal(exportName("  中文 笔记.  ", "pdf"), "中文 笔记.pdf");
    assert.equal(exportName("报告/初稿. ", "pdf"), "报告 初稿.pdf");
    assert.equal(exportName("CON 报告", "pdf"), "CON 报告.pdf");
  });

  it("escapes Windows-reserved stems with an extension, suffix or superscript digit", { tags: ["export.word", "export.pdf-batch"] }, () => {
    assert.equal(exportName("nul.txt", "docx"), "_nul.txt.docx");
    assert.equal(exportName("COM1", "pdf"), "_COM1.pdf");
    assert.equal(exportName("LPT9.report", "docx"), "_LPT9.report.docx");
    assert.equal(exportName("CON .pdf", "pdf"), "_CON .pdf");
    assert.equal(exportName("COM¹", "pdf"), "_COM¹.pdf");
    assert.equal(exportName("console", "pdf"), "console.pdf");
    assert.equal(exportName("COM10", "pdf"), "COM10.pdf");
  });

  it("adds the duplicate suffix before the extension among CJK, case-twin and remembered names", { tags: ["export.pdf-batch"] }, () => {
    const folder = exportFolder("/out", ["我的笔记.pdf", "Report.PDF"], (dir, name) => dir + "/" + name);
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 2.pdf");
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 3.pdf");
    assert.equal(folder.reserve("report", "pdf"), "/out/report 2.pdf");
    assert.equal(folder.reserve("新报告.PDF", "pdf"), "/out/新报告.PDF");
    assert.equal(folder.reserve("新报告", "pdf"), "/out/新报告 2.pdf");
    folder.remember("/out/我的笔记 4.pdf");
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 5.pdf");
  });

  it("returns null on a cancelled save or folder dialog and reserves duplicates from the folder on disk", { tags: ["export.pdf-batch"] }, async () => {
    let save: { canceled: boolean; filePath?: string } = { canceled: true };
    let open: { canceled: boolean; filePaths?: string[] } = { canceled: true };
    const dialog = { showSaveDialog: async () => save, showOpenDialog: async () => open };
    const electron = { remote: { getCurrentWindow: () => ({}), dialog } };
    const desktop = desktopExportFiles(async () => electron as unknown as typeof import("electron"));
    const dir = await mkdtemp(join(tmpdir(), "orbit-export-names-"));
    try {
      assert.equal(await desktop.pickSavePath("中文笔记", dir, "pdf"), null);
      save = { canceled: false };
      assert.equal(await desktop.pickSavePath("中文笔记", dir, "pdf"), null);
      save = { canceled: false, filePath: join(dir, "我的笔记") };
      assert.equal(await desktop.pickSavePath("我的笔记", dir, "pdf"), join(dir, "我的笔记.pdf"));
      assert.equal(await desktop.pickFolder(dir), null);
      open = { canceled: false, filePaths: [] };
      assert.equal(await desktop.pickFolder(dir), null);
      open = { canceled: false, filePaths: [dir] };
      assert.equal(await desktop.pickFolder(dir), dir);
      await writeFile(join(dir, "我的笔记.pdf"), "old");
      const folder = await desktop.folder(dir);
      assert.equal(folder.reserve("我的笔记", "pdf"), join(dir, "我的笔记 2.pdf"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("private export destination checks", () => {
  const isShared = (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.code, "shared-destination");
    assert.match(error.says.en, /shared or backed up/i);
    assert.match(error.says.zh, /共享的或会被备份/);
    return true;
  };

  it("compares real disk places, symlinks, dangling links, vault root and neighbour folders", async t => {
    const outer = await mkdtemp(join(tmpdir(), "orbit-private-place-"));
    t.after(() => rm(outer, { recursive: true, force: true }));
    const vault = join(outer, "Vault");
    const shared = join(vault, "Shared");
    const priv = join(vault, "Private");
    const zhPriv = join(vault, "私有");
    const outside = join(outer, "Outside");
    const neighbour = join(outer, "Vault-backup");
    await Promise.all([
      mkdir(shared, { recursive: true }),
      mkdir(priv, { recursive: true }),
      mkdir(zhPriv, { recursive: true }),
      mkdir(outside, { recursive: true }),
      mkdir(neighbour, { recursive: true }),
    ]);
    const linkToShared = join(outside, "link-shared");
    const linkToVault = join(outside, "link-vault");
    const linkToPrivate = join(outside, "link-private");
    const escapeInsidePrivate = join(priv, "escape");
    const danglingToShared = join(outside, "dangling.pdf");
    await Promise.all([
      symlink(shared, linkToShared),
      symlink(vault, linkToVault),
      symlink(priv, linkToPrivate),
      symlink(shared, escapeInsidePrivate),
      symlink(join(shared, "future.pdf"), danglingToShared),
    ]);

    const desktop = desktopExportFiles(async () => ({}) as unknown as typeof import("electron"), vault);
    assert.ok(desktop.checkPrivatePlace);

    for (const [target, kind] of [
      [join(shared, "a.docx"), "file"],
      [shared, "folder"],
      [vault, "folder"],
      [join(vault, "note.pdf"), "file"],
      [join(vault, "Private"), "file"],
      [join(vault, "Private.docx"), "file"],
      [join(linkToShared, "a.pdf"), "file"],
      [linkToShared, "folder"],
      [join(linkToVault, "Shared", "new-sub", "a.zip"), "file"],
      [linkToVault, "folder"],
      [join(escapeInsidePrivate, "a.docx"), "file"],
      [danglingToShared, "file"],
      [join(priv, "..", "Shared", "a.pdf"), "file"],
    ] as const) {
      await assert.rejects(desktop.checkPrivatePlace(target, kind), isShared, "expected refusal for " + kind + " " + target);
    }

    for (const [target, kind] of [
      [join(priv, "a.docx"), "file"],
      [priv, "folder"],
      [join(zhPriv, "sub", "a.pdf"), "file"],
      [join(linkToPrivate, "a.docx"), "file"],
      [join(outside, "a.docx"), "file"],
      [outside, "folder"],
      [join(neighbour, "Shared", "a.docx"), "file"],
      [neighbour, "folder"],
    ] as const) {
      await desktop.checkPrivatePlace(target, kind);
    }

    assert.equal(await resolveRealPath(danglingToShared), join(await resolveRealPath(shared), "future.pdf"));
  });

  it("handles macOS case and Unicode accents, Windows drive letters, backslashes, UNC and extended prefixes, and phone vault paths", async () => {
    await assert.rejects(
      checkPrivateExportPlace("/Users/ada/cafe\u0301 vault/Shared/note.pdf", {
        privateCopy: true, kind: "file", vaultRoot: "/Users/Ada/Caf\u00e9 Vault", platform: "darwin",
      }),
      isShared,
    );
    await checkPrivateExportPlace("/Users/ada/cafe\u0301 vault/Private/note.pdf", {
      privateCopy: true, kind: "file", vaultRoot: "/Users/Ada/Caf\u00e9 Vault", platform: "darwin",
    });
    await checkPrivateExportPlace("/Users/ada/cafe\u0301 vault-copy/Shared/note.pdf", {
      privateCopy: true, kind: "file", vaultRoot: "/Users/Ada/Caf\u00e9 Vault", platform: "darwin",
    });

    await assert.rejects(
      checkPrivateExportPlace("c:/users/ada/vault\\Shared\\note.docx", {
        privateCopy: true, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
      }),
      isShared,
    );
    await assert.rejects(
      checkPrivateExportPlace("\\\\?\\C:\\Users\\Ada\\Vault\\Shared", {
        privateCopy: true, kind: "folder", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
      }),
      isShared,
    );
    await assert.rejects(
      checkPrivateExportPlace("C:\\Users\\Ada\\Vault\\Private\\..\\Shared\\note.pdf", {
        privateCopy: true, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
      }),
      isShared,
    );
    await assert.rejects(
      checkPrivateExportPlace("\\\\?\\UNC\\server\\share\\vault\\Shared\\out.zip", {
        privateCopy: true, kind: "file", vaultRoot: "\\\\Server\\Share\\Vault", platform: "win32",
      }),
      isShared,
    );
    await checkPrivateExportPlace("C:\\Users\\Ada\\Vault\\Private\\note.docx", {
      privateCopy: true, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
    });
    await checkPrivateExportPlace("D:\\Users\\Ada\\Vault\\Shared\\note.docx", {
      privateCopy: true, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
    });
    await checkPrivateExportPlace("C:\\Users\\Ada\\Vault-copy\\Shared\\note.docx", {
      privateCopy: true, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
    });
    await checkPrivateExportPlace("C:\\Users\\Ada\\Vault\\Shared\\note.docx", {
      privateCopy: false, kind: "file", vaultRoot: "C:\\Users\\Ada\\Vault", platform: "win32",
    });
    assert.equal(relativeInVault("C:\\Vault-copy\\a.pdf", "C:\\Vault", "win32"), null);
    assert.equal(relativeInVault("c:/vault/Shared/a.pdf", "C:\\Vault", "win32"), "Shared/a.pdf");

    const written: string[] = [];
    const vault = {
      adapter: { list: async () => ({ files: [], folders: [] }), exists: async () => false },
      createBinary: async (p: string) => { written.push(p); },
      createFolder: async () => {},
    };
    await assert.rejects(
      saveVaultExport(vault, "Secret", "docx", new Uint8Array([1]), "Private/../Shared", undefined, undefined, true),
      isShared,
    );
    assert.deepEqual(written, []);
  });
});
