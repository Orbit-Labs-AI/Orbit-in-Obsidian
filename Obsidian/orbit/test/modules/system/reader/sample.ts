import { contract, implement, type Module } from "../../../../src/kernel/index.ts";
import { readerContract } from "../../../../src/contracts/system-reader.ts";
import { readerHandlers } from "../../../../src/modules/system/reader/index.ts";
import { guideUnpackCounts } from "../../../../src/ui/index.ts";

export const systemReaderSample = contract({
  id: "system",
  name: { zh: "诊断与维护", en: "Diagnostics and maintenance" },
  ...readerContract,
});

(globalThis as Record<string, unknown>).__orbitGuideUnpackCounts = guideUnpackCounts;

export const modules: readonly Module[] = [
  {
    of: systemReaderSample,
    load: async () => ({ default: implement(systemReaderSample, readerHandlers) }),
  },
];
