import type { ModuleEntry, WordEntry } from "./types.ts";
import { finder, fold, mismatches, sideOf } from "./terms.ts";

const ZONES = new Set(["core", "content", "work", "talk", "ui", "agent", "quality", "docs", "repo"]);
const LONE_SENTENCE = /^[^\n]+[.。]$/;
const WORD_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function checkVocabulary(words: readonly WordEntry[], modules: readonly ModuleEntry[]): string[] {
  const problems: string[] = [];
  const say = (id: string, message: string) => problems.push(`${id}: ${message}`);
  const ids = new Set(modules.map(module => module.id));
  const wordIds = new Set<string>();
  const taken = new Map<string, string>();
  const claim = (language: string, name: string, id: string) => {
    const key = `${language} ${fold(name)}`;
    const owner = taken.get(key);
    if (owner && owner !== id) say(id, `"${name}" is already the name of ${owner}`);
    else taken.set(key, id);
  };

  for (const word of words) {
    if (!WORD_ID.test(word.id ?? "")) say(word.id, "the id is not lower case with hyphens");
    if (wordIds.has(word.id)) say(word.id, "the id occurs twice");
    wordIds.add(word.id);
    for (const field of ["zh", "en", "means", "zhMeans", "module"] as const) {
      if (!word[field]?.trim()) say(word.id, `${field} is missing`);
    }
    for (const field of ["means", "zhMeans"] as const) {
      if (word[field] && !LONE_SENTENCE.test(word[field])) say(word.id, `${field} is not one sentence with a full stop`);
    }
    if (!Array.isArray(word.not) || typeof word.shown !== "boolean") say(word.id, "not or shown is missing");
    if ("teamOnly" in word && typeof word.teamOnly !== "boolean") say(word.id, "teamOnly must be true or false");
    if ("plain" in word) {
      if (!Array.isArray(word.plain) || word.plain.some(p => typeof p !== "string" || !p.trim())) {
        say(word.id, "plain must be a list of non-empty phrases");
      } else {
        if (word.plain.length && !word.teamOnly) say(word.id, "plain is only for teamOnly words");
        const findSelf = finder([word]);
        for (const phrase of word.plain) {
          if (!findSelf(phrase).some(hit => hit.kind === "name" || hit.kind === "value")) {
            say(word.id, `plain "${phrase}" does not contain this word`);
          }
        }
      }
    }
    if (word.module && !ids.has(word.module)) say(word.id, `no module ${word.module}`);
    if (ids.has(word.id) && word.module !== word.id) say(word.id, `the id is module ${word.id}, not ${word.module}`);
    claim("zh", word.zh, word.id);
    claim("en", word.en, word.id);
    for (const form of word.forms ?? []) claim(sideOf(form), form, word.id);
  }

  for (const word of words) {
    for (const value of word.values ?? []) {
      for (const field of ["id", "zh", "en"] as const) {
        if (!value[field]) say(word.id, `a value lacks ${field}`);
      }
      for (const [language, name] of [["zh", value.zh], ["en", value.en]] as const) {
        const owner = taken.get(`${language} ${fold(name)}`);
        if (owner && owner !== value.id && owner !== word.id) say(word.id, `the value "${name}" is also the name of ${owner}`);
      }
    }
    for (const mixed of word.mixed ?? []) {
      if (mixed.is !== "plain" && !wordIds.has(mixed.is)) say(word.id, `mixed "${mixed.name}" points to no word: ${mixed.is}`);
      const owner = taken.get(`${sideOf(mixed.name)} ${fold(mixed.name)}`);
      if (owner === word.id) say(word.id, `"${mixed.name}" is mixed and a name of the same word`);
      if (owner && owner !== mixed.is) say(word.id, `"${mixed.name}" belongs to ${owner}, not to ${mixed.is}`);
    }
  }

  const banned = new Map<string, string>();
  for (const word of words) {
    for (const name of word.not ?? []) {
      const key = `${sideOf(name)} ${fold(name)}`;
      if (taken.has(key)) say(word.id, `not "${name}" is the name of ${taken.get(key)}`);
      if (banned.has(key)) say(word.id, `not "${name}" stands at ${banned.get(key)} too`);
      banned.set(key, word.id);
    }
  }

  const moduleIds = new Set<string>();
  const moduleNames = new Map<string, string>();
  for (const module of modules) {
    if (moduleIds.has(module.id)) say(module.id, "the module occurs twice");
    moduleIds.add(module.id);
    for (const field of ["zh", "en", "duty", "zhDuty", "zone", "wave"] as const) {
      if (!module[field]?.trim()) say(module.id, `${field} is missing`);
    }
    for (const field of ["duty", "zhDuty"] as const) {
      if (module[field] && !LONE_SENTENCE.test(module[field])) say(module.id, `${field} is not one sentence with a full stop`);
    }
    if (!ZONES.has(module.zone)) say(module.id, `no zone ${module.zone}`);
    if (module.wave !== "first" && module.wave !== "later") say(module.id, "wave is first or later");
    for (const need of module.needs ?? []) if (!ids.has(need)) say(module.id, `needs no module ${need}`);
    for (const name of [...(module.parts ?? []), ...(module.not ?? [])]) if (ids.has(name)) say(module.id, `${name} is a module of its own`);
    for (const [language, name] of [["zh", module.zh], ["en", module.en]] as const) {
      const key = `${language} ${fold(name)}`;
      const existing = moduleNames.get(key);
      if (existing) say(module.id, `"${name}" is already the name of module ${existing}`);
      moduleNames.set(key, module.id);
      const owner = words.find(word => word.id === taken.get(key));
      if (owner && owner.module !== module.id) say(module.id, `"${name}" is the word ${owner.id} of module ${owner.module}`);
      if (banned.has(key)) say(module.id, `"${name}" is no longer used, see ${banned.get(key)}`);
    }
  }

  const find = finder(words);
  for (const word of words) {
    for (const field of ["means", "zhMeans"] as const) {
      for (const hit of find(word[field] ?? "")) {
        if (hit.kind === "not") say(word.id, `${field} says "${hit.as}", which is no longer used, see ${hit.id}`);
      }
    }
  }
  for (const module of modules) {
    for (const field of ["duty", "zhDuty"] as const) {
      for (const hit of find(module[field] ?? "")) {
        if (hit.kind === "not") say(module.id, `${field} says "${hit.as}", which is no longer used, see ${hit.id}`);
      }
    }
  }
  for (const { id, as, is, label } of mismatches(words, modules.filter(module => module.zh && module.en))) {
    say(label.id, `the module is called "${as}", which means ${is}, where ${id} is meant`);
  }

  const waits = new Map(modules.map(module => [module.id, new Set(module.needs ?? [])]));
  for (let free = true; free;) {
    free = false;
    for (const [id, needs] of waits) {
      if ([...needs].every(need => !waits.has(need))) {
        waits.delete(id);
        free = true;
      }
    }
  }
  if (waits.size) say("modules", `need each other in a circle: ${[...waits.keys()].join(", ")}`);
  return problems;
}
