import type { NoteFinding, NoteRepair, NoteRulesCode } from "../../contracts/lint.ts";
import { linkTo, type Address, type Meant, type Unclear } from "../../contracts/mention.ts";
import type { Eye, Stop, Words } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { createMatchIndex } from "../../shared/match/index.ts";
import { spellings } from "./meant.ts";
import { fold, read, written, type Look, type Names } from "./names.ts";

const LINK_LABEL = /^\[([^\]]+)\]\(obsidian:\/\/orbit\?[^)]*\)$/;
const AT_INNER = /^@(?:{([^{}]+)}|(.+))$/;

function labelOf(address: Address, names: Names): string {
  if (address.to === "everyone") return names.team ? "Everyone" : "";
  const hit = names.known.find(row =>
    row.address.to === address.to
    && (address.to === "person" ? row.address.to === "person" && row.address.person === address.person
      : address.to === "group" ? row.address.to === "group" && row.address.group === address.group
      : row.address.to === "agent" && row.address.person === address.person && row.address.agent === address.agent),
  );
  if (hit?.names[0]) return hit.names[0];
  return address.to === "agent" ? address.agent : address.to === "person" ? address.person : address.group;
}

function unambiguousInsert(address: Address, names: Names): string {
  const plain = written(address, names);
  const inner = plain.replace(/^@(?:{(.+)}|(.+))$/, "$1$2");
  if (address.to === "everyone") return plain;
  const matched = names.all(inner);
  if (matched.length === 1) return plain;
  return `[${labelOf(address, names)}](${linkTo(address)})`;
}

function saysFor(one: Unclear): Words {
  const { words, why } = one;
  switch (why) {
    case "several":
      return { zh: `${words} 对应多个对象`, en: `${words} matches several targets` };
    case "unknown":
      return { zh: `找不到 ${words} 对应的对象`, en: `Unknown target: ${words}` };
    case "gone":
      return { zh: `${words} 指向的内容已删除`, en: `${words} points to something deleted` };
    case "coming":
      return { zh: `${words} 指向的内容尚未同步到这台设备`, en: `${words} is not on this device yet` };
    case "broken":
      return { zh: `${words} 是无法识别的 Orbit 链接`, en: `${words} is a broken Orbit link` };
  }
}

function repairsFor(one: Unclear, names: Names): readonly NoteRepair[] {
  if (one.why === "several") {
    return one.could
      .filter(addr => names.team || addr.to === "agent")
      .map((addr): NoteRepair => {
        const label = labelOf(addr, names);
        return {
          says: { zh: `改为 ${label}`, en: `Use ${label}` },
          changes: [{ from: one.from, to: one.to, insert: unambiguousInsert(addr, names) }],
        };
      });
  }
  if (one.why === "unknown") {
    const inner = AT_INNER.exec(one.words);
    const query = (inner?.[1] ?? inner?.[2] ?? "").trim();
    if (!query) return [];
    const pool = names.known.filter(row => names.team || row.address.to === "agent");
    if (!pool.length) return [];
    const index = createMatchIndex(pool.map((row, idx) => ({
      id: String(idx),
      name: row.names[0] ?? "",
      oldNames: [...row.names.slice(1), ...(row.was ?? [])],
      data: row,
    })));
    const hits = index.search(query, { limit: 3 });
    const qFold = fold(query);
    return hits
      .filter(hit => hit.entry.data && (fold(hit.entry.name).includes(qFold) || qFold.includes(fold(hit.entry.name)) || hit.score > 0))
      .map((hit): NoteRepair => {
        const addr = hit.entry.data!.address;
        const label = labelOf(addr, names);
        return {
          says: { zh: `改为 ${label}`, en: `Replace with ${label}` },
          changes: [{ from: one.from, to: one.to, insert: unambiguousInsert(addr, names) }],
        };
      });
  }
  if (one.why === "gone" || one.why === "broken") {
    const link = LINK_LABEL.exec(one.words);
    if (link?.[1]) {
      return [{
        says: { zh: "改为普通文字", en: "Keep as plain text" },
        changes: [{ from: one.from, to: one.to, insert: link[1] }],
      }];
    }
  }
  return [];
}

export function unclearFindings(text: string, names: Names, look: Look, saved?: ReadonlyMap<string, readonly Address[]>): NoteFinding[] {
  if (!text.includes("@") && !text.includes("obsidian://orbit?")) return [];
  const { unclear } = read(parse(text), names, look, saved);
  return unclear.map((one): NoteFinding => {
    const repairs = repairsFor(one, names);
    const level = one.why === "gone" || one.why === "broken" ? "wrong" : "hint";
    return {
      rule: "mention.unclear",
      from: one.from,
      to: one.to,
      says: saysFor(one),
      level,
      ...(repairs.length ? { repairs } : {}),
    };
  });
}

export function unclearInTask(text: string, meant: Meant, names: Names, look: Look): NoteFinding[] {
  return unclearFindings(text, names, look, spellings(meant, names));
}

export function unclearInComment(text: string, names: Names, look: Look): NoteFinding[] {
  return unclearFindings(text, names, look);
}

export function unclearLintCode(
  names: () => Names,
  lookOf: (eye: Eye) => Look,
  watch?: (tell: (paths: readonly string[] | null) => void) => Stop,
): NoteRulesCode {
  return {
    check(note, eye) {
      return unclearFindings(note.text, names(), lookOf(eye));
    },
    ...(watch ? { changed: watch } : {}),
  };
}
