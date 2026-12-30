import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { PagesBook } from "../../../../scripts/docs/types.ts";
import { guideUnpackCounts, loadGuideBody, loadGuideMeta, packedGuideOwners, setGuidePackForTest } from "../../../../src/ui/guide-pack.ts";
import { packBytes, packGuide } from "../../../../scripts/guide-pack.ts";
import {
  adaptGuideMarkdown,
  audienceWhen,
  createGuideSearcher,
  formatDeviceKey,
  guideAccess,
  guideOwners,
  headingAnchor,
  parseGuideLink,
  searchGuide,
  type GuideBody,
  type GuideMeta,
  type GuideWhenEnv,
} from "../../../../src/shared/guide/index.ts";

const repoRoot = resolve(import.meta.dirname, "../../../../../..");

async function loadRepoGuide(packed = packGuide(repoRoot)) {
  setGuidePackForTest(packed);
  try {
    const owners = packedGuideOwners();
    assert.ok(owners && owners === packedGuideOwners(), "synchronous owner lookup reuses one decoded table");
    assert.deepEqual(guideUnpackCounts(), { meta: 0, body: 0 });
    const [meta, body] = await Promise.all([loadGuideMeta(), loadGuideBody()]);
    return { meta, body, owners };
  } finally {
    setGuidePackForTest(undefined);
  }
}

async function syntheticWithTeamPage(): Promise<{ meta: GuideMeta; body: GuideBody }> {
  const { meta, body } = await loadRepoGuide();
  const teamBodyEn = "# Share tasks\n\nEnglish | [简体中文](share-tasks.zh-CN.md)\n\nAssign work to a teammate or ask a colleague for acceptance.\n\n## Give a task to somebody, or give it back\n\nPick a team member and hand off the task.\n\n## Hand in, accept, send back\n\nA colleague accepts the work.\n";
  const teamBodyZh = "# 和别人分担任务\n\n[English](share-tasks.md) | 简体中文\n\n把任务交给同事，或请团队成员验收。\n\n## 把任务交给别人，或者退回\n\n选择一位成员并移交任务。\n\n## 提交、验收、退回\n\n由同事验收完成。\n";
  const leadBodyEn = "# Set up a team space\n\nEnglish | [简体中文](lead-start.zh-CN.md)\n\nInvite maintainers and configure team governance.\n\n## Let people in\n\nConfirm team devices.\n";
  const leadBodyZh = "# 建立团队空间\n\n[English](lead-start.md) | 简体中文\n\n邀请维护者并管理团队治理。\n\n## 让人加入\n\n确认成员设备。\n";
  return {
    meta: {
      ...meta,
      pages: [
        ...meta.pages,
        {
          id: "lead-orphan",
          group: "lead",
          en: "Orphan maintainer page",
          zh: "无对应通用页的维护者页面",
          question: { en: "Orphan?", zh: "无对应？" },
          adds: ["no-such-common-page"],
          sections: [],
        },
      ],
      written: [...new Set([...meta.written, "share-tasks", "lead-start", "lead-orphan"])],
    },
    body: {
      pages: {
        ...body.pages,
        "share-tasks": { en: teamBodyEn, zh: teamBodyZh },
        "lead-start": { en: leadBodyEn, zh: leadBodyZh },
      },
      drawings: body.drawings,
    },
  };
}

for (const usage of [true, false]) {
  test(`system.guide-reader: compact guide preserves every bilingual page, drawing and owner (usage: ${usage})`, {
    tags: ["system.guide-reader"],
  }, async () => {
    const packed = packGuide(repoRoot, { usage });
    assert.equal(packed.v, 1);
    const { meta, body, owners } = await loadRepoGuide(packed);
    const dir = resolve(repoRoot, "docs/guide");
    const read = (name: string) => readFileSync(resolve(dir, name), "utf8").replaceAll("\r\n", "\n");
    const book = JSON.parse(read("pages.json")) as PagesBook;
    const written = book.pages.map(page => page.id).filter(id => existsSync(resolve(dir, id + ".md")));
    assert.ok(written.length >= 6 && written.length <= book.pages.length);
    const expected: GuideMeta = {
      groups: book.groups,
      top: book.top,
      pages: book.pages.map(({ id, group, en, zh, question, adds, sections }) => ({
        id, group, en, zh, question, ...(adds?.length ? { adds } : {}),
        sections: sections.filter(section => usage || !(section.from.includes("telemetry") || section.owns.some(key => key.startsWith("telemetry."))))
          .map(({ id, en, zh, for: audience, from, owns }) => ({ id, en, zh, for: audience, from, owns })),
      })),
      plain: [...new Set(book.plain.flatMap(group => group.features))],
      written,
    };
    assert.deepEqual(meta, expected);
    assert.deepEqual(Object.keys(body.pages), written);
    for (const id of written) {
      assert.deepEqual(body.pages[id], { en: read(id + ".md"), zh: read(id + ".zh-CN.md") }, id);
    }
    const drawings = readdirSync(dir).filter(name => name.endsWith(".svg"));
    assert.ok(drawings.includes("task-states.svg") && drawings.includes("task-states.zh-CN.svg"));
    assert.deepEqual(Object.keys(body.drawings).sort(), drawings.sort());
    for (const name of drawings) assert.ok(body.drawings[name] === read(name), name);
    const expectedOwners = guideOwners(expected);
    assert.deepEqual(owners, expectedOwners);
    assert.deepEqual(Object.keys(owners), Object.keys(expectedOwners));
    assert.ok(JSON.stringify(packed.owners).length < JSON.stringify(owners).length, "owners share repeated entries");
    assert.ok(packed.meta === packBytes(JSON.stringify(meta)), "metadata uses the shared byte codec");
    assert.ok(packed.body === packBytes(JSON.stringify(body)), "body uses the shared byte codec");
  });
}

test("system.guide-reader: a partly written guide packs only its written pages and drawings", {
  tags: ["system.guide-reader"],
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "orbit-guide-"));
  try {
    const dir = join(root, "docs", "guide");
    mkdirSync(dir, { recursive: true });
    const book: PagesBook = {
      groups: [{ id: "begin", for: "everybody", en: "Begin", zh: "开始" }],
      top: { everybody: ["first"], team: [], maintainer: [] },
      pages: [
        {
          id: "first", group: "begin", en: "First page", zh: "第一页",
          question: { en: "First?", zh: "第一？" }, lines: 4, old: [],
          sections: [{ id: "write", en: "Write", zh: "写", for: "everybody", from: ["first.write"], owns: ["first.open"] }],
        },
        {
          id: "missing", group: "begin", en: "Missing page", zh: "缺少的页面",
          question: { en: "Missing?", zh: "缺少？" }, lines: 3, old: [],
          sections: [],
        },
      ],
      plain: [],
    };
    writeFileSync(join(dir, "pages.json"), JSON.stringify(book));
    writeFileSync(join(dir, "first.md"), "# First\n\n![drawing](first.svg)\r\n");
    writeFileSync(join(dir, "first.zh-CN.md"), "# 第一页\n\n![图](first.svg)\r\n");
    writeFileSync(join(dir, "first.svg"), "<svg/>\r\n");
    writeFileSync(join(dir, "missing.svg"), "<svg>unused</svg>\n");
    const { meta, body, owners } = await loadRepoGuide(packGuide(root));
    assert.deepEqual(meta.written, ["first"]);
    assert.deepEqual(Object.keys(body.pages), ["first"]);
    assert.deepEqual(body.pages.first, { en: "# First\n\n![drawing](first.svg)\n", zh: "# 第一页\n\n![图](first.svg)\n" });
    assert.deepEqual(body.drawings, { "first.svg": "<svg/>\n" });
    assert.deepEqual(owners, guideOwners(meta));
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("system.guide-reader: missing guide round-trips empty metadata, body and synchronous owners", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(import.meta.dirname);
  const { meta, body, owners } = await loadRepoGuide(packed);
  assert.deepEqual(meta, { groups: [], top: { everybody: [], team: [], maintainer: [] }, pages: [], plain: [], written: [] });
  assert.deepEqual(body, { pages: {}, drawings: {} });
  assert.deepEqual(owners, guideOwners(meta));
});

test("system.guide-reader: a team page and a team word cannot be reached by somebody alone in any of the six ways (with planted fault)", {
  tags: ["system.guide-reader"],
}, async () => {
  const { meta, body } = await syntheticWithTeamPage();
  const solo: GuideWhenEnv = { workspace: "solo" };
  const member: GuideWhenEnv = { workspace: "team" };
  const maintainer: GuideWhenEnv = { workspace: "team", role: "maintainer" };

  assert.equal(audienceWhen("everybody"), undefined);
  assert.deepEqual(audienceWhen("team"), { workspace: "team" });
  assert.deepEqual(audienceWhen("maintainer"), { workspace: "team", role: "maintainer" });

  const soloAccess = guideAccess(meta, solo);
  const memberAccess = guideAccess(meta, member);
  const maintainerAccess = guideAccess(meta, maintainer);

  // Way 1: first page (top pages & groups)
  assert.equal(soloAccess.visibleGroups().some(g => g.for !== "everybody"), false);
  assert.equal(soloAccess.visiblePages().some(p => p.id === "share-tasks" || p.id === "lead-start"), false);
  assert.equal(soloAccess.topPages().some(p => p.id === "share-tasks" || p.id === "lead-start"), false);
  assert.equal(memberAccess.visiblePages().some(p => p.id === "share-tasks"), true);
  assert.equal(memberAccess.visiblePages().some(p => p.id === "lead-start"), false);
  assert.equal(maintainerAccess.visiblePages().some(p => p.id === "lead-start"), true);

  // Way 2: search (neither team page nor team words match for solo)
  assert.equal(searchGuide(meta, body, solo, "Share tasks").some(h => h.page.id === "share-tasks" || h.page.id === "lead-start"), false, 'solo search must not return team page for "Share tasks"');
  for (const word of ["teammate", "colleague", "同事", "和别人分担任务", "维护者", "governance"]) {
    const hits = searchGuide(meta, body, solo, word);
    assert.equal(hits.some(h => h.page.id === "share-tasks" || h.page.id === "lead-start"), false, `solo search must not return team page for "${word}"`);
    assert.equal(hits.length, 0, `solo search must not match team word "${word}"`);
  }
  assert.ok(searchGuide(meta, body, member, "colleague").some(h => h.page.id === "share-tasks"), "team member finds team page by body word");
  assert.ok(searchGuide(meta, body, member, "同事").some(h => h.page.id === "share-tasks"), "team member finds team page in Chinese");
  assert.equal(searchGuide(meta, body, member, "governance").some(h => h.page.id === "lead-start"), false, "non-maintainer cannot search maintainer page");
  assert.ok(searchGuide(meta, body, maintainer, "governance").some(h => h.page.id === "lead-start"), "maintainer finds maintainer page");

  // Way 3: links (a link to a team page redirects solo to the first common page it adds to)
  const linked = parseGuideLink("share-tasks.md#give-a-task-to-somebody-or-give-it-back", "tasks");
  assert.deepEqual(linked, { page: "share-tasks", anchor: "give-a-task-to-somebody-or-give-it-back" });
  const linkResolved = soloAccess.resolveTarget({ page: linked!.page, section: linked!.anchor }, "en");
  assert.equal(linkResolved.kind, "redirect");
  if (linkResolved.kind === "redirect") {
    assert.equal(linkResolved.page.id, "tasks");
    assert.equal(linkResolved.from, "share-tasks");
  }

  // Way 4: a page opened directly (system.open-guide { page: "share-tasks" })
  const direct = soloAccess.resolveTarget({ page: "share-tasks", section: "give" }, "en");
  assert.equal(direct.kind, "redirect");
  if (direct.kind === "redirect") assert.equal(direct.page.id, "tasks");
  const leadDirect = soloAccess.resolveTarget({ page: "lead-start" }, "en");
  assert.equal(leadDirect.kind, "redirect", "maintainer page follows adds chain (lead-start -> devices) to first written common page");
  if (leadDirect.kind === "redirect") assert.equal(leadDirect.page.id, "devices");
  const unwrittenAddsDirect = soloAccess.resolveTarget({ page: "lead-orphan" }, "en");
  assert.equal(unwrittenAddsDirect.kind, "home", "maintainer page with no written common target falls back to home");

  // Way 5: How this works (team-only feature returns null for solo, resolves for team)
  assert.equal(soloAccess.ownerFor(["board.accepts"]), null);
  assert.equal(soloAccess.ownerFor(["identity.invite"]), null);
  assert.equal(memberAccess.ownerFor(["board.accepts"])?.page, "share-tasks");
  assert.equal(memberAccess.ownerFor(["identity.invite"]), null);
  assert.equal(maintainerAccess.ownerFor(["identity.invite"])?.page, "lead-start");

  // Way 6: help guide/<page> (readPage shared with zone agent)
  const agentReadSolo = soloAccess.readPage(body, "share-tasks", "en");
  assert.equal(agentReadSolo?.page.id, "tasks");
  assert.equal(agentReadSolo?.redirectedFrom, "share-tasks");
  assert.equal(agentReadSolo?.markdown.includes("colleague"), false);
  const agentReadTeam = memberAccess.readPage(body, "share-tasks", "en");
  assert.equal(agentReadTeam?.page.id, "share-tasks");
  assert.equal(agentReadTeam?.redirectedFrom, undefined);

  // Planted fault: an env whose When gate erroneously allows team workspace leaks all six ways
  const plantedBrokenEnv: GuideWhenEnv = { workspace: "solo", allows: () => true };
  const brokenAccess = guideAccess(meta, plantedBrokenEnv);
  assert.equal(brokenAccess.visiblePages().some(p => p.id === "share-tasks"), true, "planted fault reaches team page on home");
  assert.equal(searchGuide(meta, body, plantedBrokenEnv, "colleague").some(h => h.page.id === "share-tasks"), true, "planted fault reaches team word in search");
  assert.equal(brokenAccess.resolveTarget({ page: "share-tasks" }, "en").kind, "page", "planted fault opens team page directly");
  assert.equal(brokenAccess.ownerFor(["board.accepts"])?.page, "share-tasks", "planted fault exposes team feature in How this works");
  assert.equal(brokenAccess.readPage(body, "share-tasks", "en")?.page.id, "share-tasks", "planted fault exposes team page to agent help");
});

test("system.guide-reader: every existing page opens and all its links lead somewhere in both languages (with planted fault)", {
  tags: ["system.guide-reader"],
}, async () => {
  const { meta, body } = await loadRepoGuide();
  const access = guideAccess(meta, { workspace: "team", role: "maintainer" });
  const linkRe = /!?\[[^\]]*\]\(([^)\s]+)\)/g;

  for (const id of meta.written) {
    for (const lang of ["en", "zh"] as const) {
      const read = access.readPage(body, id, lang);
      assert.ok(read, `page ${id} (${lang}) must open`);
      assert.ok(read.markdown.trim().length > 0, `page ${id} (${lang}) must have content`);

      const pageMeta = read.page;
      const headings = [...read.markdown.matchAll(/^##\s+(.+)$/gm)].map(m => headingAnchor(m[1]!));
      assert.ok(headings.length > 0, `page ${id} (${lang}) has section headings`);

      for (const match of read.markdown.matchAll(linkRe)) {
        const isImage = match[0]!.startsWith("!");
        const href = match[1]!;
        if (/^https?:\/\//i.test(href)) continue;
        if (isImage) {
          assert.ok(body.drawings[href], `drawing ${href} in ${id} (${lang}) must be packed`);
          continue;
        }
        // Skip the GitHub language-switcher link on line 3
        if (href === `${id}.zh-CN.md` || href === `${id}.md`) continue;
        const parsed = parseGuideLink(href, id);
        assert.ok(parsed, `link ${href} in ${id} (${lang}) must parse`);
        const resolved = access.resolveTarget({ page: parsed.page, section: parsed.anchor }, lang);
        assert.equal(resolved.kind, "page", `link ${href} in ${id} (${lang}) must resolve to an openable page`);
        if (parsed.anchor && resolved.kind === "page") {
          assert.ok(resolved.section, `anchor #${parsed.anchor} in ${href} from ${id} (${lang}) must match a section`);
        }
      }
    }
  }

  // Planted fault: a broken link to an unwritten page or unknown anchor fails to resolve to a page/section
  const brokenPage = access.resolveTarget({ page: "nonexistent-page" }, "en");
  assert.equal(brokenPage.kind, "home", "planted broken page link does not open a page");
  const brokenAnchor = access.resolveTarget({ page: "settings", section: "no-such-heading-anchor" }, "en");
  assert.equal(brokenAnchor.kind, "page");
  if (brokenAnchor.kind === "page") assert.equal(brokenAnchor.section, undefined, "planted broken anchor resolves to no section");
});

test("system.guide-reader: How this works is missing where the feature is plain or its page is not written (with planted fault)", {
  tags: ["system.guide-reader"],
}, async () => {
  const { meta } = await loadRepoGuide();
  const solo = guideAccess(meta, { workspace: "solo" });

  // Written, non-plain features resolve to their owning page and section
  assert.deepEqual(
    { page: solo.ownerFor(["board.open"])?.page, section: solo.ownerFor(["board.open"])?.section },
    { page: "tasks", section: "write" },
  );
  assert.deepEqual(
    { page: solo.ownerFor(["comment.write"])?.page, section: solo.ownerFor(["comment.write"])?.section },
    { page: "comment", section: "write" },
  );
  assert.deepEqual(
    { page: solo.ownerFor(["decision.create"])?.page, section: solo.ownerFor(["decision.create"])?.section },
    { page: "decide", section: "write" },
  );

  // Plain features return null
  assert.ok(meta.plain.length > 0);
  for (const plainFeature of meta.plain.slice(0, 10)) {
    assert.equal(solo.ownerFor([plainFeature]), null, `plain feature ${plainFeature} must not show How this works`);
  }

  const missing = guideAccess({ ...meta, written: meta.written.filter(id => id !== "waiting" && id !== "calendar") }, { workspace: "solo" });
  assert.equal(missing.ownerFor(["inbox.open"]), null);
  assert.equal(missing.ownerFor(["calendar.page"]), null);
  assert.equal(solo.ownerFor(["inbox.open"])?.page, "waiting");
  const plainBoard: GuideMeta = { ...meta, plain: [...meta.plain, "board.open"] };
  assert.equal(guideAccess(plainBoard, { workspace: "solo" }).ownerFor(["board.open"]), null);
});

test("system.guide-reader: search finds pages by title, question, heading and body text in both languages", {
  tags: ["system.guide-reader"],
}, async () => {
  const { meta, body } = await loadRepoGuide();
  const env: GuideWhenEnv = { workspace: "solo" };

  assert.ok(searchGuide(meta, body, env, "Keep track of tasks").some(h => h.page.id === "tasks"), "English title");
  assert.ok(searchGuide(meta, body, env, "管理任务").some(h => h.page.id === "tasks"), "Chinese title");
  assert.ok(searchGuide(meta, body, env, "renwu").some(h => h.page.id === "tasks"), "Pinyin matching from shared match index");
  assert.ok(searchGuide(meta, body, env, "good-looking file").some(h => h.page.id === "export"), "English question");
  assert.ok(searchGuide(meta, body, env, "怎样记下要做的事").some(h => h.page.id === "tasks"), "Chinese question");
  assert.ok(searchGuide(meta, body, env, "Resolve, reopen or delete").some(h => h.page.id === "comment"), "English heading");
  assert.ok(searchGuide(meta, body, env, "原文变了以后").some(h => h.page.id === "comment"), "Chinese heading");
  assert.ok(searchGuide(meta, body, env, "Awaiting acceptance").some(h => h.page.id === "tasks"), "English body text");
  assert.ok(searchGuide(meta, body, env, "访达").some(h => h.page.id === "start"), "Chinese body text");
});

test("system.guide-reader: prose needs the complete phrase in the introduction or section", {
  tags: ["system.guide-reader"],
}, async () => {
  const { meta } = await loadRepoGuide();
  const tasks = meta.pages.find(page => page.id === "tasks")!;
  const section = tasks.sections[0]!;
  const body = {
    pages: { tasks: { en: "Blue ink", zh: `同一事件\n\n## ${section.zh}\n\n分别提醒和交给你的任务。` } },
    drawings: {},
  };
  const search = createGuideSearcher(meta, body, { workspace: "solo" });
  for (const query of ["同事", "和别人分担任务", "同一事件的来历", "blue ink cartridge"]) {
    assert.equal(search(query).some(hit => hit.page.id === tasks.id), false, query);
  }
  assert.equal(search("BLUE INK").find(hit => hit.page.id === tasks.id)?.snippet, "Blue ink");
  assert.equal(search("同一事件").find(hit => hit.page.id === tasks.id)?.snippet, "同一事件");
  assert.equal(search("分别提醒").find(hit => hit.page.id === tasks.id)?.section?.id, section.id);
});

test("system.guide-reader: every paired shortcut in every guide page adapts to the device", {
  tags: ["system.guide-reader"],
}, () => {
  const dir = resolve(repoRoot, "docs/guide");
  for (const file of readdirSync(dir).filter(name => name.endsWith(".md"))) {
    const language = file.endsWith(".zh-CN.md") ? "zh" : "en";
    const lines = readFileSync(join(dir, file), "utf8").split("\n");
    for (const [index, line] of lines.entries()) {
      for (const [mac, key] of line.matchAll(/Cmd\+([\w+.-]+)/g)) {
        const other = `Ctrl+${key}`;
        if (!line.includes(other)) continue;
        for (const platform of ["mac", "windows", "linux", "phone"] as const) {
          const shown = adaptGuideMarkdown(line, { language, platform });
          const where = `${file}:${index + 1} on ${platform}: ${mac}`;
          assert.doesNotMatch(shown, /(?:Cmd|Mod)\+/, where);
          if (platform === "mac" || platform === "phone") assert.doesNotMatch(shown, /Ctrl\+/, where);
          if (platform !== "phone") assert.ok(shown.includes(platform === "mac" ? formatDeviceKey(true, mac) : other), where);
        }
      }
    }
  }
});

test("system.guide-reader: the wording around a shortcut does not change its binding or leave a fragment on phones", {
  tags: ["system.guide-reader"],
}, () => {
  const en = "Run **Comment** (by default, Cmd+Shift+M on macOS or Ctrl+Shift+M on Windows or Linux).";
  const zh = "运行**评论**（macOS 默认按 Cmd+Shift+M，Windows 和 Linux 默认按 Ctrl+Shift+M）。";
  const hotkeys = { forCommand: (name: string) => name === "Comment" ? "⌘K" : name === "评论" ? "" : null };
  assert.equal(adaptGuideMarkdown(en, { language: "en", platform: "mac", hotkeys }), "Run **Comment** (⌘K).");
  assert.equal(adaptGuideMarkdown(en + " Run **Comment** again.", { language: "en", platform: "mac", hotkeys }),
    "Run **Comment** (⌘K). Run **Comment** (⌘K) again.");
  assert.equal(adaptGuideMarkdown(zh, { language: "zh", platform: "linux", hotkeys }), "运行**评论**。");
  const palette = { forCommand: (name: string) => name === "command-palette:open" ? "Ctrl+Alt+P" : null };
  const open = "按 Cmd+P（Windows 或 Linux 按 Ctrl+P）打开命令面板。";
  assert.equal(adaptGuideMarkdown(open, { language: "zh", platform: "linux", hotkeys: palette }), "按 Ctrl+Alt+P 打开命令面板。");
  assert.equal(adaptGuideMarkdown(open, { language: "zh", platform: "phone" }), "打开命令面板。");
  const ask = "Press **Ask**, or use Mod+Enter (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux).";
  assert.equal(adaptGuideMarkdown(ask, { language: "en", platform: "phone" }), "Press **Ask**.");
  const submit = "点**提问**或按 Cmd+Enter（Windows 和 Linux 按 Ctrl+Enter），即可发送。";
  assert.equal(adaptGuideMarkdown(submit, { language: "zh", platform: "phone" }), "点**提问**，即可发送。");
  const folders = "Use Cmd+Shift+. in Finder, Hidden items in Windows File Explorer or Ctrl+H on Linux.";
  const sample = "`Cmd+P (Ctrl+P on Windows and Linux)`";
  for (const line of [folders, sample]) assert.equal(adaptGuideMarkdown(line, { language: "en", platform: "mac" }), line);
});

test("system.guide-reader: shortcuts adapt to this device's key bindings and phone touch instructions", {
  tags: ["system.guide-reader"],
}, () => {
  const commentEn = readFileSync(resolve(repoRoot, "docs/guide/comment.md"), "utf8");
  const commentZh = readFileSync(resolve(repoRoot, "docs/guide/comment.zh-CN.md"), "utf8");
  const tasksEn = readFileSync(resolve(repoRoot, "docs/guide/tasks.md"), "utf8");

  // Custom device hotkey on macOS
  const macCustom = adaptGuideMarkdown(commentEn, {
    language: "en",
    platform: "mac",
    hotkeys: { forCommand: name => name === "Comment on the selection or the note" ? "⌘⌥K" : null },
  });
  assert.equal(macCustom.includes("# Comment on a note"), false, "strips duplicate H1");
  assert.equal(macCustom.includes("简体中文"), false, "strips GitHub language switcher");
  assert.ok(macCustom.includes("⌘⌥K"), "shows custom hotkey bound on this device");
  assert.equal(macCustom.includes("Ctrl+Shift+M"), false, "no Windows key on macOS");
  assert.ok(macCustom.includes("⌘↵") || macCustom.includes("⌘Enter"), "shows Mac Enter shortcut");

  // Custom device hotkey on Windows (Chinese)
  const winCustom = adaptGuideMarkdown(commentZh, {
    language: "zh",
    platform: "windows",
    hotkeys: { forCommand: name => name === "评论选中的文字或整篇笔记" ? "Ctrl+Alt+C" : null },
  });
  assert.ok(winCustom.includes("Ctrl+Alt+C"), "shows custom Windows hotkey in Chinese");
  assert.equal(winCustom.includes("Cmd+Shift+M"), false, "no macOS Cmd+ on Windows");
  assert.ok(winCustom.includes("Ctrl+Enter"), "shows Ctrl+Enter on Windows");

  // Phone hides desktop keyboard shortcuts and keeps finger instructions
  const phoneTasks = adaptGuideMarkdown(tasksEn, {
    language: "en",
    platform: "phone",
    hotkeys: { forCommand: () => null },
  });
  assert.equal(/Cmd\+|Ctrl\+/.test(phoneTasks), false, "phone shows no Cmd+/Ctrl+ keyboard shortcuts");
  assert.ok(phoneTasks.includes("On a phone, press the last sign in the bar at the bottom"), "phone keeps the finger way named on the page");
});
