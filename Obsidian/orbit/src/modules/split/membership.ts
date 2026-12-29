import type { ExplorerItem, PaneId } from "../../contracts/split.ts";
import { parentOf } from "../../shared/paths.ts";

export function membership(ids: readonly PaneId[], owner: (item: ExplorerItem) => PaneId | null) {
  const bits = new Map(ids.map((id, i) => [id, 1 << i]));
  const masks = new WeakMap<ExplorerItem, number>();
  function collect(item: ExplorerItem): number {
    const pane = owner(item);
    let mask = pane ? bits.get(pane)! : 0;
    if (item.children) for (const child of item.children) mask |= read(child);
    masks.set(item, mask);
    return mask;
  }
  function read(item: ExplorerItem): number { return masks.get(item) ?? collect(item); }
  function* descendants(item: ExplorerItem): Generator<ExplorerItem> {
    if (item.children) for (const child of item.children) yield* descendants(child);
    yield item;
  }
  return {
    async scan(root: ExplorerItem, breathe: () => Promise<boolean>, dirty?: Set<string>) {
      let n = 0;
      for (const item of descendants(root)) {
        if (item.path !== "/") collect(item);
        if (item.children) dirty?.add(item.path);
        if (!(++n % 64) && !await breathe()) return false;
      }
      return true;
    },
    refresh(item: ExplorerItem) {
      const before = masks.get(item);
      return collect(item) !== before;
    },
    async changed(paths: ReadonlyMap<string, boolean>, find: (path: string) => ExplorerItem | null, breathe: () => Promise<boolean>) {
      const dirty = new Set<string>();
      let level = new Set<string>(), n = 0;
      for (const [path, metadataOnly] of paths) {
        if (!(++n % 64) && !await breathe()) return null;
        const item = find(path);
        if (item?.children) {
          if (!await this.scan(item, breathe, dirty)) return null;
        } else if (item && !this.refresh(item) && metadataOnly) continue;
        level.add(parentOf(path));
      }
      while (level.size) {
        const parents = new Set<string>();
        for (const path of level) {
          dirty.add(path);
          if (!path) continue;
          const folder = find(path);
          if (!folder || this.refresh(folder)) parents.add(parentOf(path));
          if (!(++n % 64) && !await breathe()) return null;
        }
        level = parents;
      }
      return new Set([...dirty].sort((a, b) => a.length - b.length));
    },
    includes(id: PaneId, item: ExplorerItem) { return Boolean(read(item) & bits.get(id)!); },
  };
}
