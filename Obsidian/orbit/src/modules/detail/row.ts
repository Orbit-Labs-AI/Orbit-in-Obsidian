import { placesOf, type FieldData, type Line, type Values, type Workspace } from "../../contracts/detail.ts";
import type { Name } from "../../kernel/index.ts";
import { h, Native, PersonMark, PropertyList, type Child, type Life, type Property, type ToolbarAction, type Words } from "../../ui/index.ts";
import { controlOf, hasValue, nameOfField, rowOf } from "./rules.ts";

const capEn = (text: string): string => text ? text[0]!.toUpperCase() + text.slice(1) : text;
const insideEn = (text: string): string => /^(?:[A-Z][a-z]+$|(?:Today|Tomorrow|Yesterday)\b)/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;

export interface RowHost {
  readonly fields: Readonly<Record<string, FieldData>>;
  readonly workspace: Workspace;
  readonly me: string;
  readonly compact: boolean;
  readonly language: "zh" | "en";
  readonly factsLabel: Words;
  values(): Values;
  may(name: string): boolean;
  whyNot(name: string): Name | undefined;
  nameOf(name: string): Words;
  said(name: string, value: unknown): Words | undefined;
  labelOf(name: string, value: unknown): string;
  opened(name: string, close: () => void): Child;
  rowAction(name: string): ToolbarAction | undefined;
  restoredFieldLine(name: string, named: boolean): Child;
  measure(host: HTMLElement, life: Life): void;
}

export function personSignOf(host: RowHost, name: string, value: unknown): { readonly sign?: Child; readonly draw?: (text: string) => Child; readonly icon?: string } {
  if (name === "assignees") {
    if (!Array.isArray(value) || value.length === 0) return { icon: "user" };
    const first = value[0] as { readonly to?: string; readonly person?: string; readonly agent?: string } | undefined;
    if (!first || typeof first !== "object") return { icon: "user" };
    if (first.to === "agent") {
      return {
        sign: h(PersonMark, { name: host.labelOf(name, first), kind: "agent", words: "none" }),
        draw: text => h(PersonMark, { name: text, kind: "agent" }),
      };
    }
    if (first.to === "person" && first.person) {
      const kind = first.person === host.me ? "me" as const : "person" as const;
      return {
        sign: h(PersonMark, { name: host.labelOf(name, first), kind, seal: true, words: "none" }),
        draw: text => h(PersonMark, { name: text, kind, seal: true }),
      };
    }
    return { icon: "user" };
  }
  if (name === "lead") {
    if (typeof value !== "string" || !value) return { icon: "user" };
    const kind = value === host.me ? "me" as const : "person" as const;
    return {
      sign: h(PersonMark, { name: host.labelOf(name, value), kind, seal: true, words: "none" }),
      draw: text => h(PersonMark, { name: text, kind, seal: true }),
    };
  }
  return {};
}

export function buildFactRow(
  host: RowHost,
  said: Name,
  stateProp: Property | null,
  whereProp: Property | null,
  lines: readonly Line[] = [],
  lineWords?: (line: Line) => Words,
  extra: readonly Property[] = [],
  more: readonly string[] = [],
  end?: Child,
): { readonly child: Child; readonly attached: ReadonlySet<string> } {
  const { fields, workspace, compact, language, factsLabel } = host;
  const values = host.values();
  const changes = new Set<string>([
    ...Object.entries(fields).filter(([, field]) => Boolean(field.write)).map(([name]) => name),
    ...whereProp ? ["where"] : [],
  ]);
  const zhRow = rowOf(said, "zh", changes), enRow = rowOf(said, "en", changes);
  const enByField = new Map(enRow.controls.map(one => [one.field, one.text]));
  const zhByField = new Map(zhRow.controls.map(one => [one.field, one.text]));
  const ordered = (language === "en" ? enRow.controls : zhRow.controls).map(one => one.field);
  const controlSet = new Set(ordered.filter(name => name !== "state" && name !== "where"));
  const attachedLines = new Map<string, Line>();
  for (const line of lines) {
    if (line.of && controlSet.has(line.of) && !attachedLines.has(line.of)) attachedLines.set(line.of, line);
  }

  const pair = ({ zh, en }: Name): Words => [zh, en];
  const fillClause = (template: string, lang: "zh" | "en"): string => {
    const idx = lang === "zh" ? 0 : 1;
    return template.replace(/\{([a-zA-Z-]+)\}/g, (_match, place: string, offset: number) => {
      const field = fields[place];
      if (!field) return "";
      const raw = host.said(place, values[place]);
      if (raw) {
        if (lang === "en") {
          return offset === 0 ? raw[1] : ["choice", "day"].includes(controlOf(field.type)) ? insideEn(raw[1]) : raw[1];
        }
        return raw[0];
      }
      const miss = pair(field.empty ?? nameOfField(field, workspace));
      return lang === "en" && offset === 0 ? capEn(miss[1]) : miss[idx];
    });
  };

  const properties: Property[] = [];
  const factOf = (fieldName: string, zhText: string, enText: string, short: boolean): Property | null => {
    const field = fields[fieldName];
    if (!field) return null;
    const rawValue = values[fieldName], hasVal = hasValue(rawValue);
    const attached = attachedLines.get(fieldName);
    const person = personSignOf(host, fieldName, rawValue);
    const sign = person.sign;
    const icon = sign ? undefined : (field.icon ?? person.icon);
    const action = host.rowAction(fieldName);
    const missRaw = pair(field.empty ?? nameOfField(field, workspace));
    const missing: Words = short || fieldName === "assignees" ? [missRaw[0], capEn(missRaw[1])] : [fillClause(zhText, "zh"), fillClause(enText, "en")];

    let shownValue: Words | undefined;
    let tone: Line["tone"];
    if (hasVal) {
      const clausePlaces = placesOf(zhText);
      const baseWords: Words = short
        ? clausePlaces.length <= 1
          ? (host.said(fieldName, rawValue) ?? missing)
          : [
            clausePlaces.map(p => host.said(p, values[p])?.[0]).filter(Boolean).join(" "),
            placesOf(enText).map(p => host.said(p, values[p])?.[1]).filter(Boolean).join(" "),
          ]
        : [fillClause(zhText, "zh"), fillClause(enText, "en")];
      if (attached && lineWords) {
        const [azh, aen] = lineWords(attached);
        shownValue = [`${baseWords[0]}，${azh.replace(/。$/, "")}`, `${baseWords[1]}, ${aen.replace(/\.$/, "")}`];
        tone = attached.tone;
      } else {
        shownValue = baseWords;
      }
    }

    const about = { id: fieldName, name: host.nameOf(fieldName), ...(icon && { icon }) };
    const writable = field.write && host.may(fieldName), locked = field.write && !writable ? host.whyNot(fieldName) : undefined;
    if (writable || locked) return {
      ...about, ...(sign && { sign }),
      ...(shownValue && { value: shownValue }), missing,
      ...(tone && { tone }),
      ...(locked ? { locked: pair(locked) } : action && { action }),
      change: { slip: close => host.opened(fieldName, close) },
    };
    const display = shownValue ?? missing;
    return { ...about, quiet: false, draw: person.draw ? person.draw(display[language === "zh" ? 0 : 1]) : display };
  };
  let addedExtra = false;
  for (const fieldName of ordered) {
    if (fieldName === "state") {
      if (stateProp) properties.push(stateProp);
      if (extra.length) { properties.push(...extra); addedExtra = true; }
      continue;
    }
    if (fieldName === "where") {
      if (whereProp) properties.push(whereProp);
      continue;
    }
    const fact = factOf(fieldName, zhByField.get(fieldName) ?? `{${fieldName}}`, enByField.get(fieldName) ?? `{${fieldName}}`, compact);
    if (fact) properties.push(fact);
  }
  /** A fact without a clause of its own says its name, unless its sign does. */
  for (const fieldName of more) {
    const [zh, en] = host.nameOf(fieldName), signed = fields[fieldName]?.icon !== undefined;
    const fact = factOf(fieldName, signed ? `{${fieldName}}` : `${zh}：{${fieldName}}`, signed ? `{${fieldName}}` : `${en}: {${fieldName}}`, false);
    if (fact) properties.push(fact);
  }

  if (!addedExtra && extra.length) properties.unshift(...extra);
  if (zhRow.quiet || enRow.quiet) {
    properties.push({
      id: "quiet",
      name: factsLabel,
      quiet: true,
      draw: [zhRow.quiet ? fillClause(zhRow.quiet, "zh") : "", enRow.quiet ? fillClause(enRow.quiet, "en") : ""],
    });
  }

  const notes = placesOf(said.en).filter(place => place !== "state" && place !== "where").map(place => host.restoredFieldLine(place, true)).filter(Boolean);
  const measure = h(Native, { key: "facts-measure", mount: (el: HTMLElement, life: Life) => {
    el.hidden = true;
    const at = el.nextElementSibling;
    if (at?.classList.contains("orbit-property-list")) at.setAttribute("role", "row");
    if (el.parentElement) host.measure(el.parentElement, life);
  } });
  const row = properties.length > 0 || end ? h(PropertyList, { key: "facts-row", label: factsLabel, along: "row", properties, ...(end && { end }) }) : null;
  return { child: [measure, row, ...notes], attached: new Set(attachedLines.keys()) };
}
