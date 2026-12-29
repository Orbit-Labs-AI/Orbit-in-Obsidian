import type { Feature, ModuleEntry, WordEntry } from "../registry/types.ts";
import { finder, teamOnlyHits } from "../registry/terms.ts";
import type {
  Audience,
  Bilingual,
  DocFault,
  DocNotice,
  FeatureMeta,
  PageEntry,
  PagesBook,
  PagesCheckInput,
  PagesCheckResult,
  SectionEntry,
} from "./types.ts";

export const AUDIENCES: readonly Audience[] = ["everybody", "team", "maintainer"];

const names = (thing: Bilingual): readonly [string, string] => [thing.en, thing.zh];

export function buildPagesLineMap(rawJson: string): (key: string) => number {
  const lines = new Map<string, number>();
  let area = "";
  let currentPage = "";
  let currentSection = "";
  let inSections = false;
  let inQuestion = false;
  const rows = rawJson.split(/\r?\n/);
  for (let i = 0; i < rows.length; i++) {
    const lineNo = i + 1;
    const text = rows[i]!;
    const topKey = /^  "(groups|top|pages|plain)":/.exec(text);
    if (topKey) {
      area = topKey[1]!;
      currentPage = "";
      currentSection = "";
      inSections = false;
      inQuestion = false;
      lines.set(area, lineNo);
      continue;
    }
    if (area === "groups") {
      const m = /"id":\s*"([^"]+)"/.exec(text);
      if (m) lines.set(`group ${m[1]!}`, lineNo);
      continue;
    }
    if (area === "pages") {
      if (/^      "sections":/.test(text)) {
        inSections = true;
        inQuestion = false;
        continue;
      }
      if (/^      "question":/.test(text)) {
        inQuestion = true;
        if (currentPage) lines.set(`${currentPage}, question`, lineNo);
        continue;
      }
      if (/^    \}/.test(text)) {
        inSections = false;
        inQuestion = false;
        currentPage = "";
        currentSection = "";
        continue;
      }
      if (!inSections && !inQuestion) {
        const m = /^      "id":\s*"([^"]+)"/.exec(text);
        if (m) {
          currentPage = m[1]!;
          lines.set(currentPage, lineNo);
        }
      } else if (inSections) {
        const m = /^          "id":\s*"([^"]+)"/.exec(text);
        if (m && currentPage) {
          currentSection = `${currentPage}#${m[1]!}`;
          lines.set(currentSection, lineNo);
        }
        const feat = /^            "([a-z0-9-]+\.[a-z0-9-]+)"/.exec(text);
        if (feat && !lines.has(feat[1]!)) lines.set(feat[1]!, lineNo);
      }
      continue;
    }
    if (area === "plain") {
      const feat = /^        "([a-z0-9-]+\.[a-z0-9-]+)"/.exec(text);
      if (feat && !lines.has(feat[1]!)) lines.set(feat[1]!, lineNo);
    }
  }
  return (key: string) => lines.get(key) ?? lines.get(key.split("#")[0]!) ?? 1;
}

export function checkPages({
  book,
  modules,
  lists,
  words = [],
  old = [],
  loaded = new Set<string>(),
  written,
  release = false,
  file = "docs/guide/pages.json",
  lineOf = () => 1,
}: PagesCheckInput): PagesCheckResult {
  const faults: DocFault[] = [];
  const warnings: DocNotice[] = [];
  const say = (where: string, what: string, fix = "update docs/guide/pages.json") => {
    faults.push({ file, line: lineOf(where), message: `${where}: ${what}`, fix });
  };

  const known = new Map<string, ModuleEntry>(modules.map(m => [m.id, m]));
  const pages = new Map<string, PageEntry>();
  const groups = new Map(book.groups.map(g => [g.id, g]));
  const sections = new Map<string, SectionEntry & { readonly page: PageEntry }>();
  const owners = new Map<string, string>();
  const features = new Map<string, FeatureMeta>();

  for (const [module, rows] of lists) {
    for (const r of rows) {
      if ((r as Feature & { readonly fate?: string }).fate === "drop") continue;
      features.set(r.id, {
        ...r,
        module,
        hidden: r.solo === "hidden",
        main: r.level !== "advanced",
      });
    }
  }

  const findWord = finder(words);
  const checkText = (where: string, thing: Bilingual, who: Audience) => {
    for (const name of names(thing)) {
      if (!name?.trim()) {
        say(where, "a language is missing", "fill in both en and zh");
        return;
      }
    }
    if (!/\p{Script=Han}|^GitHub$|^Agent$/u.test(thing.zh)) {
      say(where, "the Chinese text holds no Chinese", "write Simplified Chinese in zh");
    }
    if (who === "everybody") {
      for (const hit of teamOnlyHits(words, [{ en: thing.en, zh: thing.zh }])) {
        say(where, `"${hit.as}" belongs to a team, and somebody alone reads this`, "reword without team-only terms");
      }
    }
    for (const name of names(thing)) {
      for (const hit of findWord(name)) {
        if (hit.kind === "not") {
          say(where, `"${hit.name}" is not our word; see ${hit.id} in words.jsonl`, `replace with the preferred term for ${hit.id}`);
        }
      }
    }
  };

  for (const g of book.groups) {
    if (!AUDIENCES.includes(g.for)) {
      say(g.id, "for whom? " + AUDIENCES.join(", "), "set for to everybody, team, or maintainer");
    }
    checkText("group " + g.id, g, g.for);
  }

  for (const page of book.pages) {
    const { id } = page;
    const group = groups.get(page.group);
    if (!/^[a-z]+(-[a-z]+)*$/.test(id) || pages.has(id)) {
      say(id, "the ID is no plain name, or stands twice", "use a unique kebab-case page ID");
    }
    pages.set(id, page);
    if (!group) {
      say(id, `no group "${page.group}"`, "use a group ID defined in groups");
      continue;
    }
    checkText(id, page, group.for);
    checkText(id + ", question", page.question, group.for);
    if (!Number.isInteger(page.lines) || page.lines <= 0) {
      say(id, "how many lines at most?", "set lines to a positive integer");
    }
    if (!page.sections.length) {
      say(id, "no section", "add at least one section to this page");
    }
    if (page.walked !== undefined) {
      if (written && !written.has(id)) {
        say(id, "has a walked commit, but the page is not written yet", "remove walked until the page exists and is walked");
      } else if (!/^[0-9a-f]{7,40}$/.test(page.walked)) {
        say(id, `walked "${page.walked}" is not a Git commit hash`, "set walked to a 7–40 character lowercase hex commit hash");
      }
    }

    for (const s of page.sections) {
      const at = id + "#" + s.id;
      if (sections.has(at)) say(at, "stands twice", "use a unique section ID within the page");
      sections.set(at, { ...s, page });
      if (page.sections.some(other => other !== s && names(other).some((name, i) => name === names(s)[i]))) {
        say(at, "two sections have one heading", "give each section distinct en and zh headings");
      }
      checkText(at, s, s.for);
      if (s.for !== group.for) {
        say(at, `is for ${s.for}, but its page is for ${group.for}`, `change section for to ${group.for}`);
      }
      for (const module of s.from) {
        if (!known.has(module)) say(at, `no module "${module}"`, "use a module ID from registry/modules.jsonl");
      }
      for (const feature of s.owns) {
        const dot = feature.indexOf(".");
        const mod = dot > 0 ? feature.slice(0, dot) : "";
        const key = s.for + " " + feature;
        if (!mod || !known.has(mod)) {
          say(at, `no feature "${feature}"`, "fix the feature ID or remove it from owns");
          continue;
        }
        if (lists.has(mod)) {
          const row = features.get(feature);
          if (!row) {
            say(at, `no feature "${feature}"`, "fix the feature ID or remove it from owns");
            continue;
          }
          if (row.hidden && s.for === "everybody") {
            say(at, feature + " doesn't exist for somebody alone", "move ownership to a team or maintainer page");
          }
        } else if (release) {
          say(at, `${feature}: its module has no list yet`, `land src/modules/${mod}/features.ts before release`);
        }
        if (owners.has(key)) {
          say(at, `${feature} is owned by ${owners.get(key)} already`, "keep each feature under one owning section per audience");
        } else {
          owners.set(key, at);
        }
      }
    }
  }

  const above = (id: string): Set<string> => {
    const all = new Set<string>();
    const next = [...(pages.get(id)?.adds ?? [])];
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      if (!all.has(at)) {
        all.add(at);
        next.push(...(pages.get(at)?.adds ?? []));
      }
    }
    return all;
  };

  for (const { id, group, adds } of book.pages) {
    const who = groups.get(group)?.for;
    if (who === "everybody" ? Boolean(adds?.length) : !adds?.length) {
      say(
        id,
        who === "everybody" ? "a page for everybody adds to nothing" : "to which page does it add something?",
        who === "everybody" ? "remove adds from this everybody page" : "list the common page IDs in adds",
      );
    }
    for (const other of adds ?? []) {
      if (!pages.has(other) || other === id) {
        say(id, `adds to "${other}", which is no other page`, "reference an existing other page ID in adds");
      }
    }
  }

  for (const [at, s] of sections) {
    for (const to of s.see ?? []) {
      const target = sections.get(to);
      if (!target) {
        say(at, `links to "${to}", which isn't there`, "point see to an existing page#section");
      } else if (AUDIENCES.indexOf(target.for) > AUDIENCES.indexOf(s.for)) {
        say(at, `leads somebody to ${to}, which isn't for him`, "remove the link to a narrower audience");
      }
    }
  }

  for (const who of AUDIENCES) {
    const topList = book.top[who] ?? [];
    if (topList.length !== 3) say("top", who + " needs three pages", `list exactly three page IDs under top.${who}`);
    for (const id of topList) {
      const page = pages.get(id);
      const groupFor = page ? groups.get(page.group)?.for : undefined;
      if (!page || !groupFor || AUDIENCES.indexOf(groupFor) > AUDIENCES.indexOf(who)) {
        say("top", `${id} is no page for ${who}`, `pick a page whose audience fits ${who}`);
      }
    }
  }

  const plain = new Map<string, string>();
  for (const { why, features: list } of book.plain) {
    if (!why?.trim()) say("plain", "a reason is missing", "write why these features need no guide section");
    for (const id of list) {
      const dot = id.indexOf(".");
      const mod = dot > 0 ? id.slice(0, dot) : "";
      if (!mod || !known.has(mod)) {
        say("plain", `no feature "${id}"`, "remove or correct the feature ID in plain");
      } else if (lists.has(mod) && !features.has(id)) {
        say("plain", `no feature "${id}"`, "remove or correct the feature ID in plain");
      } else if (!lists.has(mod) && release) {
        say("plain", `${id}: its module has no list yet`, `land src/modules/${mod}/features.ts before release`);
      }
      if (plain.has(id)) say("plain", id + " stands twice", "list each plain feature only once");
      plain.set(id, why);
      if (!lists.has(mod)) {
        const common = owners.get("everybody " + id);
        if (common) say(id, `is plain, but ${common} owns it`, "either keep it in plain or in owns, not both");
      }
    }
  }

  const counted = { owned: 0, plain: 0 };
  for (const [id, row] of features) {
    const common = owners.get("everybody " + id);
    const added = AUDIENCES.slice(1).map(who => owners.get(who + " " + id)).filter((x): x is string => Boolean(x));
    const owned = row.hidden ? added.length > 0 : Boolean(common);
    if (plain.has(id) && (row.hidden ? added.length > 0 : Boolean(common))) {
      say(id, `is plain, but ${common ?? added[0]} owns it`, "either keep it in plain or in owns, not both");
    }
    if (row.main && known.get(row.module)?.shown) {
      if (owned) {
        counted.owned += 1;
      } else if (plain.has(id)) {
        counted.plain += 1;
      } else if (loaded.has(row.module) || release) {
        say(
          id,
          "has no owner and isn't plain" + (loaded.has(row.module) ? "" : " (module not in the package yet)"),
          `add ${id} to a section's owns or to plain in docs/guide/pages.json`,
        );
      } else {
        warnings.push({
          file,
          line: lineOf("pages"),
          message: `${id}: has no owner and isn't plain (module ${row.module} not in the package yet)`,
        });
      }
    }
    if (!row.hidden && common) {
      const commonPage = common.split("#")[0]!;
      for (const at of added) {
        const addedPage = at.split("#")[0]!;
        if (!above(addedPage).has(commonPage)) {
          say(
            at,
            `adds to ${id}, but its page doesn't add to ${commonPage}`,
            `add "${commonPage}" to adds of page "${addedPage}"`,
          );
        }
      }
    }
  }

  const touched = new Set<string>(
    [...sections.values()].flatMap(s => [...s.from, ...s.owns.map(id => id.split(".")[0]!)]),
  );
  for (const m of modules) {
    if (m.shown && !touched.has(m.id)) {
      say(m.id, "no section is waiting for this module", `add "${m.id}" to a section's from or owns in docs/guide/pages.json`);
    }
  }
  for (const name of old) {
    if (!book.pages.some(p => p.old.includes(name))) {
      say(name, "no page takes this old page over", `add "${name}" to the old list of its successor page`);
    }
  }
  for (const p of book.pages) {
    for (const name of p.old) {
      if (old.length && !old.includes(name)) {
        say(p.id, `no old page "${name}"`, "remove the unknown old page name");
      }
    }
  }

  return { faults, warnings, counted, sections, features };
}

const waits = (s: SectionEntry, loaded: ReadonlySet<string>): string[] => s.from.filter(m => !loaded.has(m));
const when = (s: SectionEntry, loaded: ReadonlySet<string>): string => {
  const pending = waits(s, loaded);
  return pending.length ? "waits for " + pending.join(", ") : "now";
};

export function renderSheet(
  page: PageEntry,
  book: PagesBook,
  { features, loaded, open }: {
    readonly features: ReadonlyMap<string, FeatureMeta>;
    readonly loaded: ReadonlySet<string>;
    readonly open: ReadonlySet<string>;
  },
): string {
  const audience = book.groups.find(g => g.id === page.group)?.for ?? "everybody";
  const out = [
    `# ${page.en} · ${page.zh}`,
    "",
    `${page.question.en} ${page.question.zh}`,
    "",
    `File ${page.id}.md and ${page.id}.zh-CN.md, for ${audience}, at most ${page.lines} lines.${page.adds ? ` It says only what is added to ${page.adds.join(", ")}.` : ""}${page.old.length ? ` Facts that still hold come from the old page ${page.old.join(", ")}.` : ""}`,
  ];
  for (const s of page.sections) {
    out.push(
      "",
      `## ${s.en} · ${s.zh}`,
      "",
      [
        `${when(s, loaded)}.`,
        s.says,
        s.platforms ? "Platforms: " + s.platforms : "",
        s.see ? `Link, don't tell: ${s.see.join(", ")}.` : "",
      ].filter(Boolean).join(" "),
      "",
    );
    for (const id of s.owns) {
      const f = features.get(id);
      if (!f) {
        out.push(`- ${id} (module list not in repository yet)`);
        continue;
      }
      const soloNote = f.solo?.startsWith("changed")
        ? ` ${s.for === "everybody" ? "Alone: " : "Without a team it is: "}${f.solo.slice(9)}.`
        : "";
      const platNote = f.platforms && f.platforms !== "all" ? " Platforms: " + JSON.stringify(f.platforms) : "";
      out.push(
        `- ${id} · ${f.en} · ${f.zh}${open.has(id) ? " (NOT DECLARED IN THE PACKAGE: look whether it is there, else leave it out)" : ""}. ${f.what}${soloNote}${platNote}`,
      );
    }
  }
  return out.join("\n");
}

export function renderTables(book: PagesBook, loaded: ReadonlySet<string>): Map<Audience, string> {
  const cell = (text: string) => text.replaceAll("|", "\\|");
  const table = (who: Audience): string => {
    const team = who !== "everybody";
    const groupList = book.groups.filter(g => g.for === who);
    return [
      `| ID | Title | Question | Sections, in order; *italic*: waits for a module | Lines |${team ? " Adds to |" : ""} Old pages |`,
      `| --- | --- | --- | --- | ---: |${team ? " --- |" : ""} --- |`,
      ...groupList.flatMap(g => book.pages.filter(p => p.group === g.id)).map(
        p => `| \`${p.id}\` | ${p.en}, ${p.zh} | ${cell(p.question.en)} | ${p.sections.map(s => waits(s, loaded).length ? `*${s.en}*` : s.en).join("; ")} | ${p.lines} |${team ? ` ${(p.adds ?? []).map(a => `\`${a}\``).join(", ")} |` : ""} ${p.old.join(", ") || "none"} |`,
      ),
    ].join("\n");
  };
  return new Map(AUDIENCES.map(who => [who, table(who)]));
}
