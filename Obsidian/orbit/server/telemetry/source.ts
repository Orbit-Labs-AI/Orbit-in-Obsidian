import { readFile } from "node:fs/promises";
import { SourceMap, type SourceMapPayload } from "node:module";

/** What keeps a map from being used, or undefined. */
export function mapProblem(map: unknown): string | undefined {
  if (typeof map !== "object" || map === null || !("mappings" in map) || typeof map.mappings !== "string") return "it is no source map";
  if (!("sources" in map) || !Array.isArray(map.sources) || !("sourcesContent" in map) || !Array.isArray(map.sourcesContent)
    || map.sources.length !== map.sourcesContent.length) return "it does not hold its sources";
  if (!map.mappings.startsWith(";")) return "the first line of main.js has to be empty: Obsidian puts text of its own before it, which would shift every position";
  return undefined;
}

/** Turns "line:column" in the main.js of a version into the file and the text of the line there. Unlike a line number, it stays the same when code above it moves. */
export class Places {
  readonly #builds: string;
  readonly #maps = new Map<string, { readonly find: SourceMap; readonly lines: ReadonlyMap<string, readonly string[]> }>();
  constructor(builds: string) { this.#builds = builds; }

  async open(version: string): Promise<void> {
    if (this.#maps.has(version)) return;
    const map = JSON.parse(await readFile(this.#builds + "/" + version + ".map", "utf8")) as SourceMapPayload;
    const lines = new Map(map.sources.map((name, i) => [name ?? "", (map.sourcesContent[i] ?? "").split("\n")]));
    this.#maps.set(version, { find: new SourceMap(map), lines });
  }

  readonly of = (version: string, frame: string): string => {
    const [line, column] = frame.split(":").map(Number) as [number, number], { find, lines } = this.#maps.get(version)!;
    const found = find.findEntry(line - 1, column - 1);
    if (!("originalSource" in found)) return "?";
    const text = lines.get(found.originalSource)?.[found.originalLine]?.trim() ?? "";
    return found.originalSource.replace(/^(\.\.\/)+/, "") + (text && " " + (text.length > 120 ? text.slice(0, 119) + "…" : text));
  };
}
