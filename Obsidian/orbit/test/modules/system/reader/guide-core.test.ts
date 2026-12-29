import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { packGuide } from "../../../../scripts/guide-pack.ts";
import {
  adaptGuideMarkdown,
  audienceWhen,
  guideAccess,
  headingAnchor,
  parseGuideLink,
  searchGuide,
  type GuideBody,
  type GuideMeta,
  type GuideWhenEnv,
} from "../../../../src/shared/guide/index.ts";

const repoRoot = resolve(import.meta.dirname, "../../../../../..");

function decodePacked(base64: string): unknown {
  return JSON.parse(gunzipSync(Buffer.from(base64, "base64")).toString("utf8"));
}

function loadRepoGuide(): { meta: GuideMeta; body: GuideBody } {
  const packed = packGuide(repoRoot);
  return {
    meta: decodePacked(packed.meta) as GuideMeta,
    body: decodePacked(packed.body) as GuideBody,
  };
}

function syntheticWithTeamPage(): { meta: GuideMeta; body: GuideBody } {
  const { meta, body } = loadRepoGuide();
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

test("system.guide-reader: packGuide packs only existing pages, their drawings, and strips author notes", {
  tags: ["system.guide-reader"],
}, () => {
  const packed = packGuide(repoRoot);
  assert.equal(packed.v, 1);
  const meta = decodePacked(packed.meta) as GuideMeta;
  const body = decodePacked(packed.body) as GuideBody;
  const rawBook = JSON.parse(readFileSync(resolve(repoRoot, "docs/guide/pages.json"), "utf8")) as { pages: { id: string }[] };
  assert.equal(meta.pages.length, rawBook.pages.length);
  assert.ok(meta.written.length >= 6);
  for (const id of meta.written) {
    assert.ok(body.pages[id]?.en && body.pages[id]?.zh, `written page ${id} must carry both languages`);
  }
  const unwritten = rawBook.pages.map(p => p.id).find(id => !meta.written.includes(id));
  assert.ok(unwritten, "at least one unwritten page exists for packing proof");
  assert.equal(body.pages[unwritten!], undefined, "unwritten pages are not packed");
  assert.ok(body.drawings["task-states.svg"]?.includes("<svg"), "English drawing packed");
  assert.ok(body.drawings["task-states.zh-CN.svg"]?.includes("<svg"), "Chinese drawing packed");
  assert.equal("says" in (meta.pages[0]!.sections[0] as unknown as Record<string, unknown>), false, "author-only fields stripped");
});

test("system.guide-reader: a team page and a team word cannot be reached by somebody alone in any of the six ways (with planted fault)", {
  tags: ["system.guide-reader"],
}, () => {
  const { meta, body } = syntheticWithTeamPage();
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
}, () => {
  const { meta, body } = loadRepoGuide();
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
}, () => {
  const { meta } = loadRepoGuide();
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
}, () => {
  const { meta, body } = loadRepoGuide();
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
