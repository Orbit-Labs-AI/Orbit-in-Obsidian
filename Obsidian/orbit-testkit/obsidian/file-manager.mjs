import { nameOf, normalizePath, parentOf } from "../adapter.mjs";
import { extensionOf } from "../vault.mjs";
import { frontMatterInfo, splitLink } from "./notes.mjs";
import { parseYaml, stringifyYaml } from "./yaml.mjs";
import { printsAs } from "../print.mjs";

export function changeFrontMatter(text, change) {
  const info = frontMatterInfo(text);
  const parsed = info.exists ? parseYaml(info.frontmatter) : null;
  const properties = parsed && typeof parsed === "object" ? parsed : {};
  change(properties);
  if (!Object.keys(properties).length) return text.slice(info.contentStart);
  const yaml = stringifyYaml(properties);
  if (!info.exists) return "---\n" + yaml + "---\n" + text;
  return text.slice(0, info.from) + yaml + text.slice(info.to);
}

const encode = path => path.replace(/[\\\x00\x08\x0b\x0c\x0e-\x1f ]/g, c => encodeURIComponent(c));
const wiki = ref => /^!?\[\[/.test(ref.original);

function replaceLink(ref, target, link) {
  if (wiki(ref)) return ref.original.replace(/^(!?\[\[)[^|\]]+/, (_, start) => start + link);
  const label = ref.displayText === splitLink(ref.link).path.split("/").pop().replace(/\.md$/i, "") ? target.basename : ref.displayText;
  return (ref.original.startsWith("!") ? "!" : "") + "[" + label + "](" + (ref.original.includes("](<") ? "<" + link + ">" : encode(link)) + ")";
}

function updateText(text, changes) {
  const properties = changes.filter(({ ref }) => ref.key !== undefined);
  const ranges = changes.filter(({ ref }) => ref.position).sort((a, b) => b.ref.position.start.offset - a.ref.position.start.offset);
  for (const { ref, replacement } of ranges) {
    const { start, end } = ref.position;
    text = text.slice(0, start.offset) + replacement + text.slice(end.offset);
  }
  if (!properties.length || !frontMatterInfo(text).exists) return text;
  return changeFrontMatter(text, fm => {
    for (const { ref, replacement } of properties) {
      const path = ref.key.split(".");
      const key = path.pop();
      const parent = path.reduce((item, name) => item && Object.hasOwn(item, name) ? item[name] : null, fm);
      if (parent && Object.hasOwn(parent, key)) parent[key] = replacement;
    }
  });
}

const UNTITLED = "Untitled";
const CREATABLE = new Set(["md", "canvas", "base"]);
const typeIn = name => extensionOf(nameOf(name));

export function createFileManager(vault, cache, { confirmLinks } = {}) {
  let updates = null;
  let queue = Promise.resolve();

  function snapshot() {
    const refs = [];
    cache.iterateAllRefs((path, ref) => {
      const link = splitLink(ref.link).path;
      if (!link) return;
      const matches = cache.getLinkpathDest(link, path);
      if (matches.length) refs.push({ source: vault.getFileByPath(path), target: matches[0], paths: matches.map(file => file.path), ref });
    });
    return refs;
  }

  async function updateLinks(refs) {
    const changes = [];
    for (const { source, target, paths, ref } of refs) {
      if (!source || source.deleted || target.deleted) continue;
      const { path, subpath } = splitLink(ref.link);
      const matches = cache.getLinkpathDest(path, source.path);
      if (paths.length === matches.length && paths.every((value, i) => matches[i].path === value)) continue;
      const link = cache.fileToLinktext(target, source.path, wiki(ref)) + subpath;
      if (link !== ref.link) changes.push({ source, ref, replacement: replaceLink(ref, target, link) });
    }
    if (!changes.length) return;
    if (!vault.getConfig("alwaysUpdateLinks")) {
      if (!confirmLinks) throw new Error("Supply confirmLinks to answer the link update prompt after a rename");
      if (!await confirmLinks(changes)) return;
    }
    for (const [source, group] of Map.groupBy(changes, item => item.source)) {
      await vault.process(source, text => updateText(text, group));
    }
  }

  const manager = {
    vault,
    getNewFileParent(source) {
      const place = vault.getConfig("newFileLocation");
      const path = place === "folder" ? vault.getConfig("newFileFolderPath") : place === "current" ? parentOf(source) || "/" : "/";
      return vault.getFolderByPath(path) ?? vault.getRoot();
    },
    createNewMarkdownFile(parent, name, text) { return this.createNewFile(parent, name, "md", text); },
    async createNewFile(parent, name, extension, text = "") {
      const asked = extension || typeIn(name ?? "");
      const type = CREATABLE.has(asked) ? asked : "md";
      const wanted = name?.trim() || UNTITLED;
      const stem = normalizePath(typeIn(wanted) === type ? wanted.slice(0, -type.length - 1) : wanted);
      const path = vault.getAvailablePath((parent ?? vault.getRoot()).getParentPrefix() + stem, type);
      const folder = await this.getOrCreateFolder(parentOf(path));
      return vault.create(folder.getParentPrefix() + nameOf(path), text);
    },
    async getOrCreateFolder(path) {
      if (!path || path === "/") return vault.getRoot();
      const known = vault.getAbstractFileByPathInsensitive(path);
      return known instanceof vault.classes.TFolder ? known : vault.createFolder(path);
    },
    async createNewFolder(parent) {
      return vault.createFolder(vault.getAvailablePath((parent ?? vault.getRoot()).getParentPrefix() + UNTITLED));
    },
    async processFrontMatter(file, change, options) {
      if (file.extension === "md") await this.vault.process(file, text => changeFrontMatter(text, change), options);
    },
    generateMarkdownLink(file, source, subpath = "", alias = "") {
      const markdown = vault.getConfig("useMarkdownLinks");
      const link = file.path === source && subpath ? subpath : cache.fileToLinktext(file, source, !markdown) + subpath;
      if (markdown) return "[" + (alias || (file.extension === "md" ? file.basename : "")) + "](" + encode(link) + ")";
      if (alias.toLowerCase() === link.toLowerCase()) return "[[" + alias + "]]";
      return "[[" + link + (alias ? "|" + alias : "") + "]]";
    },
    renameFile(file, path) { return this.runAsyncLinkUpdate(() => vault.rename(file, path)); },
    async runAsyncLinkUpdate(work) {
      if (updates) {
        updates.push(work);
        return;
      }
      const run = async () => {
        await new Promise(resolve => cache.onCleanCache(resolve));
        const refs = snapshot();
        updates = [];
        try {
          await work(refs);
          while (updates.length) await Promise.all(updates.splice(0).map(next => next(refs)));
        } finally {
          updates = null;
        }
        await updateLinks(refs);
      };
      queue = queue.then(run, run);
      return queue;
    },
    async trashFile(file) {
      if (file === vault.getRoot()) return false;
      const trash = vault.getConfig("trashOption");
      if (trash === "system") return vault.adapter.trashSystem(file.path);
      if (trash === "local") await vault.trash(file, false);
      else if (trash === "none") await vault.delete(file, true);
      return true;
    },
  };
  return printsAs(manager, () => "file manager");
}
