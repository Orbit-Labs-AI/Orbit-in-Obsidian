import test from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-collab-core/test/load.cjs";

test("published Markdown keeps public text but not review details, private properties or vault paths", () => {
  const { prepare } = createSandbox({}).source("orbit-projects/src/publish-markdown.js");
  const pages = [
    {
      page: [
        "---",
        "title: Release notes",
        "Reviewer:",
        "  - alice",
        "  - bob",
        "orbit_review_decision: internal",
        "related: '[[Private/Roadmap]]'",
        "---",
        "> [!success|orbit-review-10000000-0000-4000-8000-000000000000] Agent 撰写 · bob 已审阅通过",
        "See [[Private/Plan#Dates|the schedule]] and [the draft][draft].",
        "![Preview](<Private/Release chart.png>)",
        "",
        "[draft]: <Private/Next release.md>",
      ].join("\r\n"),
      exported: "---\ntitle: Release notes\n---\n\nSee the schedule and [the draft][draft].\n(attachment: Release chart.png)\n",
    },
    {
      page: [
        "---",
        "Author: alice",
        "reviewed_by: bob",
        "---",
        "> [!danger] Agent 撰写 · 待 bob 审阅",
        "# Guide",
        "%%not for publication%%Use [the form](Private/Form.md) or [the site][web].",
        "",
        "[local]:",
        "  <Private/Form.md>",
        "[web]: https://example.org",
      ].join("\n"),
      exported: "# Guide\nUse the form or [the site][web].\n\n[web]: https://example.org\n",
    },
    {
      page: [
        '![[Private/Map.png|480]] and <img src="Private/Keys.svg">.',
        "![Public](https://example.org/photo.png)",
        "Keep `[[example]]`.<!-- ask alice -->",
      ].join("\n"),
      exported: "(attachment: Map.png) and (attachment: Keys.svg).\n![Public](https://example.org/photo.png)\nKeep `[[example]]`.\n",
    },
  ];
  for (const { page, exported } of pages) assert.equal(prepare(page).text, exported);
});
