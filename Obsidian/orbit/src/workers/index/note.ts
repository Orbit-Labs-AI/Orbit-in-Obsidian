import { parse } from "../../shared/markdown/parser.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import type { YamlValue } from "../../shared/markdown/yaml-errors.ts";
import { blockKinds, type Sheet, type SheetOf } from "../../shared/search/types.ts";

const KIND_PROPERTIES = blockKinds.indexOf("properties");
const KIND_HEADING = blockKinds.indexOf("heading");
const KIND_TEXT = blockKinds.indexOf("text");
const KIND_TABLE = blockKinds.indexOf("table");
const KIND_TODO = blockKinds.indexOf("todo");
const KIND_DONE = blockKinds.indexOf("done");
const KIND_CODE = blockKinds.indexOf("code");

const EMPTY_U32 = new Uint32Array(0);
const EMPTY_U8 = new Uint8Array(0);
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const FRONTMATTER_WIKILINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;

function titleOf(path: string): string {
  const slash = path.lastIndexOf("/");
  const base = slash < 0 ? path : path.slice(slash + 1);
  return /\.md$/i.test(base) ? base.slice(0, -3) : base;
}

function toStrings(value: YamlValue): readonly string[] | null {
  if (value === null) return null;
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (item === null) continue;
      out.push(typeof item === "object" ? JSON.stringify(item) : String(item));
    }
    return out;
  }
  if (typeof value === "object") return [JSON.stringify(value)];
  return [String(value)];
}

function cleanLinkTarget(address: string): string | null {
  const raw = address.trim();
  if (!raw || SCHEME.test(raw)) return null;
  const hash = raw.indexOf("#");
  const head = (hash < 0 ? raw : raw.slice(0, hash)).trim();
  if (!head) return null;
  if (!head.includes("%")) return head;
  try {
    return decodeURIComponent(head);
  } catch {
    return head;
  }
}

export const sheetOf: SheetOf = (path, text, pathOf) => {
  const title = titleOf(path);
  const storedPath = path || null;
  if (!text) {
    return {
      title,
      path: storedPath,
      aliases: [],
      text,
      blocks: { from: EMPTY_U32, to: EMPTY_U32, kind: EMPTY_U8, level: EMPTY_U8 },
      tags: [],
      properties: {},
      links: [],
    };
  }

  const tree = parse(text);
  const properties: Record<string, readonly string[] | null> = {};
  const aliasSet = new Set<string>();
  const tagSet = new Set<string>();
  const linkSet = new Set<string>();

  const addLink = (target: string) => {
    const cleaned = target.trim();
    if (!cleaned) return;
    linkSet.add(pathOf(cleaned, path) ?? cleaned);
  };

  if (tree.properties) {
    const rawYaml = text.slice(tree.properties.body.from, tree.properties.body.to);
    const parsed = readYaml(rawYaml);
    if (parsed.ok && !parsed.empty) {
      for (const [key, value] of Object.entries(parsed.values)) {
        const list = toStrings(value);
        properties[key] = list;
        if (!list) continue;
        const lower = key.toLowerCase();
        if (lower === "aliases" || lower === "alias") {
          for (const item of list) {
            const trimmed = item.trim();
            if (trimmed) aliasSet.add(trimmed);
          }
        } else if (lower === "tags" || lower === "tag") {
          for (const item of list) {
            for (const part of item.split(/[\s,]+/)) {
              const cleaned = part.replace(/^#/, "").trim();
              if (cleaned) tagSet.add(cleaned);
            }
          }
        }
        for (const item of list) {
          if (!item.includes("[[")) continue;
          FRONTMATTER_WIKILINK.lastIndex = 0;
          let match = FRONTMATTER_WIKILINK.exec(item);
          while (match) {
            addLink(match[1]!);
            match = FRONTMATTER_WIKILINK.exec(item);
          }
        }
      }
    }
  }

  const fromList: number[] = [];
  const toList: number[] = [];
  const kindList: number[] = [];
  const levelList: number[] = [];
  const definitions = new Map<string, string>();
  const references: string[] = [];

  for (const block of tree.blocks()) {
    if (block.kind === "linkDefinition") {
      definitions.set(block.label.toLowerCase(), block.address);
    }

    if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "cell" || block.kind === "callout") {
      for (const token of tree.inline(block)) {
        if (token.kind === "tag") {
          tagSet.add(token.name);
        } else if (token.kind === "wikilink") {
          if (token.target) addLink(token.target);
        } else if (token.kind === "link") {
          const target = cleanLinkTarget(token.address);
          if (target) addLink(target);
        } else if (token.kind === "reference") {
          references.push(token.reference.toLowerCase());
        }
      }
    }

    if (!isUnit(tree, block)) continue;
    const loc = tree.locate(block);
    const from = loc.own.from;
    let to = loc.own.to;
    if (block.kind === "footnote" && block.children[0]?.kind === "paragraph") {
      to = Math.max(to, tree.locate(block.children[0]).to);
    }

    let kind = KIND_TEXT;
    let level = 0;
    if (block.kind === "properties") kind = KIND_PROPERTIES;
    else if (block.kind === "heading") {
      kind = KIND_HEADING;
      level = block.level;
    } else if (block.kind === "row") kind = KIND_TABLE;
    else if (block.kind === "item") kind = block.checkbox === null ? KIND_TEXT : block.checkbox === " " ? KIND_TODO : KIND_DONE;
    else if (block.kind === "code") kind = KIND_CODE;

    fromList.push(from);
    toList.push(to);
    kindList.push(kind);
    levelList.push(level);
  }

  for (const label of references) {
    const address = definitions.get(label);
    if (!address) continue;
    const target = cleanLinkTarget(address);
    if (target) addLink(target);
  }

  return {
    title,
    path: storedPath,
    aliases: [...aliasSet],
    text,
    blocks: {
      from: Uint32Array.from(fromList),
      to: Uint32Array.from(toList),
      kind: Uint8Array.from(kindList),
      level: Uint8Array.from(levelList),
    },
    tags: [...tagSet],
    properties,
    links: [...linkSet],
  };
};
