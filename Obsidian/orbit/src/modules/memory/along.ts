import { contextLimits, type Beside } from "../../contracts/context.ts";
import { entries, goesAlong, holdsOn, listFitting, memoryLimits, memoryModule, mostAlong, subjectOf, type Memory } from "../../contracts/memory.ts";
import { digest, type Context, type Day, type Look, type Of } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { fileOfPlace } from "../../shared/passage/rules.ts";
import { termsIn } from "../../shared/writing/terms.ts";
import { fold } from "./about.ts";

type Question = Of<typeof listFitting.input>;
const address = (at: string) => at.startsWith("file:") ? fileOfPlace(at) : at;
const latest = (a: Memory, b: Memory) => (b.$.made.at ?? "").localeCompare(a.$.made.at ?? "") || a.key.localeCompare(b.key);

export function ranking(visible: (eye: Look, row: Memory) => Memory) {
  const known = new WeakMap<Memory, Set<string>>();
  return (eye: Look, { words, near, chosen, most = memoryLimits.along }: Question, day: Day) => {
    const current = (row: Memory) => !row.$.open.length && holdsOn(row, day);
    if (chosen) return fit([...new Set(chosen)].flatMap(key => {
      const row = eye.get(entries, key);
      return row && current(row) ? [visible(eye, row)] : [];
    }), most);
    const search = fold(words), terms = termsIn(words), around = new Set(near.map(address));
    const hits = new Map<string, boolean>();
    function mentioned(about: string) {
      if (around.has(about)) return true;
      if (!hits.has(about)) {
        const { key, name } = subjectOf(about);
        const label = key ? eye.nameOf(key) : name ?? about;
        hits.set(about, !!label && search.includes(fold(label)));
      }
      return hits.get(about);
    }
    function overlap(row: Memory) {
      if (terms.size < 2) return false;
      let mine = known.get(row);
      if (!mine) known.set(row, mine = termsIn(row.text));
      let same = 0;
      for (const word of mine) if (terms.has(word) && ++same === 2) return true;
      return false;
    }
    const always: Memory[] = [], subject: Memory[] = [], source: Memory[] = [], similar: Memory[] = [];
    for (const item of eye.all(entries)) {
      if (!current(item)) continue;
      const row = visible(eye, item);
      const named = row.about.some(mentioned), close = row.sources.some(one => around.has(address(one.at)));
      if (row.always && (!item.about.length || named || close)) always.push(row);
      else if (named) subject.push(row);
      else if (close) source.push(row);
      else if (overlap(row)) similar.push(row);
    }
    return fit([always, subject, source, similar].flatMap(group => group.sort(latest)), most);
  };
}

function fit(ordered: Memory[], most: number) {
  const page: Memory[] = [];
  let room = 3_000;
  for (const row of ordered) {
    if (page.length >= most) break;
    if (row.text.length > room) continue;
    page.push(row);
    room -= row.text.length;
  }
  return { page, left: ordered.length - page.length };
}

export function besideQuestion(context: Context): Beside {
  return {
    async find(as, ask, near, chosen) {
      const allowed = () => context.isOn(memoryModule) && context.setting(goesAlong) && as.may(listFitting).yes;
      if (!allowed()) return { sources: [], left: 0, blocked: true, current: () => !allowed() };
      const most = context.setting(mostAlong), today = localDay(context.now());
      const { out } = await as.call(listFitting, {
        ...chosen && { chosen: [...chosen] },
        words: chosen ? "" : ask.words, near: near.filter(at => at.length <= memoryLimits.address).slice(0, memoryLimits.near), most,
      });
      return {
        sources: out.entries.map(one => ({
          kind: "memory", why: "beside", address: one.entry, title: one.text, text: one.text, private: !one.shared && !one.lent,
          seen: null, changed: one.look, revision: one.revision.length <= contextLimits.maxRevision ? one.revision : digest(one.revision),
        })),
        left: out.left,
        current: () => allowed() && context.setting(mostAlong) === most && localDay(context.now()) === today &&
          out.entries.every(one => as.get(entries, one.entry)?.$.revision === one.revision),
      };
    },
  };
}
