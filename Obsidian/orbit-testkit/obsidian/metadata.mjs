import { posix } from "node:path";
import { nameOf, parentOf } from "../adapter.mjs";
import { printsAs } from "../print.mjs";
import { parseNote, splitLink } from "./notes.mjs";

const refs = cache => [...cache?.frontmatterLinks ?? [], ...cache?.links ?? [], ...cache?.embeds ?? []];
const filters = vault => (vault.getConfig("userIgnoreFilters") ?? []).flatMap(raw => {
  const value = raw.trim();
  if (!value) return [];
  try {
    return [new RegExp(/^\/.+\/$/.test(value) ? value.slice(1, -1) : "^" + value.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "i")];
  } catch {
    return [];
  }
});

export function createMetadataCache(vault, { delay = 0 } = {}) {
  const { clock, classes: { Events, TFile } } = vault;
  const files = new Map();
  const pending = new Set();
  const resolve = new Set();
  const ready = [];
  const listeners = [];
  let ignored = [];
  let timer = null;
  let running = null;
  let disposed = false;

  class MetadataCache extends Events {
    initialized = false;
    resolvedLinks = Object.create(null);
    unresolvedLinks = Object.create(null);

    async initialize() {
      if (this.initialized) return;
      ignored = filters(vault);
      for (const file of vault.getFiles()) this.#queue(file);
      this.initialized = true;
      listeners.push(
        vault.on("create", file => this.#queue(file)),
        vault.on("modify", file => this.#queue(file)),
        vault.on("rename", (file, old) => this.#move(file, old)),
        vault.on("delete", file => this.#move(file, file.path)),
        vault.on("config-changed", key => { if (key === "userIgnoreFilters") ignored = filters(vault); }),
      );
      this.trigger("finished");
    }

    getCache(path) { return files.get(path)?.cache ?? null; }
    getFileCache(file) { return this.getCache(file.path); }
    getCachedFiles() { return [...files.keys()]; }
    isUserIgnored(path) { return ignored.some(expression => expression.test(path)); }
    isCacheClean() { return !pending.size && !resolve.size && !running; }
    onCleanCache(fn) { if (this.isCacheClean()) fn(); else ready.push(fn); }
    iterateAllRefs(fn) {
      for (const [path, entry] of files) for (const ref of refs(entry.cache)) fn(path, ref);
    }

    getLinkpathDest(link, source = "") {
      if (!link && source) return [vault.getFileByPath(source)].filter(Boolean);
      let target = link.toLowerCase();
      const candidates = vault.getFiles();
      const named = () => candidates.filter(file => file.name.toLowerCase() === nameOf(target));
      let matches = nameOf(target).includes(".") ? named() : [];
      if (!matches.length) {
        target += ".md";
        matches = named();
      }
      const folder = parentOf(source).toLowerCase();
      const relative = /^\.\.?\//.test(target);
      if (relative) target = posix.normalize(posix.join("/", folder, target));
      target = target.replace(/^\//, "");
      const exact = matches.find(file => file.path.toLowerCase() === target);
      if (exact) return [exact];
      if (link.startsWith("/")) return [];
      const local = file => Number(file.path.toLowerCase().startsWith(folder));
      return matches.filter(file => file.path.toLowerCase().endsWith(target))
        .sort((a, b) => local(b) - local(a) || a.path.length - b.path.length);
    }
    getFirstLinkpathDest(link, source) { return this.getLinkpathDest(link, source)[0] ?? null; }
    fileToLinktext(file, source = "", omitExtension = true) {
      const path = omitExtension && file.extension === "md" ? file.path.slice(0, -3) : file.path;
      const format = vault.getConfig("newLinkFormat");
      if (format === "absolute") return path;
      if (format === "relative") return posix.relative("/" + parentOf(source), "/" + path);
      const short = nameOf(path);
      const matches = this.getLinkpathDest(short, source);
      return matches.length === 1 && matches[0] === file ? short : path;
    }

    #schedule() {
      if (timer === null && !running) timer = clock.setTimeout(() => this.flush(), delay);
    }
    #queue(file) {
      if (!(file instanceof TFile)) return;
      const entry = files.get(file.path);
      if (!entry) {
        files.set(file.path, { cache: file.extension === "md" ? null : {} });
        if (this.initialized) this.#related(file.name);
      }
      if (file.extension !== "md") return;
      if (entry?.cache && file.stat.mtime === entry.mtime && file.stat.size === entry.size) resolve.add(file);
      else pending.add(file);
      this.#schedule();
    }
    #related(...names) {
      const targets = new Set(names.map(name => name.toLowerCase().replace(/\.md$/, "")));
      for (const [path, entry] of files) {
        if (refs(entry.cache).some(ref => targets.has(nameOf(splitLink(ref.link).path).toLowerCase().replace(/\.md$/, "")))) {
          resolve.add(vault.getFileByPath(path));
        }
      }
      if (resolve.size) this.#schedule();
    }
    #move(file, old) {
      if (!(file instanceof TFile)) return;
      const entry = files.get(old);
      if (file.deleted) {
        this.trigger("deleted", file, entry?.cache ?? null);
        pending.delete(file);
        resolve.delete(file);
      } else if (entry) files.set(file.path, entry);
      files.delete(old);
      for (const index of [this.resolvedLinks, this.unresolvedLinks]) {
        if (!file.deleted && index[old]) index[file.path] = index[old];
        delete index[old];
      }
      this.#related(nameOf(old), file.name);
    }

    async #parse(file) {
      const { mtime, size } = file.stat;
      const text = new TextDecoder().decode(await vault.readBinary(file));
      if (disposed || file.deleted) return;
      const cache = parseNote(text);
      files.set(file.path, { cache, mtime, size });
      resolve.add(file);
      this.trigger("changed", file, text, cache);
    }
    #resolve(file) {
      if (!file || file.deleted || !this.getFileCache(file)) return;
      const found = this.resolvedLinks[file.path] = Object.create(null);
      const missing = this.unresolvedLinks[file.path] = Object.create(null);
      for (const ref of refs(this.getFileCache(file))) {
        const { path } = splitLink(ref.link);
        const target = this.getFirstLinkpathDest(path, file.path);
        const index = target ? found : missing;
        const key = target?.path ?? path.replace(/\.md$/i, "");
        index[key] = (index[key] ?? 0) + 1;
      }
      this.trigger("resolve", file);
    }
    async #run() {
      while (pending.size || resolve.size) {
        for (const file of pending) {
          pending.delete(file);
          await this.#parse(file);
        }
        for (const file of resolve) {
          resolve.delete(file);
          this.#resolve(file);
        }
        if (!disposed) this.trigger("resolved");
      }
    }
    flush() {
      if (running) return running;
      clock.clearTimeout(timer);
      timer = null;
      running = Promise.resolve().then(() => this.#run()).finally(() => {
        running = null;
        if (!this.isCacheClean()) this.#schedule();
        while (ready.length && this.isCacheClean()) ready.shift()();
      });
      return running;
    }
    dispose() {
      disposed = true;
      for (const ref of listeners.splice(0)) vault.offref(ref);
      clock.clearTimeout(timer);
      pending.clear();
      resolve.clear();
      ready.length = 0;
      return running;
    }
  }
  return printsAs(new MetadataCache(), () => "metadata cache of " + files.size + " files");
}
