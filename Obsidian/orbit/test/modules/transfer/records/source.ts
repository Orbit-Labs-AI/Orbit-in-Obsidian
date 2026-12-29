import type { ImportCount, ImportReport, RecordHost } from "../../../../src/contracts/old-records.ts";

interface Kit {
  listAvailableStores(): string[];
  readStore(name: string): { files: Map<string, Buffer> };
  readExpected(name: string): {
    edition: "team" | "personal";
    referenceClock: string;
    collections: { tasks: Record<string, any>[]; comments: Record<string, any>[] };
    expectedWarnings: { path: string; kind: string }[];
  };
}
const kit: Kit = await import(new URL("../../../../../orbit-testkit/old-stores/index.mjs", import.meta.url).href);
export const { readExpected, readStore, listAvailableStores } = kit;

export function oldStore(name: string) {
  const { files } = readStore(name), expected = readExpected(name), reads: string[] = [], counts: ImportCount[] = [], reports: ImportReport[] = [];
  const host: RecordHost = {
    workspace: expected.edition === "team" ? "team" : "solo", maintainer: true, now: () => Date.parse(expected.referenceClock), settled: async () => true,
    roster: [], person: login => login, file: path => files.has(path) ? `file:${path}` : null, moved: () => null,
    paths: () => files.keys(), read: async path => { reads.push(path); return files.get(path)?.toString("utf8"); },
    private: () => false, pause: async () => {}, progress: count => counts.push({ ...count }), report: result => reports.push(result),
  };
  return { host, files, expected, reads, counts, reports };
}
