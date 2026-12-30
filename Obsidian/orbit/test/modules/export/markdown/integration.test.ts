import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import test from "node:test";
import { inflateRawSync, crc32 } from "node:zlib";
import { registeredFiles } from "../../../../src/contracts/document.ts";
import { copyMarkdown, getMarkdown, markdownOperations } from "../../../../src/contracts/export.ts";
import { noteLinks } from "../../../../src/contracts/lifecycle.ts";
import { clipboard, type ClipboardData } from "../../../../src/contracts/services.ts";
import { contract, implement, offer, operation, shape, text, maybe, type Module, type Setup } from "../../../../src/kernel/index.ts";
import { drawMarkdownLook, markdownAlerts } from "../../../../src/modules/export/markdown/look.ts";
import { archive } from "../../../../src/modules/export/markdown/archive.ts";
import { makeBundle, type MarkdownSource, type MarkdownTools } from "../../../../src/modules/export/markdown/bundle.ts";
import { markdownFor } from "../../../../src/modules/export/markdown/copy.ts";
import type { BundleWatch } from "../../../../src/modules/export/markdown/parts.ts";
import { ExportModule } from "../../../../src/modules/export/module.ts";
import { ExportSession } from "../../../../src/modules/export/session.ts";
import { createMarkdownPlace } from "../../../../src/platform/markdown-place.ts";
import { outgo } from "../../../../src/shared/outgoing.ts";
import { join, slugs, travel } from "../../../../src/shared/travel.ts";
import type { Picked } from "../../../../src/ui/host.ts";
import { World } from "../../../kit/world/world.ts";
import { Desk } from "../../docmodel/desk.ts";
import { createMockPdfWorld } from "../helpers/pdf-host.ts";

const realTools: MarkdownTools = { outgo, travel, slugs, join };
const noteRef = (path: string) => ({ path, basename: path.split("/").at(-1)!.slice(0, -3), extension: "md", kind: "note" as const });
const watch: BundleWatch = { signal: new AbortController().signal, onProgress() {} };
const tinyPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const tinyPdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10]);

function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true), u32 = (i: number) => view.getUint32(i, true);
  const end = bytes.length - 22;
  assert.equal(u32(end), 0x06054b50);
  const count = u16(end + 10);
  let cursor = u32(end + 16);
  const entries = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    assert.equal(u32(cursor), 0x02014b50);
    assert.equal(u16(cursor + 8) & 0x800, 0x800);
    const offset = u32(cursor + 42), nameLen = u16(cursor + 28);
    assert.equal(u32(offset), 0x04034b50);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLen));
    const start = offset + 30 + nameLen + u16(offset + 28);
    const body = inflateRawSync(bytes.subarray(start, start + u32(cursor + 20)));
    assert.equal(crc32(body), u32(cursor + 16));
    assert.equal(body.length, u32(cursor + 24));
    entries.set(name, new Uint8Array(body));
    cursor += 46 + nameLen + u16(cursor + 30) + u16(cursor + 32);
  }
  assert.equal(cursor, end);
  return entries;
}

test("export.markdown: real outgo + travel resolve nested referrers, labels, width images, PDFs, callouts, CJK bold, and scrub all private data", { tags: ["export.markdown", "export.markdown-look", "export.redact"] }, async () => {
  const hidden = new Set(["Diary/Secret.md", "Diary/SecretPic.png"]);
  const opened: string[] = [];
  const guideText = [
    "---",
    "author: Lin",
    "secret_token: CANARY_PROP_99",
    "---",
    "",
    "# 港口指南",
    "",
    "**结论：**黑腹滨鹬在==十一月==到达^[观测记录]。",
    "",
    "- [/] 核对潮汐",
    "",
    "> [!warning]- 冬季开放",
    "> 仅开放东侧泊位。",
    "",
    "![[Details]]",
    "",
    "参考 [[OtherShared|Public Link]] 与 [[Diary/Secret|CANARY_LINK_LABEL]]。",
    "",
    "官网 https://orbit.example.org/guide 与 [本地](file:///Users/me/Vault/doc.pdf) 与 [应用](obsidian://open?vault=SecretVault&file=x)。",
    "",
    "%%CANARY_COMMENT%%",
    "",
    "```mermaid",
    "graph TD; A-->B;",
    "```",
  ].join("\n");
  const detailsText = [
    "---",
    "nested_secret: CANARY_NESTED_PROP",
    "---",
    "码头实景 ![[photo.png|pier view|320]] 与 ![[handbook.pdf]]。",
    "私密链接 [[Diary/Secret|CANARY_NESTED_LABEL]] 与 ![[Diary/SecretPic.png|CANARY_ALT]]。",
    "%%CANARY_NESTED_COMMENT%%",
  ].join("\n");
  const notes = new Map([
    ["Port/Guide.md", guideText],
    ["Coast/Details.md", detailsText],
    ["Port/OtherShared.md", "# Shared"],
    ["Diary/Secret.md", "# CANARY_PRIVATE_BODY"],
  ]);
  const binaries = new Map<string, Uint8Array>([
    ["Coast/photo.png", tinyPng],
    ["Coast/handbook.pdf", tinyPdf],
    ["Port/photo.png", new Uint8Array([9, 9, 9])],
    ["Diary/SecretPic.png", new Uint8Array([7, 7, 7])],
  ]);
  const source: MarkdownSource = {
    language: "zh",
    vault: "SecretVault",
    breaks: false,
    shared: path => !hidden.has(path),
    async read(path) { opened.push(path); return { text: notes.get(path)!, version: "v1" }; },
    follow(target, from) {
      if (target === "Details") return "Coast/Details.md";
      if (target === "OtherShared") return "Port/OtherShared.md";
      if (target === "Diary/Secret") return "Diary/Secret.md";
      if (target === "Diary/SecretPic.png") return "Diary/SecretPic.png";
      if (target === "photo.png") return from.startsWith("Coast/") ? "Coast/photo.png" : "Port/photo.png";
      if (target === "handbook.pdf") return from.startsWith("Coast/") ? "Coast/handbook.pdf" : null;
      return null;
    },
    asset(path) {
      opened.push(path);
      const data = binaries.get(path);
      return data ? { bytes: data.length, read: async () => data } : null;
    },
    async draw(diagram) {
      return diagram.info === "mermaid" ? tinyPng : null;
    },
  };

  const gh = await makeBundle(source, realTools)(
    [noteRef("Port/Guide.md")],
    "港口指南",
    { reader: "github", as: "folder", several: "merge", properties: [] },
    watch,
  );
  const ghText = gh.texts[0]!.text;
  assert.match(ghText, /\*\*结论\*\*：黑腹滨鹬/);
  assert.match(ghText, /<mark>十一月<\/mark>/);
  assert.match(ghText, /- \[x\] 核对潮汐/);
  assert.match(ghText, /> \[!WARNING\]/);
  assert.match(ghText, /<img src="[^"]*photo\.png" width="320" alt="pier view">/);
  assert.match(ghText, /handbook\.pdf/);
  assert.match(ghText, /Public Link/);
  assert.ok(ghText.includes("```mermaid"));
  assert.deepEqual(gh.notes, ["Coast/Details.md"]);
  assert.deepEqual(gh.addresses, ["https://orbit.example.org/guide"]);
  assert.equal(opened.includes("Port/photo.png"), false);
  assert.equal(opened.includes("Diary/Secret.md"), false);
  assert.equal(opened.includes("Diary/SecretPic.png"), false);
  assert.doesNotMatch(ghText, /CANARY_YAML|CANARY_PROP_99|CANARY_COMMENT|CANARY_NESTED_COMMENT|CANARY_PRIVATE_BODY|CANARY_ALT|CANARY_INLINE|SecretVault|Diary\/|Port\/|Coast\/|file:\/\/|obsidian:\/\/|author:|secret_token:/);
  assert.ok(ghText.includes("CANARY_LINK_LABEL") && ghText.includes("CANARY_NESTED_LABEL"), "explicit labels stay as words without private paths");
  assert.ok(gh.stays.some(s => s.kind === "property" && s.what.includes("author") && s.what.includes("secret_token")));

  const withProp = await makeBundle(source, realTools)(
    [noteRef("Port/Guide.md")],
    "港口指南",
    { reader: "plain", as: "archive", several: "merge", properties: ["author"], includeEmbeds: false },
    watch,
  );
  const plainText = withProp.texts[0]!.text;
  assert.match(plainText, /^---\nauthor: Lin\n---/);
  assert.doesNotMatch(plainText, /secret_token|CANARY_YAML|CANARY_PROP_99|CANARY_COMMENT|CANARY_PRIVATE_BODY|码头实景/);
  assert.ok(plainText.includes("CANARY_LINK_LABEL"));
  assert.match(plainText, /\*\*十一月\*\*/);
  assert.match(plainText, /\*\*冬季开放\*\*/);
  assert.equal(plainText.includes("```mermaid"), false);
  assert.deepEqual(withProp.notes, []);
  assert.ok(withProp.files.some(f => f.to.endsWith(".png")));
});

test("export.markdown: real outgo + travel + slugs + join resolve merged heading links, duplicate headings, footnotes, and separate relative links", { tags: ["export.markdown", "export.markdown-look"] }, async () => {
  const notes = new Map([
    ["A/Guide.md", "# Guide\n\n## Summary\n\nSee [[Charts]] and [[Charts#Summary]] and [[港口#停泊]] [^1] [ref][1].\n\n[^1]: First note.\n\n[1]: https://example.org/1"],
    ["A/Charts.md", "# Charts\n\n## Summary\n\nSelf [[#Summary]] [^1] [ref][1].\n\n[^1]: Second note.\n\n[1]: https://example.org/2"],
    ["B/港口.md", "## 停泊\n\nBack to [[Guide#Summary]]."],
  ]);
  const source: MarkdownSource = {
    language: "zh",
    vault: "HiddenVault",
    breaks: false,
    shared: () => true,
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow(target) {
      if (target === "Guide" || target === "A/Guide") return "A/Guide.md";
      if (target === "Charts" || target === "A/Charts") return "A/Charts.md";
      if (target === "港口" || target === "B/港口") return "B/港口.md";
      return null;
    },
    asset: () => null,
  };
  const refs = [noteRef("A/Guide.md"), noteRef("A/Charts.md"), noteRef("B/港口.md")];
  const merged = await makeBundle(source, realTools)(refs, "合集", { reader: "github", as: "folder", several: "merge", properties: [] }, watch);
  assert.equal(merged.texts.length, 1);
  const outText = merged.texts[0]!.text;
  assert.match(outText, /\[Charts\]\(#charts\)/);
  assert.match(outText, /\[Charts > Summary\]\(#summary-1\)/);
  assert.match(outText, /\[Summary\]\(#summary-1\)/);
  assert.match(outText, /\[Guide > Summary\]\(#summary\)/);
  assert.match(outText, /\[\^1-2\]: Second note\./);
  assert.match(outText, /\[1-2\]: https:\/\/example\.org\/2/);

  const separate = await makeBundle(source, realTools)(refs, "合集", { reader: "github", as: "folder", several: "separate", properties: [] }, watch);
  assert.equal(separate.texts.length, 3);
  const byTo = new Map(separate.texts.map(entry => [entry.to, entry.text]));
  assert.match(byTo.get("A/Guide.md")!, /\[Charts > Summary\]\(Charts\.md#summary\)/);
  assert.match(byTo.get("B/港口.md")!, /\[Guide > Summary\]\(\.\.\/A\/Guide\.md#summary\)/);
});

test("export.markdown: circular embeds terminate safely with real outgo", { tags: ["export.markdown"] }, async () => {
  const notes = new Map([
    ["A.md", "Alpha ![[B]] ![[A]]"],
    ["B.md", "Beta ![[A]]"],
  ]);
  const source: MarkdownSource = {
    language: "en",
    vault: "HiddenVault",
    breaks: false,
    shared: () => true,
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow: target => target === "A" ? "A.md" : target === "B" ? "B.md" : null,
    asset: () => null,
  };
  const out = await makeBundle(source, realTools)([noteRef("A.md")], "A", { reader: "github", as: "folder", several: "merge", properties: [] }, watch);
  assert.match(out.texts[0]!.text, /Alpha Beta/);
});

test("export.markdown: direct copies omit embedded notes and partial secrets; only a person can copy", { tags: ["export.markdown", "export.markdown-copy"] }, async t => {
  const copied: ClipboardData[] = [];
  let selection: Picked | null = null;
  const notePath = "Harbour.md";
  const privatePath = "Private/Diary.md";
  const content = [
    "---",
    "secret_key: CANARY_YAML",
    "---",
    "",
    "# Harbour",
    "",
    "Visible %%CANARY_INLINE%% words.",
    "",
    "![[Details]]",
    "",
    "```orbit-live",
    "status: open",
    "```",
    "",
  ].join("\n");

  const getBlock = operation({
    id: "component.get",
    feature: "export.markdown",
    does: "read",
    agent: "may",
    name: { zh: "读取块", en: "Get block" },
    what: { zh: "读取块", en: "Get block" },
    input: shape({ file: text(1_000), at: text(1_000), since: maybe(text(200)) }),
    output: shape({ markdown: text(10_000) }),
  });

  const makeDesk = async (withBlock: boolean) => {
    const comp = contract({ id: "component", name: getBlock.name, what: getBlock.what, operations: { getBlock } });
    const exp = contract({
      id: "export",
      name: getMarkdown.name,
      what: getMarkdown.what,
      operations: markdownOperations,
      reads: [registeredFiles],
      uses: [clipboard, noteLinks],
    });
    const modules: Module[] = [
      ...withBlock ? [{
        of: comp,
        load: async () => ({
          default: implement(comp, () => ({
            operations: {
              async getBlock() {
                return { markdown: "Live summary %%CANARY_BLOCK_COMMENT%%" };
              },
            },
          })),
        }),
      }] : [],
      {
        of: exp,
        load: async () => ({
          default: implement(exp, context => {
            const api = markdownFor(context, {
              picked: () => selection,
              getVaultName: () => "HiddenVault",
              getVaultConfig: () => false,
              language: () => "en",
              ...withBlock ? { getBlock } : {},
            }, realTools);
            return { operations: api.operations };
          }),
        }),
      },
    ];
    class RealDesk extends Desk {
      override setup(): Setup {
        const base = super.setup();
        return {
          ...base,
          language: "en",
          services: [
            ...base.services!,
            offer(clipboard, { async write(data) { copied.push(data); } }),
            offer(noteLinks, {
              complete: true, usedBy: () => [], uses: () => [], leads: () => null,
              follow: (link, from, mayRead) => link === "Details" && from === notePath && mayRead("Details.md") ? { path: "Details.md", found: true } : null,
              write: p => p, watch: () => () => {},
            }),
          ],
        };
      }
    }
    const desk = new RealDesk(new World(), undefined, true, modules);
    desk.pages.files.set(notePath, content);
    desk.pages.files.set("Details.md", "Body of the other note");
    desk.pages.files.set(privatePath, "# CANARY_PRIVATE_NOTE");
    await desk.open();
    return desk;
  };

  const withLive = await makeDesk(true);
  t.after(() => withLive.close());

  const personRead = await withLive.finish(withLive.orbit.me.call(getMarkdown, { file: notePath }));
  assert.match(personRead.text, /Live summary/);
  assert.match(personRead.text, /Body of the other note/);
  assert.match(personRead.text, /\d{4}-\d{2}-\d{2}/);
  assert.doesNotMatch(personRead.text, /CANARY_/);
  assert.ok(personRead.stays.some(s => s.kind === "comment" && s.what.length > 0));

  const agentRead = await withLive.finish(withLive.agent.call(getMarkdown, { file: notePath }));
  assert.doesNotMatch(JSON.stringify(agentRead), /CANARY_/);
  assert.ok(agentRead.stays.every(s => s.what.length === 0));
  assert.ok(agentRead.stays.some(s => s.kind === "live-block"));

  await assert.rejects(withLive.finish(withLive.agent.call(copyMarkdown, { path: notePath })), { reason: "person-only" });

  const select = (from: number, to: number) => {
    selection = { path: notePath, text: content, spans: [{ from, to }] };
  };
  const copy = () => withLive.finish(withLive.orbit.me.call(copyMarkdown, { path: notePath }, { press: withLive.orbit.press() }));

  const whole = await copy();
  assert.match(copied.at(-1)!.text, /Visible/);
  assert.doesNotMatch(JSON.stringify(copied.at(-1)), /Body of the other note/);
  assert.ok(whole.left.includes("embed"));
  const embed = "![[Details]]", start = content.indexOf(embed);
  select(start, start + embed.length);
  const selected = await copy();
  assert.ok(selected.left.includes("embed"));
  assert.doesNotMatch(JSON.stringify(copied.at(-1)), /Body of the other note|Visible/);

  const commentIdx = content.indexOf("CANARY_INLINE");
  select(commentIdx, commentIdx + "CANARY_INLINE".length);
  await copy();
  assert.doesNotMatch(JSON.stringify(copied.at(-1)), /CANARY_|Harbour/);

  select(content.indexOf("Visible"), commentIdx + 6);
  await copy();
  assert.equal(copied.at(-1)!.text.trim(), "Visible");
  assert.doesNotMatch(JSON.stringify(copied.at(-1)), /CANARY_/);

  const yamlIdx = content.indexOf("CANARY_YAML");
  select(yamlIdx, content.indexOf("# Harbour") + 9);
  await copy();
  assert.equal(copied.at(-1)!.text.trim(), "# Harbour");
  assert.doesNotMatch(JSON.stringify(copied.at(-1)), /CANARY_|secret_key/);

  const withoutLive = await makeDesk(false);
  t.after(() => withoutLive.close());
  const noLive = await withoutLive.finish(withoutLive.orbit.me.call(getMarkdown, { file: notePath }));
  assert.doesNotMatch(noLive.text, /status: open/);
  assert.ok(noLive.stays.some(s => s.kind === "live-block"));
});

test("export.markdown: dialog, properties, Leave them out AlertBar, folder/zip/mobile save, and runExportOperation work end-to-end", { tags: ["export.markdown"] }, async t => {
  const dir = await mkdtemp(joinPath(tmpdir(), "orbit-md-dialog-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const notes = new Map([
    ["Guide/Harbour.md", "---\nauthor: Lin\ninternal: hide\n---\n\n# Harbour\n\n![[pier.png]]\n\n![[Extra]]\n\nhttps://orbit.example.org\n\n%%private note%%"],
    ["Guide/Extra.md", "Embedded words from Extra."],
    ["Guide/Tides.md", "# Tides\n\nHigh tide at noon."],
    ["Guide/Winds.md", "# Winds\n\nWest wind."],
  ]);
  const source: MarkdownSource = {
    language: "en",
    vault: "HiddenVault",
    breaks: false,
    shared: () => true,
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow(target) {
      if (target === "Extra") return "Guide/Extra.md";
      if (target === "pier.png") return "Images/pier.png";
      return null;
    },
    asset(path) {
      return path === "Images/pier.png" ? { bytes: tinyPng.length, read: async () => tinyPng } : null;
    },
  };
  const bundle = makeBundle(source, realTools);
  const shownTexts: string[] = [];
  const vaultWritten = new Map<string, Uint8Array>();

  const world = await createMockPdfWorld({
    files: Object.fromEntries(notes),
    language: "en",
    folderDialog: async () => dir,
    saveDialog: async () => joinPath(dir, "港口.zip"),
  });
  t.after(() => world.dispose());

  const vaultTarget = {
    adapter: {
      list: async () => ({ files: [...vaultWritten.keys()], folders: [] }),
      exists: async (path: string) => vaultWritten.has(path),
    },
    createBinary: async (path: string, data: ArrayBuffer) => { vaultWritten.set(path, new Uint8Array(data)); },
  };
  const place = createMarkdownPlace(
    async () => ({
      pickFolder: async () => dir,
      pickSavePath: async () => joinPath(dir, "港口.zip"),
    }),
    vaultTarget,
    archive,
  );
  const mod = new ExportModule(
    world.adapter,
    world.word.adapter,
    world.exports.ui,
    { read: () => world.storedOwnData, write: async opts => { world.storedOwnData = { ...opts }; } },
    {
      bundle,
      place,
      show: (parent, _life, text) => {
        shownTexts.push(text);
        parent.textContent = text;
        return {
          async update(next) { shownTexts.push(next); parent.textContent = next; },
          unload() { parent.replaceChildren(); },
        };
      },
    },
  );
  const said: string[] = [];
  mod.say = text => { said.push(mod.inLanguage(text)); };
  await mod.pdf.load();

  const runFolder = await mod.run({
    files: ["Guide/Harbour.md", "Guide/Tides.md", "Guide/Winds.md"],
    format: "markdown",
    multiMode: "separate",
    destination: dir,
    title: "Harbour",
    markdown: { reader: "github", as: "folder", properties: ["author"] },
  });
  assert.ok(runFolder.written.length >= 4);
  assert.ok(runFolder.omissions.some(o => o.kind === "comment"));
  const writtenHarbour = await readFile(joinPath(dir, "Harbour", "Harbour.md"), "utf8");
  assert.match(writtenHarbour, /^---\nauthor: Lin\n---/);
  assert.doesNotMatch(writtenHarbour, /internal:|private note/);
  assert.match(writtenHarbour, /assets\/pier\.png/);
  const writtenImg = await readFile(joinPath(dir, "Harbour", "assets", "pier.png"));
  assert.deepEqual(new Uint8Array(writtenImg), tinyPng);

  const runSecondFolder = await mod.run({
    files: ["Guide/Harbour.md"],
    format: "markdown",
    destination: dir,
    title: "Harbour",
    markdown: { reader: "github", as: "folder", properties: [], includeEmbeds: false },
  });
  assert.ok(runSecondFolder.written.some(p => p.includes("Harbour 2")));
  const entriesInDir = await readdir(dir);
  assert.ok(entriesInDir.includes("Harbour") && entriesInDir.includes("Harbour 2"));
  const secondHarbour = await readFile(joinPath(dir, "Harbour 2", "Harbour.md"), "utf8");
  assert.doesNotMatch(secondHarbour, /author:|Embedded words from Extra/);

  const life = world.exports.ui.host.life.child();
  t.after(() => life.end());
  const session = new ExportSession(mod, life, [noteRef("Guide/Harbour.md")], "Harbour", "md");
  const lookHost = world.dom.document.createElement("div");
  world.dom.document.body.append(lookHost);
  drawMarkdownLook(lookHost, life, session, mod);
  for (let i = 0; i < 60 && !session.mdBundle.value; i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(session.mdBundle.value);
  assert.deepEqual(session.mdAllProperties.value, ["author", "internal"]);
  assert.deepEqual(session.mdBundle.value!.notes, ["Guide/Extra.md"]);
  assert.deepEqual(session.mdBundle.value!.addresses, ["https://orbit.example.org"]);
  assert.ok(shownTexts.length >= 1);
  assert.match(lookHost.querySelector(".orbit-export-md-side")?.textContent ?? "", /Guide\/Extra\.md/);
  assert.match(lookHost.querySelector(".orbit-export-md-side")?.textContent ?? "", /https:\/\/orbit\.example\.org/);
  assert.match(lookHost.querySelector(".orbit-export-md-side")?.textContent ?? "", /pier\.png/);
  assert.ok(markdownAlerts(session));
  session.mdMode.value = "source";
  assert.match(lookHost.querySelector(".orbit-export-source")?.textContent ?? "", /# Harbour/);
  session.mdMode.value = "preview";

  session.mdProperties.value = ["author"];
  for (let i = 0; i < 60 && !session.mdBundle.value!.texts[0]!.text.includes("author: Lin"); i++) await new Promise(r => setTimeout(r, 10));
  assert.match(session.mdBundle.value!.texts[0]!.text, /author: Lin/);
  assert.doesNotMatch(session.mdBundle.value!.texts[0]!.text, /internal:/);

  session.mdIncludeEmbeds.value = false;
  for (let i = 0; i < 60 && session.mdBundle.value!.notes.length > 0; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(session.mdBundle.value!.notes, []);
  assert.doesNotMatch(session.mdBundle.value!.texts[0]!.text, /Embedded words from Extra/);

  session.mdReader.value = "plain";
  session.mdAs.value = "archive";
  for (let i = 0; i < 60 && session.drawing.value; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(await session.save(), true);
  assert.equal(world.storedOwnData?.markdownReader, "plain");
  assert.equal(world.storedOwnData?.markdownAs, "archive");
  const zipBytes = await readFile(joinPath(dir, "港口.zip"));
  const zipEntries = readZipEntries(new Uint8Array(zipBytes));
  assert.ok(zipEntries.has("Harbour.md"));
  assert.ok(zipEntries.has("Harbour.assets/pier.png"));
  if (process.platform !== "win32") {
    execFileSync("unzip", ["-tq", joinPath(dir, "港口.zip")], { timeout: 5000 });
  }

  const mobilePlace = createMarkdownPlace(async () => null, vaultTarget, archive);
  const mobileMod = new ExportModule(
    { ...world.adapter, availability: () => ({ available: false, reason: { zh: "手机", en: "phone" } }) },
    { ...world.word.adapter, isMobile: true },
    world.exports.ui,
    { read: () => null, write: async () => {} },
    { bundle, place: mobilePlace },
  );
  const mobileLife = world.exports.ui.host.life.child();
  t.after(() => mobileLife.end());
  const mobileSession = new ExportSession(mobileMod, mobileLife, [noteRef("Guide/Harbour.md")], "Harbour", "md");
  assert.equal(mobileSession.mdAs.value, "archive");
  const native = new ExportModule(
    { ...mobileMod.adapter, availability: () => ({ available: true, mode: "mobile" }) },
    mobileMod.wordAdapter, mobileMod.ui,
    { read: () => null, write: async () => {} },
    { bundle, place: mobilePlace },
  );
  const batch = new ExportSession(native, mobileLife, [noteRef("Guide/Harbour.md"), noteRef("Guide/Tides.md")], "Guide", "md");
  assert.equal(batch.refuse(), null);
  batch.format.value = "pdf";
  assert.match(batch.refuse()?.[1] ?? "", /one note at a time/);
  batch.format.value = "docx";
  assert.equal(batch.refuse(), null);

  const mobileRes = await mobileMod.run({ files: ["Guide/Harbour.md"], format: "markdown", title: "Harbour" });
  assert.deepEqual(mobileRes.written, ["Harbour.zip"]);
  const mobileZip = readZipEntries(vaultWritten.get("Harbour.zip")!);
  assert.ok(mobileZip.has("Harbour.md"));
});

test("export.markdown: real export keeps the vault name, source-looking prose, kept frontmatter and code examples, and falls back from the vault root", { tags: ["export.markdown"] }, async () => {
  const roadmap = [
    "---",
    "title: Orbit Roadmap",
    "url: https://orbit.example.org/home/roadmap",
    "---",
    "",
    "# Orbit Roadmap",
    "",
    "We use Orbit here. Please wait for the email.",
    "",
    "```text",
    "file:///Users/demo/x",
    "obsidian://open?vault=Elsewhere",
    "```",
    "",
    "`file:///Users/demo/x` and `/Users/demo/notes`",
  ].join("\n");
  const notes = new Map([["Orbit Roadmap.md", roadmap]]);
  const source: MarkdownSource = {
    language: "en", vault: "Orbit", breaks: false,
    shared: () => true,
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const bundle = await makeBundle(source, realTools)([noteRef("Orbit Roadmap.md")], "Orbit Roadmap", {
    reader: "github", as: "folder", several: "separate", properties: ["title", "url"],
  }, watch);
  assert.equal(bundle.name, "Orbit Roadmap");
  assert.equal(bundle.texts[0]!.to, "Orbit Roadmap.md");
  assert.match(bundle.texts[0]!.text, /title: Orbit Roadmap/);
  assert.match(bundle.texts[0]!.text, /We use Orbit here\. Please wait for the email\./);
  assert.match(bundle.texts[0]!.text, /file:\/\/\/Users\/demo\/x/);
  assert.match(bundle.texts[0]!.text, /obsidian:\/\/open\?vault=Elsewhere/);
  assert.match(bundle.texts[0]!.text, /`file:\/\/\/Users\/demo\/x`/);
  const fallback = await makeBundle({ ...source, vault: "ForbiddenVault" }, realTools)([noteRef("Orbit Roadmap.md")], "ForbiddenVault", {
    reader: "plain", as: "archive", several: "separate", properties: [],
  }, watch);
  assert.equal(fallback.name, "Notes");
});

test("export.markdown: a vault named AI keeps ordinary prose and filenames that contain it", { tags: ["export.markdown"] }, async () => {
  const notes = new Map([["Daily.md", "# Daily\n\nPlease wait for the email about the details."]]);
  const source: MarkdownSource = {
    language: "en", vault: "AI", breaks: false,
    shared: () => true,
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const bundle = await makeBundle(source, realTools)([noteRef("Daily.md")], "Daily", {
    reader: "github", as: "folder", several: "separate", properties: [],
  }, watch);
  assert.equal(bundle.name, "Daily");
  assert.equal(bundle.texts[0]!.to, "Daily.md");
  assert.match(bundle.texts[0]!.text, /Please wait for the email about the details\./);
});

test("export.markdown: real export accepts vault-named asset folders and note subfolders in planned destinations", { tags: ["export.markdown"] }, async () => {
  const assetsNotes = new Map([
    ["Guide.md", "# Guide\n\n![[photo.png]]\n\n```mermaid\ngraph TD; A-->B;\n```"],
    ["Other.md", "# Other"],
  ]);
  const binaries = new Map([["photo.png", tinyPng]]);
  const assetsSource: MarkdownSource = {
    language: "en", vault: "assets", breaks: false,
    shared: () => true,
    async read(path) { return { text: assetsNotes.get(path)!, version: "1" }; },
    follow: target => target === "photo.png" ? "photo.png" : null,
    asset(path) { const bytes = binaries.get(path); return bytes ? { bytes: bytes.length, read: async () => bytes } : null; },
    async draw() { return tinyPng; },
  };
  const assets = await makeBundle(assetsSource, realTools)([noteRef("Guide.md"), noteRef("Other.md")], "Guide", {
    reader: "plain", as: "folder", several: "separate", properties: [],
  }, watch);
  assert.deepEqual(assets.files.map(file => file.to).sort(), ["assets/Guide 1.png", "assets/photo.png"]);
  assert.match(assets.texts[0]!.text, /assets\/photo\.png/);
  assert.match(assets.texts[0]!.text, /assets\/Guide%201\.png/);

  const orbitNotes = new Map([
    ["Sub/Orbit/Guide.md", "# Guide\n\n[[Other]]"],
    ["Sub/Other.md", "# Other\n\n[[Guide]]"],
  ]);
  const orbitSource: MarkdownSource = {
    language: "en", vault: "Orbit", breaks: false,
    shared: () => true,
    async read(path) { return { text: orbitNotes.get(path)!, version: "1" }; },
    follow(target) {
      if (target === "Other" || target === "Sub/Other") return "Sub/Other.md";
      if (target === "Guide" || target === "Sub/Orbit/Guide") return "Sub/Orbit/Guide.md";
      return null;
    },
    asset: () => null,
  };
  const orbit = await makeBundle(orbitSource, realTools)([noteRef("Sub/Orbit/Guide.md"), noteRef("Sub/Other.md")], "Guide", {
    reader: "github", as: "folder", several: "separate", properties: [],
  }, watch);
  const orbitByTo = new Map(orbit.texts.map(entry => [entry.to, entry.text]));
  assert.deepEqual([...orbitByTo.keys()].sort(), ["Orbit/Guide.md", "Other.md"]);
  assert.match(orbitByTo.get("Orbit/Guide.md")!, /\[Other\]\(\.\.\/Other\.md\)/);
  assert.match(orbitByTo.get("Other.md")!, /\[Guide\]\(Orbit\/Guide\.md\)/);

  const deepNotes = new Map([
    ["A/Orbit/Guide.md", "# Guide"],
    ["B/Other.md", "# Other\n\n[[Guide]]"],
  ]);
  const deepSource: MarkdownSource = {
    language: "en", vault: "Orbit", breaks: false,
    shared: () => true,
    async read(path) { return { text: deepNotes.get(path)!, version: "1" }; },
    follow: target => target === "Guide" || target === "A/Orbit/Guide" ? "A/Orbit/Guide.md" : null,
    asset: () => null,
  };
  const deep = await makeBundle(deepSource, realTools)([noteRef("A/Orbit/Guide.md"), noteRef("B/Other.md")], "Everything", {
    reader: "github", as: "folder", several: "separate", properties: [],
  }, watch);
  const deepOther = deep.texts.find(entry => entry.to === "B/Other.md")!;
  assert.match(deepOther.text, /\[Guide\]\(\.\.\/A\/Orbit\/Guide\.md\)/);
});

test("export.markdown: real export avoids vault-root name collisions for Notes, 笔记 and Sub/Orbit titles", { tags: ["export.markdown"] }, async () => {
  const make = (language: "en" | "zh", vault: string): MarkdownSource => ({
    language, vault, breaks: false,
    shared: () => true,
    async read() { return { text: "# Note\n\nBody", version: "1" }; },
    follow: () => null,
    asset: () => null,
  });
  const choices = { reader: "github" as const, as: "folder" as const, several: "separate" as const, properties: [] as string[] };
  const en = await makeBundle(make("en", "Notes"), realTools)([noteRef("Note.md")], "Notes", choices, watch);
  assert.equal(en.name, "Export");
  assert.equal(en.texts[0]!.to, "Export.md");
  const zh = await makeBundle(make("zh", "笔记"), realTools)([noteRef("Note.md")], "笔记", choices, watch);
  assert.equal(zh.name, "导出");
  assert.equal(zh.texts[0]!.to, "导出.md");
  const sub = await makeBundle(make("en", "Orbit"), realTools)([noteRef("Note.md")], "Sub/Orbit", choices, watch);
  assert.equal(sub.name, "Notes");
  assert.equal(sub.texts[0]!.to, "Notes.md");
});

test("export.markdown: unclosed HTML code tags never hide a leak and closed code/pre pairs stay literal", { tags: ["export.markdown"] }, async () => {
  const sourceFor = (text: string): MarkdownSource => ({
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text, version: "1" }; },
    follow: () => null,
    asset: () => null,
  });
  const choices = { reader: "github" as const, as: "folder" as const, several: "separate" as const, properties: [] as string[] };
  for (const text of ["<code> file:///Users/me/Work", "<pre> file:///Users/me/Work"]) {
    const out = await makeBundle(sourceFor(text), realTools)([noteRef("Note.md")], "Note", choices, watch);
    assert.doesNotMatch(out.texts[0]!.text, /file:|Users\/me/, text);
  }
  for (const safe of [
    "<code>file:///Users/me/Work</code>",
    "<pre><code><a href=\"file:///Users/me/Work\">x</a></code></pre>",
  ]) {
    const out = await makeBundle(sourceFor(safe), realTools)([noteRef("Note.md")], "Note", choices, watch);
    assert.equal(out.texts[0]!.text, safe);
  }
});

test("export.markdown: kept frontmatter refuses short local schemes and UNC paths while web URLs matching local paths stay", { tags: ["export.markdown"] }, async () => {
  const choices = { reader: "github" as const, as: "folder" as const, several: "separate" as const, properties: ["link"] as string[] };
  for (const value of ["obsidian:open?vault=ForbiddenVault", "file:Users/me/Work", "\\\\host\\share", "fi&#x09;le:///Users/me/Work"]) {
    const text = ["---", "link: " + value, "---", "Body"].join("\n");
    const source: MarkdownSource = {
      language: "en", vault: "HiddenVault", breaks: false,
      shared: () => true,
      async read() { return { text, version: "1" }; },
      follow: () => null,
      asset: () => null,
    };
    await assert.rejects(makeBundle(source, realTools)([noteRef("Note.md")], "Note", choices, watch), { code: "unsafe" }, value);
  }
  const web = ["---", "url: https://example.com/docs/guide.md", "---", "Body"].join("\n");
  const source: MarkdownSource = {
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text: web, version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const out = await makeBundle(source, realTools)([noteRef("Docs/Guide.md")], "Guide", { ...choices, properties: ["url"] }, watch);
  assert.match(out.texts[0]!.text, /url: https:\/\/example\.com\/docs\/guide\.md/);
});

test("export.markdown: slash-separated, adjacent and entity-encoded HTML URL attributes are cleaned end-to-end", { tags: ["export.markdown"] }, async () => {
  const text = [
    "<img/src=\"Port/Guide.md\">",
    "",
    "<a id=\"1\"href=\"Port/Guide.md\">x</a>",
    "",
    "<img/src=\"file&#58;///Users/me/Work\">",
    "",
    "<img/src=\"file&#x3a;///Users/me/Work\">",
    "",
    "<file:///Users/me/Work>",
    "",
    "<cursor://open>",
    "",
    "<zotero://select>",
  ].join("\n");
  const source: MarkdownSource = {
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text, version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const out = await makeBundle(source, realTools)([noteRef("Note.md")], "Note", {
    reader: "github", as: "folder", several: "separate", properties: [],
  }, watch);
  assert.doesNotMatch(out.texts[0]!.text, /Port\/Guide\.md|Users\/me|file:|<a|<img|cursor:|zotero:/);
});

test("export.markdown: real export keeps prose and frontmatter that mention schemes, escapes and UNC-like text", { tags: ["export.markdown"] }, async () => {
  const text = [
    "---",
    "app: Orbit",
    "file: README.md",
    "pattern: \"\\\\d+\"",
    "---",
    "",
    "Edit the config file: add the flag.",
    "Open the app: click the button.",
    "Obsidian: a note about things.",
    "Keep \\\\n as an escape.",
    "See //todo later.",
  ].join("\n");
  const source: MarkdownSource = {
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text, version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const out = await makeBundle(source, realTools)([noteRef("Note.md")], "Note", {
    reader: "github", as: "folder", several: "separate", properties: ["app", "file", "pattern"],
  }, watch);
  const body = out.texts[0]!.text;
  assert.ok(body.includes("app: Orbit"));
  assert.ok(body.includes("file: README.md"));
  assert.ok(body.includes("pattern: \"\\\\d+\""));
  assert.ok(body.includes("Edit the config file: add the flag."));
  assert.ok(body.includes("Open the app: click the button."));
  assert.ok(body.includes("Obsidian: a note about things."));
  assert.ok(body.includes("Keep \\\\n as an escape."));
  assert.ok(body.includes("See //todo later."));
});

test("export.markdown: real export keeps prose that holds scheme words and still strips real local addresses", { tags: ["export.markdown"] }, async () => {
  const lines = [
    "Set cursor:pointer on the button.",
    "Label the field app:name in the form.",
    "Error in file:main.ts line 3.",
    "Bring the vscode:latest image",
    "Cite with zotero:key",
  ];
  const sourceFor = (text: string): MarkdownSource => ({
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text, version: "1" }; },
    follow: () => null,
    asset: () => null,
  });
  const options = { reader: "github" as const, as: "folder" as const, several: "separate" as const, properties: [] as string[] };
  const prose = await makeBundle(sourceFor(lines.join("\n")), realTools)([noteRef("Note.md")], "Note", options, watch);
  for (const line of lines) assert.ok(prose.texts[0]!.text.includes(line), line);
  const local = await makeBundle(sourceFor([
    "file:///Users/me/Work",
    "file:Users/me/Work",
    "obsidian:open?vault=Elsewhere",
    "zotero:select/items/A1",
    "<file:main.ts>",
    "<vscode-insiders:open>",
  ].join("\n")), realTools)([noteRef("Note.md")], "Note", options, watch);
  assert.doesNotMatch(local.texts[0]!.text, /file:|Users|obsidian:|zotero:|vscode/i);
});

test("export.markdown: a picture sent along is not listed as unreadable after its link is rewritten, even from a private note", { tags: ["export.markdown", "export.redact"] }, async () => {
  const notes = new Map([["Private/我的私人笔记.md", "# 笔记\n\n![[good-pic.png|good-pic]]\n\n![[missing.png]]\n"]]);
  const binaries = new Map([["good-pic.png", tinyPng]]);
  const source: MarkdownSource = {
    language: "zh", vault: "Vault", breaks: false,
    shared: () => true,
    privatePath: path => path.startsWith("Private/"),
    sharedTarget: path => !path.startsWith("Private/"),
    async read(path) { return { text: notes.get(path)!, version: "1" }; },
    follow: target => target === "good-pic.png" ? "good-pic.png" : null,
    asset(path) { const bytes = binaries.get(path); return bytes ? { bytes: bytes.length, read: async () => bytes } : null; },
  };
  const out = await makeBundle(source, realTools)([noteRef("Private/我的私人笔记.md")], "我的私人笔记", {
    reader: "github", as: "folder", several: "separate", properties: [],
  }, watch);
  assert.deepEqual(out.files.map(file => file.to), ["我的私人笔记.assets/good-pic.png"]);
  assert.match(out.texts[0]!.text, /!\[good-pic\]\(.*good-pic\.png\)/);
  assert.deepEqual(out.missing, ["missing.png"]);
});

test("export.markdown: real export strips Windows backslash paths and encoded local URIs behind a scheme word", { tags: ["export.markdown"] }, async () => {
  const lines = [
    "file:C:\\Users\\ann",
    "file:\\\\Users\\ann",
    "file:Users\\me\\Work",
    "file:%2fUsers%2fme",
    "file:%5cUsers%5cme",
    "obsidian:open%3fvault=x",
    "obsidian:open&quest;vault=x",
    "vscode:file\\Users\\a",
    "file:&sol;Users&sol;ann",
    "file:&bsol;Users&bsol;ann",
    "file:Users%2fme%zz",
  ];
  const source: MarkdownSource = {
    language: "en", vault: "HiddenVault", breaks: false,
    shared: () => true,
    async read() { return { text: lines.join("\n"), version: "1" }; },
    follow: () => null,
    asset: () => null,
  };
  const out = await makeBundle(source, realTools)([noteRef("Note.md")], "Note", { reader: "github", as: "folder", several: "separate", properties: [] }, watch);
  assert.doesNotMatch(out.texts[0]!.text, /file:|obsidian:|vscode:|Users|Work|ann/);
});

function leakProbe(name: string, extra: Record<string, string> = {}) {
  const notes = new Map([["Note.md", "# Note\n\n## MyHeading\n\n" + name + "\n"], ["Private/Secret.md", "CANARY_PRIVATE_BODY"], ["PartFile.md", "file:"], ...Object.entries(extra)]);
  const source: MarkdownSource = {
    language: "en", vault: "Vault", breaks: false,
    shared: () => true,
    privatePath: p => p.startsWith("Private/"),
    sharedTarget: p => !p.startsWith("Private/"),
    async read(path) { return { text: notes.get(path) ?? "CANARY_PRIVATE_BODY", version: "1" }; },
    follow(target) {
      if (target === "good-pic.png") return "good-pic.png";
      if (target === "Private/Secret" || target === "Private/Secret.md") return "Private/Secret.md";
      if (target === "PartFile") return "PartFile.md";
      return null;
    },
    asset: path => path === "good-pic.png" ? { bytes: tinyPng.length, read: async () => tinyPng } : null,
  };
  return makeBundle(source, realTools)([noteRef("Note.md")], "Note", { reader: "github", as: "folder", several: "separate", properties: [] }, watch);
}

test("export.markdown: a rewritten destination never hides private links, embeds, HTML, comments or URIs inside the outer label", { tags: ["export.markdown", "export.redact"] }, async () => {
  const lines = [
    "[![[good-pic.png]] [<!-- -->[Private/Secret]]](https://example.com)",
    "[![[good-pic.png]] <a <!-- -->href=\"Private/Secret.md\">click</a>](https://example.com)",
    "[![[good-pic.png]] %<!-- -->%TOP_SECRET_COMMENT%<!-- -->%](https://example.com)",
    "[see [x]<!-- -->(Private/Secret.md) and [<!-- -->[Private/Secret]]](#MyHeading)",
    "[see !<!-- -->[<!-- -->[Private/Secret]]](#MyHeading)",
    "[see ![[PartFile]]///Users/alice/secret.txt](#MyHeading)",
  ];
  for (const line of lines) {
    const out = await leakProbe(line);
    const text = out.texts[0]!.text;
    assert.doesNotMatch(text, /Private\/|\[\[Private|TOP_SECRET_COMMENT|<a href|Users\/alice|file:/, line + " => " + text);
    if (line.includes("good-pic.png")) assert.ok(out.files.some(file => file.to.endsWith("good-pic.png")), line);
    assert.ok(!out.missing.includes("good-pic.png"), "good picture never listed as missing: " + line);
    if (line.includes("example.com")) assert.match(text, /https:\/\/example\.com/);
    if (line.includes("#MyHeading")) assert.match(text, /#myheading/);
    assert.ok(!JSON.stringify(out.notes).includes("Secret") && !JSON.stringify(out.stays).includes("Private/"), line);
  }
});

test("export.markdown: an exported picture stays out of missing when plain, sized, quoted or wrapped inside a link", { tags: ["export.markdown"] }, async () => {
  const out = await leakProbe("![[good-pic.png|good-pic]]\n\n![[good-pic.png|200]]\n\n> ![[good-pic.png]]\n\n[![[good-pic.png]]](https://example.com)\n\n![[missing.png]]");
  assert.deepEqual(out.missing, ["missing.png"]);
  assert.equal(out.files.filter(file => file.to.endsWith("good-pic.png")).length, 1);
  assert.match(out.texts[0]!.text, /good-pic\.png/);
});
