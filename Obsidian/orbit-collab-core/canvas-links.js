"use strict";

class CanvasLinks {
  constructor() {
    this.cache = new WeakMap();
    this.lastChange = null;
  }
  changed(file) {
    this.cache.delete(file);
    this.lastChange = { path: file.path };
  }
  async targets(vault, file) {
    const { size, mtime } = file.stat || {}, known = this.cache.get(file);
    if (known && known.size === size && known.mtime === mtime) return known.targets;
    const change = this.lastChange;
    try {
      const canvas = JSON.parse(await vault.cachedRead(file));
      if (!canvas || typeof canvas !== "object" || Array.isArray(canvas) || ("nodes" in canvas && !Array.isArray(canvas.nodes))) return null;
      const targets = new Set();
      for (const node of canvas.nodes || []) {
        if (node?.type === "file") {
          if (typeof node.file !== "string" || !node.file) return null;
          targets.add(node.file);
        } else if (node?.type === "group" && typeof node.background === "string" && node.background) targets.add(node.background);
      }
      if (change === this.lastChange && size !== undefined && mtime !== undefined) this.cache.set(file, { size, mtime, targets });
      return targets;
    } catch { return null; }
  }
}

module.exports = { CanvasLinks };
