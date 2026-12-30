import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { orbitSkillNames } from "../../scripts/guide-pack.ts";
import { modules } from "../../src/modules/index.ts";
import { drivers, type DriverData } from "../../src/contracts/agent.ts";
import { taskModule } from "../../src/contracts/task.ts";
import { isSideEffectFreeRead } from "../../src/contracts/tool.ts";

type Language = "en" | "zh";

interface ParsedSkill {
  readonly name: string;
  readonly description: string;
  readonly needs: readonly string[];
  readonly body: string;
}

const root = join(import.meta.dirname, "../..");
const skillsDir = join(root, "skills");
const bundledSkillsDir = join(skillsDir, "obsidian-skills");
const expectedBundledFiles = [
  "LICENSE",
  "json-canvas/SKILL.md",
  "json-canvas/references/EXAMPLES.md",
  "obsidian-bases/SKILL.md",
  "obsidian-bases/references/FUNCTIONS_REFERENCE.md",
  "obsidian-markdown/SKILL.md",
  "obsidian-markdown/references/CALLOUTS.md",
  "obsidian-markdown/references/EMBEDS.md",
  "obsidian-markdown/references/PROPERTIES.md",
] as const;

const registryModules = new Set<string>(
  readFileSync(join(root, "registry/modules.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(line => (JSON.parse(line) as { id: string }).id),
);

const wiredContracts = modules.map(entry => entry.of);
const contractById = new Map(wiredContracts.map(of => [of.id, of]));
const declaredIds = new Map<string, string>();
for (const of of wiredContracts) {
  for (const op of Object.values(of.operations ?? {})) declaredIds.set(op.id, of.id);
  for (const cmd of Object.values((of as { commands?: Record<string, { id: string }> }).commands ?? {})) declaredIds.set(cmd.id, of.id);
  const rawSettings = (of as { settings?: Record<string, { id: string }> | readonly { id: string }[] }).settings;
  if (rawSettings) {
    for (const setting of Array.isArray(rawSettings) ? rawSettings : Object.values(rawSettings)) {
      declaredIds.set(setting.id, of.id);
    }
  }
}

const operations = new Map(wiredContracts.flatMap(of => Object.values(of.operations ?? {}).map(op => [op.id, op] as const)));
const driverCalls = new Set(wiredContracts.flatMap(of => (of.gives ?? []).flatMap(gift =>
  gift.to === drivers && "data" in gift ? [(gift.data as DriverData).sends] : [])));

function checkCalls(body: string): string[] {
  const faults: string[] = [];
  for (const [, id, example] of body.matchAll(/`([a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)`(?: `(\{[^`]*\})`)?/g)) {
    const op = operations.get(id!);
    if (!op) faults.push(`${id}: not an operation`);
    else if (op.agent === "never" || driverCalls.has(op) || op.does === "write" && op.silent
      || op.does === "read" && !isSideEffectFreeRead(op)
      || op.does !== "read" && /^(tool|ops)\./.test(op.id)) faults.push(`${id}: not callable by an agent`);
    else if (!example) faults.push(`${id}: missing input example`);
    else {
      const input = JSON.parse(example);
      const result = op.input.check(input);
      if (!result.ok) faults.push(`${id}: ${JSON.stringify(result.mistakes)}`);
      if (id === "docmodel.patch" && (input.dryRun || "key" in input)) faults.push(`${id}: Orbit supplies the preview and retry key`);
    }
  }
  return faults;
}

const blockPattern = /<!-- with: (\S+) -->\n([\s\S]*?)<!-- end -->\n/g;
const notePattern = /<!-- note: (\S+) -->/g;
const dottedPattern = /(?<![\w./-])([a-z][a-z-]*\.[a-z][a-z-]*)(?![\w(])/g;

function parse(text: string): ParsedSkill {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, "skill file must start with YAML frontmatter");
  const head = match[1]!;
  const body = match[2]!;
  const field = (key: string) => new RegExp(`^${key}: (.*)$`, "m").exec(head)?.[1]?.trim() ?? "";
  const rawNeeds = field("needs");
  assert.match(rawNeeds, /^\[.*\]$/, "needs must be a YAML list");
  const inner = rawNeeds.slice(1, -1).trim();
  const needs = inner ? inner.split(",").map(item => item.trim()).filter(Boolean) : [];
  return { name: field("name"), description: field("description"), needs, body };
}

function shape(text: string): string {
  return parse(text)
    .body
    .split("\n")
    .filter(line => line.trim())
    .map(line => /^(#+|\s*-|\s*\d+\.|<!--.*-->)/.exec(line)?.[0] ?? "p")
    .join(" ");
}

function codeSpans(text: string): string {
  return [...parse(text).body.matchAll(/`([^`]+)`/g)].map(match => match[1]).sort().join(" ");
}

function served(
  text: string,
  on: (module: string) => boolean,
  language: Language,
  fallbackNote?: (module: string) => string,
): string | null {
  const { needs, body } = parse(text);
  if (!needs.every(on)) return null;
  const rendered = body
    .replace(blockPattern, (_, module: string, part: string) => (on(module) ? part : ""))
    .replace(notePattern, (_, module: string) => {
      const rawSkill = contractById.get(module)?.skill;
      const note = (typeof rawSkill === "string" ? rawSkill : rawSkill?.[language]) ?? fallbackNote?.(module);
      if (needs.includes(module)) {
        assert.ok(typeof note === "string" && note.length > 0, `missing skill note for ${module} (${language})`);
      }
      return note ?? "";
    });
  return rendered.trim() + "\n";
}

function findFaults(en: string, zh: string, expectedName?: string): string[] {
  const faults: string[] = [];
  const parsedEn = parse(en);
  const parsedZh = parse(zh);
  if (expectedName && (parsedEn.name !== expectedName || parsedZh.name !== expectedName)) {
    faults.push(`name does not match ${expectedName}`);
  }
  if (parsedEn.name !== parsedZh.name || parsedEn.needs.join(",") !== parsedZh.needs.join(",")) {
    faults.push("the two heads differ");
  }
  if (!parsedEn.description || !parsedZh.description) {
    faults.push("missing description");
  }
  for (const [language, parsed] of [["en", parsedEn], ["zh", parsedZh]] as const) {
    for (const id of parsed.needs) {
      if (!registryModules.has(id)) faults.push(`${language}: unknown needed module ${id}`);
      if (!contractById.has(id)) faults.push(`${language}: needed module ${id} is not wired`);
    }
    const openWith = [...parsed.body.matchAll(/<!-- with: (\S+) -->/g)].length;
    const closeWith = [...parsed.body.matchAll(/<!-- end -->/g)].length;
    const matchedBlocks = [...parsed.body.matchAll(blockPattern)].length;
    if (openWith !== closeWith || matchedBlocks !== openWith) {
      faults.push(`${language}: unmatched or malformed <!-- with --> / <!-- end --> block`);
    }
    const checkSlice = (slice: string, allowed: readonly string[]) => {
      for (const [, id] of slice.matchAll(/`([^`]+)`/g)) {
        for (const [, dotted] of id!.matchAll(dottedPattern)) {
          const owner = declaredIds.get(dotted!);
          if (!owner) faults.push(`${language}: no declared operation/command/setting ${dotted}`);
          else if (!allowed.includes(owner)) faults.push(`${language}: ${dotted} stands outside "with: ${owner}"`);
          else if (operations.get(dotted!)?.when?.workspace === "team" && !allowed.includes("team")) {
            faults.push(`${language}: ${dotted} stands outside "with: team"`);
          }
        }
      }
      for (const [, module] of slice.matchAll(notePattern)) {
        if (!registryModules.has(module!)) faults.push(`${language}: unknown note module ${module}`);
        if (!allowed.includes(module!)) faults.push(`${language}: note of ${module} stands outside its module`);
        const wired = contractById.get(module!);
        if (parsed.needs.includes(module!) && wired && !wired.skill) {
          faults.push(`${language}: required wired module ${module} has no skill note`);
        }
      }
      if (["work-on-task", "answer-call"].includes(parsed.name) && !allowed.includes("comment")) {
        if (/\bthreads?\b|讨论/.test(slice)) faults.push(`${language}: threads are named outside "with: comment"`);
      }
    };
    const core = parsed.body.replace(blockPattern, "");
    checkSlice(core, parsed.needs);
    for (const [, module, part] of parsed.body.matchAll(blockPattern)) {
      if (module !== "team" && !registryModules.has(module!)) {
        faults.push(`${language}: unknown with module ${module}`);
      }
      checkSlice(part!, [...parsed.needs, module!]);
    }
  }
  if (shape(en) !== shape(zh)) faults.push("the two languages have different blocks");
  if (codeSpans(en) !== codeSpans(zh)) faults.push("the two languages name different things");
  return faults;
}

function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])
    .sort();
}

test("the skills directory contains exactly the expected bilingual pairs", () => {
  const actual = readdirSync(skillsDir).sort();
  const expected = [...orbitSkillNames.flatMap(name => [`${name}.md`, `${name}.zh-CN.md`]), "obsidian-skills"].sort();
  assert.deepEqual(actual, expected);
  for (const name of orbitSkillNames) {
    assert.ok(existsSync(join(skillsDir, `${name}.md`)));
    assert.ok(existsSync(join(skillsDir, `${name}.zh-CN.md`)));
  }
});

test("bundled MIT Obsidian format skills keep their exact nine files and license", () => {
  assert.deepEqual(listFiles(bundledSkillsDir), [...expectedBundledFiles]);
  const license = readFileSync(join(bundledSkillsDir, "LICENSE"), "utf8");
  assert.ok(license.includes("Copyright (c) 2026 Steph Ango (@kepano)"));
  assert.ok(license.includes("Permission is hereby granted, free of charge"));
  for (const rel of listFiles(bundledSkillsDir)) {
    assert.notEqual(rel.toLowerCase(), "readme.md");
    assert.doesNotMatch(readFileSync(join(bundledSkillsDir, rel), "utf8"), /AGPL/i, rel);
  }
});

for (const name of orbitSkillNames) {
  test(`${name}: EN and ZH match, reference only live IDs, and stay within scope`, () => {
    const en = readFileSync(join(skillsDir, `${name}.md`), "utf8");
    const zh = readFileSync(join(skillsDir, `${name}.zh-CN.md`), "utf8");
    assert.deepEqual(findFaults(en, zh, name), []);
    for (const text of [en, zh]) assert.deepEqual(checkCalls(parse(text).body), []);
    assert.ok(en.endsWith("\n") && zh.endsWith("\n"), `${name} must end with a newline`);
  });
}

test("served() toggles required and optional modules cleanly in both languages", () => {
  for (const name of orbitSkillNames) {
    const en = readFileSync(join(skillsDir, `${name}.md`), "utf8");
    const zh = readFileSync(join(skillsDir, `${name}.zh-CN.md`), "utf8");
    const { needs, body } = parse(en);
    const optionals = [...new Set([...body.matchAll(blockPattern)].map(match => match[1]!))];
    for (const [language, text] of [["en", en], ["zh", zh]] as const) {
      for (const req of needs) {
        assert.equal(served(text, id => id !== req, language), null, `${name} should hide when ${req} is off`);
      }
      const base = served(text, id => needs.includes(id), language);
      assert.ok(base && !base.includes("<!--"), `${name} (${language}) left raw markers with optionals off`);
      const wiredAndTeam = served(
        text,
        id => id === "team" || Boolean(contractById.get(id)),
        language,
      );
      assert.ok(wiredAndTeam && !wiredAndTeam.includes("<!--"), `${name} (${language}) left raw markers with wired modules on`);
      const allOn = served(text, () => true, language, module => `[${module} note]`);
      assert.ok(allOn && !allOn.includes("<!--"), `${name} (${language}) left raw markers with all modules on`);
      for (const opt of optionals) {
        const withoutOpt = served(
          text,
          id => id !== opt,
          language,
          module => `[${module} note]`,
        );
        assert.ok(withoutOpt && !withoutOpt.includes("<!--"), `${name} (${language}) failed with ${opt} off`);
      }
    }
  }
  for (const language of ["en", "zh"] as const) {
    const text = readFileSync(join(skillsDir, `work-on-task${language === "en" ? "" : ".zh-CN"}.md`), "utf8");
    const noComment = served(text, id => id !== "comment", language)!;
    assert.ok(!/comment|thread|评论|讨论/.test(noComment), noComment);
    const remember = readFileSync(join(skillsDir, `remember${language === "en" ? "" : ".zh-CN"}.md`), "utf8");
    assert.doesNotMatch(served(remember, id => id !== "team", language)!, /`lent`/);
    assert.match(served(remember, () => true, language)!, /`lent`/);
  }
});

test("skill examples reject silent changes, invalid fields and caller-controlled patch previews", () => {
  assert.match(checkCalls('`agent.stop-part` `{"part":"part:1"}`').join(), /not callable/);
  assert.match(checkCalls('`task.update` `{"tasks":["task:1"],"set":{"status":"in-progress"}}`').join(), /status/);
  assert.match(checkCalls('`docmodel.patch` `{"file":"Plan.md","edits":[],"dryRun":true}`').join(), /preview/);
});

test("work-on-task matches live task contract field names", () => {
  const en = readFileSync(join(skillsDir, "work-on-task.md"), "utf8");
  const getTaskFields = Object.keys(taskModule.operations.getTask.output.fields);
  const getDescFields = Object.keys(taskModule.operations.getDescription.output.fields);
  const updateFields = Object.keys(taskModule.operations.updateTask.input.fields);
  const submitFields = Object.keys(taskModule.operations.submitTask.input.fields);
  for (const field of ["step", "mayNot", "waiting", "partial", "files", "threads", "revision"]) {
    assert.ok(getTaskFields.includes(field), `task.get output missing ${field}`);
    assert.ok(en.includes(`\`${field}\``), `work-on-task.md missing ${field}`);
  }
  const fieldsShape = (taskModule.operations.getTask.output.fields.fields as unknown as { of?: { fields?: Record<string, unknown> } }).of?.fields;
  assert.ok(fieldsShape && "descriptionPreview" in fieldsShape, "task.get fields missing descriptionPreview");
  assert.ok(en.includes("`descriptionPreview`"));
  for (const field of ["digest", "clashes"]) {
    assert.ok(getDescFields.includes(field), `task.get-description missing ${field}`);
    assert.ok(en.includes(`\`${field}\``), `work-on-task.md missing ${field}`);
  }
  assert.ok(updateFields.includes("descriptionDigest") && en.includes("`descriptionDigest`"));
  assert.ok(submitFields.includes("report") && en.includes("`report`"));
});

const sampleEn = readFileSync(join(skillsDir, "work-on-task.md"), "utf8");
const sampleZh = readFileSync(join(skillsDir, "work-on-task.zh-CN.md"), "utf8");
for (const [label, patch, expected] of [
  ["mismatched frontmatter name", (en: string) => en.replace("name: work-on-task", "name: wrong"), /heads differ/],
  ["misspelled module", (en: string) => en.replace("`task.update`", "`tasx.update`"), /no declared operation/],
  ["misspelled operation", (en: string) => en.replace("`task.get-description`", "`task.get-descripton`"), /no declared operation/],
  ["operation outside its module", (en: string) => en + "\nCheck `decision.list`.\n", /decision\.list stands outside/],
  ["team operation outside a team", (en: string) => en + "\nCheck `task.set-permission`.\n", /task\.set-permission stands outside "with: team"/],
  ["note outside its module", (en: string) => en + "\n<!-- note: decision -->\n", /note of decision stands outside/],
  ["thread word outside with: comment", (en: string) => en.replace("Read the notes in", "Read the thread and the notes in"), /threads are named outside/],
  ["unclosed with block", (en: string) => en + "\n<!-- with: comment -->\nExtra.\n", /unmatched or malformed/],
] as const) {
  test(`fault checker catches ${label}`, () => {
    assert.match(findFaults(patch(sampleEn), sampleZh).join("\n"), expected);
  });
}
