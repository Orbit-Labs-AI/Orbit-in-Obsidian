import { readYaml } from "../../shared/markdown/yaml.ts";

const front = /^---[ \t]*\n((?:[^]*?\n)?)---[ \t]*(?:\n|$)/;

function halves(text: string) {
  const found = front.exec(text), yaml = found?.[1] ?? "", result = readYaml(yaml);
  if (!result.ok || result.flow || new Set(result.keys).size !== result.keys.length) return null;
  const values = new Map<string, string>();
  for (const entry of result.entries) {
    if (entry.from > 0 && yaml[entry.from - 1] !== "\n") return null;
    const raw = yaml.slice(entry.from, entry.to);
    values.set(entry.key, JSON.stringify([raw, entry.value]));
  }
  const rest = (skip: ReadonlySet<string>) => {
    let pos = 0, left = "";
    for (const entry of result.entries) if (skip.has(entry.key)) {
      left += yaml.slice(pos, entry.from);
      pos = entry.to;
    }
    return left + yaml.slice(pos);
  };
  return { body: text.slice(found?.[0].length ?? 0), values, rest };
}

export function propertyChange(before: string, after: string) {
  const one = halves(before), other = halves(after);
  if (!one || !other) return null;
  const names = [...new Set([...one.values.keys(), ...other.values.keys()])].filter(key => one.values.get(key) !== other.values.get(key));
  const changed = new Set(names);
  return { names, only: one.body === other.body && one.rest(changed) === other.rest(changed) };
}

export function onlyProperties(before: string, after: string): readonly string[] | null {
  const change = propertyChange(before, after);
  return change?.only ? change.names : null;
}
