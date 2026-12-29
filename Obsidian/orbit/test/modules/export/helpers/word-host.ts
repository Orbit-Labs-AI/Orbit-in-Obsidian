import type { WordHostAdapter } from "../../../../src/platform/word-adapter.ts";
import { saveVaultExport, type VaultTarget } from "../../../../src/platform/export-files.ts";
import { renderStillToWordBytes } from "../../../../src/workers/word/render.ts";

export function tinyPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x03,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe, 0x92, 0xef, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

export function createMockWordAdapter(options?: {
  isMobile?: boolean;
  assets?: Record<string, Uint8Array>;
  pictureToPng?: NonNullable<WordHostAdapter["pictureToPng"]>;
}) {
  const vaultWritten = new Map<string, Uint8Array>();
  const adapter: WordHostAdapter = {
    isMobile: Boolean(options?.isMobile),
    renderWord: (doc, availableFonts, paperSize) => renderStillToWordBytes(doc, availableFonts, paperSize),
    async readBinaryAsset(assetPath) {
      return options?.assets?.[assetPath] ?? null;
    },
    ...(options?.pictureToPng ? { pictureToPng: options.pictureToPng } : {}),
    async saveWordToVault(defaultName, bytes, folder, check, privateCopy) {
      const target: VaultTarget = {
        adapter: {
          list: async dir => {
            const prefix = !dir || dir === "/" ? "" : dir.replace(/\/+$/, "") + "/";
            return { files: [...vaultWritten.keys()].filter(p => p.startsWith(prefix)), folders: [] };
          },
          exists: async path => vaultWritten.has(path),
        },
        createBinary: async (path, data) => { vaultWritten.set(path, new Uint8Array(data)); },
        createFolder: async () => {},
      };
      return saveVaultExport(target, defaultName, "docx", bytes, folder, undefined, check, privateCopy);
    },
  };

  return { adapter, vaultWritten };
}
