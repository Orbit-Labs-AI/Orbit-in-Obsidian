import { resolve } from "node:path";
import { buildWorkers } from "../../../scripts/build.ts";

export async function workerBundle() {
  const dir = resolve(import.meta.dirname, "../../..");
  const { sources, metafile, matchedShims } = await buildWorkers(dir, ["src/workers/alphaino.ts"]);
  const outputs = Object.values(metafile!.outputs);
  return {
    source: sources.alphaino!,
    imports: outputs.flatMap(file => file.imports),
    shipped: outputs.flatMap(file => Object.entries(file.inputs)).filter(([, { bytesInOutput }]) => bytesInOutput).map(([file]) => file),
    matchedShims,
  };
}
