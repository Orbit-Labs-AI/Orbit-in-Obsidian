import { identityChanged, identityReads } from "../../../../src/contracts/identity.ts";
import { handOver, listChanges, listRuns, tidyAll, type Look, type Tidied, updatePeople, updateProperties, type About, type PropertyHost, type PropertyPlace, type PropertyValues } from "../../../../src/contracts/property.ts";
import type { Context, Operation, Stay } from "../../../../src/kernel/index.ts";
import { fields } from "../../../../src/modules/property/fields.ts";
import { windowFor } from "../../../../src/modules/property/window.ts";
import type { Desk, Member, Rules, Scheme } from "../../../../src/modules/property/parts.ts";
import { probeBorrowed } from "../../../../src/platform/borrowed.ts";
import { createObsidianProperties } from "../../../../src/platform/services/properties.ts";
import { screens } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };
import { headOf, Note, Obsidian } from "./obsidian.ts";
import { listOf, read } from "./read.ts";

type Lists = Readonly<Record<string, readonly string[] | string>>;
const textOf = (lists: Lists, body = "# Delta") => `---\n${Object.entries(lists).map(([name, value]) => `${name}: ${typeof value === "string" ? value : `[${value.join(", ")}]`}`).join("\n")}\n---\n${body}\n`;

function wear(name: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
}

export function start() {
  const asked = new URLSearchParams(location.search), team = asked.get("team") !== null, around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), app = new Obsidian();
  wear(asked.get("theme") ?? "orbit-light");
  const ends = new AbortController(), calls: { readonly by: string; readonly input: unknown }[] = [], kinds: string[] = [], problems: string[] = [];
  const settings = { scheme: (team ? "seven" : "four") as Scheme, refuse: null as string | null, may: true, wait: 0, late: 0, quiet: false }, again: (() => void)[] = [], rights: (() => void)[] = [];
  const signals = new EventTarget();
  let members: readonly Member[] = [{ key: "ben", name: "Ben Lind", left: false }, { key: "ada", name: "Ada Okafor", left: false }, { key: "marta", name: "Marta Silva", left: false }, { key: "gus", name: "Gus Nan", left: true }];
  const host: PropertyHost = createObsidianProperties({
    app: app as never, borrowed: probeBorrowed(app, { desktop: false }), headOf, signal: ends.signal,
    registerPropertyType: (name, kind) => { kinds.push(`${name} ${kind}`); }, report: error => { problems.push(String(error)); },
  });
  const change = (note: Note, name: string, set: readonly string[] | string) => {
    const now = headOf(note.data).read()!, lists = Object.fromEntries(Object.entries({ ...now, [name]: set }).map(([key, value]) => [key, Array.isArray(value) ? value.map(String) : String(value ?? "")]));
    const text = textOf(lists, note.data.split("\n---\n")[1]!.trim());
    if (settings.quiet) note.bring(text); else note.write(text);
  };
  async function answer(by: Operation<any, any, any>, given: Record<string, any>): Promise<{ readonly out: About }> {
    const checked = by.input.check(given, "") as unknown as { readonly path: string };
    calls.push({ by: by.id, input: given });
    if (!checked) throw new Error("the contract takes no such input");
    await new Promise(done => setTimeout(done, settings.wait));
    if (settings.refuse) throw Object.assign(new Error(settings.refuse), { says: { zh: settings.refuse, en: settings.refuse } });
    const note = app.notes.find(({ file }) => file.path === given["path"])!, apply = (name: string, list: { add?: string[]; remove?: string[] }) => {
      const before = listOf(headOf(note.data).read()![name]) ?? [];
      change(note, name, [...before.filter(one => !list.remove?.includes(one)), ...(list.add ?? []).filter(one => !before.includes(one))]);
    };
    if (given["authors"]) apply("Author", given["authors"]);
    if (given["reviewers"]) apply("Reviewer", given["reviewers"]);
    if (given["agents"]) apply("Agent", given["agents"]);
    if (given["to"]) change(note, "Owner", given["to"]);
    const out = read(note.file.path, settings.scheme, headOf(note.data).read()!);
    await new Promise(done => setTimeout(done, settings.late));
    return { out };
  }
  const no = { yes: false, code: "right", says: { zh: "没有编辑权限", en: "you may not edit it" } } as const;
  const stay = {
    me: "ada", signal: ends.signal, workspace: { kind: team ? "team" : "solo", name: "Lab" }, setting: () => settings.scheme,
    settings: (_: unknown, show: () => void) => { again.push(show); show(); return () => {}; }, rights: (show: () => void) => { rights.push(show); return () => {}; },
    items: (_: typeof identityReads, show: (items: readonly unknown[]) => void) => { show([{ code: { localAgents: () => [{ id: "a", name: "AlphainO", answers: true }, { id: "c", name: "Claude Code", answers: true }] } }]); return () => {}; },
    may: (by: { readonly id: string }) => settings.may && [updatePeople, updateProperties, handOver].some(({ id }) => id === by.id) ? { yes: true } : no,
    on: (signal: typeof identityChanged, show: () => void) => signals.addEventListener(signal.id, show, { signal: ends.signal }),
    call: answer,
  } as unknown as Stay;
  const context = { ...stay, has: () => true, use: (of: unknown) => of === screens ? { host: around.host, stay: () => stay } : undefined, defer() {} } as unknown as Context;
  const desk: Desk = {
    context, host, notes: new Promise(() => {}), members: () => team ? members : [], schemeOf: () => settings.scheme, isLeftAlone: path => path.startsWith("Templates/"),
    rules: { read: ({ path, scheme }: { path: string; scheme: Scheme }, values: PropertyValues) => read(path, scheme, values) } as unknown as Rules,
  };
  const bench = {
    app, host, calls, kinds, problems, settings, errors: around.errors, speak: around.speak, wear, textOf, change, fields: () => fields(desk), end: () => ends.abort(),
    tidy(preview: Look, result?: Tidied, changed?: Look) {
      const screen = { host: around.host, el: document.body.appendChild(document.createElement("div")), signal: ends.signal, input: {}, title() {}, close() {}, pressed: () => undefined };
      const caller = {
        ...stay, by: { person: stay.me }, leaving() {},
        call(op: Operation, input: { removeProperties?: string[] }) {
          const out = op.id === listRuns.id ? { runs: [] } : op.id === listChanges.id ? (input.removeProperties ? changed : preview) : op.id === tidyAll.id ? result : null;
          if (!out) throw new Error(op.id);
          return Object.assign(Promise.resolve({ out }), { async *[Symbol.asyncIterator]() {} });
        },
      };
      return windowFor(context).draw(screen, caller as unknown as Stay);
    },
    rename(key: string, name: string) {
      members = members.map(member => member.key === key ? { ...member, name } : member);
      signals.dispatchEvent(new Event(identityChanged.id));
    },
    open: (path: string, lists: Lists) => app.open(path, textOf(lists)), again: () => { for (const show of again) show(); }, turn: () => { for (const show of rights) show(); },
    /** A plain drawing, for what the host promises to anybody. */
    draw(names: readonly string[], takes = (_: string, __: PropertyValues, ___: string) => true, signal = ends.signal) {
      const heard: { readonly name: string; readonly path: string; readonly values: PropertyValues[]; readonly place: PropertyPlace }[] = [];
      host.draw(names, takes, (place, name) => { const one = { name, path: place.path, values: [] as PropertyValues[], place }; heard.push(one); place.follow(values => { one.values.push(values); }); place.el.append(Object.assign(document.createElement("button"), { textContent: name })); }, signal);
      return heard;
    },
  };
  Object.assign(window, { property: bench });
  return bench;
}
export type Bench = ReturnType<typeof start>;
