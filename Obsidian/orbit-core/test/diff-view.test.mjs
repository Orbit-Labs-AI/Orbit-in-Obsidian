import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeDom, makeObsidian, loadCore, elementsIn } from "./helpers/kit-timeline-diff-dom.mjs";

const GIT_PATCH = [
  "diff --git a/a.txt b/a.txt",
  "index c9e9e05..c61fe5e 100644",
  "--- a/a.txt",
  "+++ b/a.txt",
  "@@ -1,5 +1,5 @@",
  " one",
  "-two",
  "+TWO",
  " three",
  " four",
  " five",
  "@@ -8,3 +8,4 @@ seven",
  " eight",
  " nine",
  " ten",
  "+eleven",
  "diff --git a/bin.dat b/bin.dat",
  "index 0f49c4a..4c2de3c 100644",
  "Binary files a/bin.dat and b/bin.dat differ",
  "diff --git a/empty-added.txt b/empty-added.txt",
  "new file mode 100644",
  "index 0000000..e69de29",
  "diff --git a/eof.txt b/eof.txt",
  "index 2802503..15c57e8 100644",
  "--- a/eof.txt",
  "+++ b/eof.txt",
  "@@ -1 +1 @@",
  "-no newline at end",
  "\\ No newline at end of file",
  "+no newline at end, edited",
  "\\ No newline at end of file",
  "diff --git a/gone.md b/gone.md",
  "deleted file mode 100644",
  "index e213d06..0000000",
  "--- a/gone.md",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-删除我",
  "diff --git a/mode.sh b/mode.sh",
  "old mode 100644",
  "new mode 100755",
  "diff --git a/old-name.md b/new-name.md",
  "similarity index 65%",
  "rename from old-name.md",
  "rename to new-name.md",
  "index fe716ad..e459602 100644",
  "--- a/old-name.md",
  "+++ b/new-name.md",
  "@@ -1,5 +1,5 @@",
  " move me",
  " line 2",
  "-line 3",
  "+line 3 changed",
  " line 4",
  " line 5",
  "diff --git a/with space.txt b/with space.txt",
  "index 1275430..a67a12a 100644",
  "--- a/with space.txt\t",
  "+++ b/with space.txt\t",
  "@@ -1 +1,2 @@",
  " same",
  "+more",
  "diff --git \"a/\\344\\270\\255\\346\\226\\207 \\347\\233\\256\\345\\275\\225/\\347\\254\\224\\350\\256\\260.md\" \"b/\\344\\270\\255\\346\\226\\207 \\347\\233\\256\\345\\275\\225/\\347\\254\\224\\350\\256\\260.md\"",
  "index 2c99090..f619d25 100644",
  "--- \"a/\\344\\270\\255\\346\\226\\207 \\347\\233\\256\\345\\275\\225/\\347\\254\\224\\350\\256\\260.md\"\t",
  "+++ \"b/\\344\\270\\255\\346\\226\\207 \\347\\233\\256\\345\\275\\225/\\347\\254\\224\\350\\256\\260.md\"\t",
  "@@ -1,2 +1,3 @@",
  " 你好",
  "-世界",
  "+世界！",
  "+<script>alert(1)</script>",
  "",
].join("\n");

const PURE_MOVES = [
  "diff --git a/new-name.md b/copied.md",
  "similarity index 100%",
  "copy from new-name.md",
  "copy to copied.md",
  "diff --git a/a.txt b/renamed-a.txt",
  "similarity index 100%",
  "rename from a.txt",
  "rename to renamed-a.txt",
  "",
].join("\n");

const BINARY_PATCH = [
  "diff --git a/bin.dat b/bin.dat",
  "index 4c2de3c..cd51e3a 100644",
  "GIT binary patch",
  "literal 7",
  "OcmZSJ<jBo0N(BG}uK~pX",
  "",
  "literal 10",
  "RcmZQzWKPP=ODw810ssqh0=xhK",
  "",
].join("\n");

const COMBINED_PATCH = [
  "diff --cc eof.txt",
  "index 3b45c7d,bf5beeb..20b117f",
  "--- a/eof.txt",
  "+++ b/eof.txt",
  "@@@ -1,1 -1,1 +1,1 @@@",
  "- no newline at end, editedmain",
  " -no newline at end, editedside",
  "++merged",
  "",
].join("\n");

function longPatch(lines, { path = "big.js" } = {}) {
  const body = [];
  for (let index = 0; index < lines; index++) body.push(index % 3 === 0 ? `-old ${index}` : index % 3 === 1 ? `+new ${index}` : ` same ${index}`);
  const removed = body.filter(line => line[0] !== "+").length, added = body.filter(line => line[0] !== "-").length;
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${removed} +1,${added} @@`, ...body, ""].join("\n");
}

function setup({ width = 800, elementCostMs = 0, dark = false } = {}) {
  const dom = makeDom({ width, elementCostMs, dark });
  const obsidian = makeObsidian();
  const host = dom.doc.createElement("div");
  dom.doc.body.appendChild(host);
  const module = loadCore("ui/diff-view.js", { obsidian: obsidian.module });
  return { ...dom, host, module, obsidian };
}

const lineRows = root => root.querySelectorAll(".orbit-ui-diff-line, .orbit-ui-diff-pair");
const fileByPath = (root, path) => [...root.querySelectorAll("section.orbit-ui-diff-file")].find(section => section.dataset.path === path);

describe("orbit-core ui/diff-view: parsePatch", () => {
  it("reads a headerless GitHub patch into one file whose lines carry old and new numbers", () => {
    const { module } = setup();
    const { files, truncated } = module.parsePatch("@@ -1,3 +1,4 @@ intro\n a\n-b\n+B\n+c\n d", { path: "docs/x.md", status: "modified" });
    assert.equal(truncated, false);
    assert.equal(files.length, 1);
    const [file] = files;
    assert.deepEqual([file.path, file.status, file.additions, file.deletions], ["docs/x.md", "modified", 2, 1]);
    assert.equal(file.hunks[0].section, "intro");
    assert.deepEqual(file.hunks[0].lines.map(line => [line.kind, line.oldNumber, line.newNumber, line.text]), [
      ["context", 1, 1, "a"], ["removed", 2, 0, "b"], ["added", 0, 2, "B"], ["added", 0, 3, "c"], ["context", 3, 4, "d"],
    ]);
  });

  it("decodes git's quoted octal paths as UTF-8 and drops the tab git writes after a path with spaces", () => {
    const { module } = setup();
    const { files } = module.parsePatch(GIT_PATCH);
    assert.deepEqual(files.map(file => file.path), ["a.txt", "bin.dat", "empty-added.txt", "eof.txt", "gone.md", "mode.sh", "new-name.md", "with space.txt", "中文 目录/笔记.md"]);
    assert.deepEqual(files.at(-1).hunks[0].lines.map(line => line.text), ["你好", "世界", "世界！", "<script>alert(1)</script>"]);
  });

  it("names added, deleted, renamed, copied, binary and mode-only files", () => {
    const { module } = setup();
    const byPath = Object.fromEntries(module.parsePatch(GIT_PATCH).files.map(file => [file.path, file]));
    assert.equal(byPath["empty-added.txt"].status, "added");
    assert.equal(byPath["empty-added.txt"].hunks.length, 0);
    assert.equal(byPath["gone.md"].status, "deleted");
    assert.equal(byPath["gone.md"].deletions, 1);
    assert.deepEqual([byPath["new-name.md"].status, byPath["new-name.md"].oldPath, byPath["new-name.md"].similarity], ["renamed", "old-name.md", 65]);
    assert.equal(byPath["bin.dat"].binary, true);
    assert.deepEqual([byPath["mode.sh"].oldMode, byPath["mode.sh"].newMode, byPath["mode.sh"].hunks.length], ["100644", "100755", 0]);
    const moves = module.parsePatch(PURE_MOVES).files;
    assert.deepEqual(moves.map(file => [file.status, file.oldPath, file.path, file.hunks.length]), [["copied", "new-name.md", "copied.md", 0], ["renamed", "a.txt", "renamed-a.txt", 0]]);
    const literal = module.parsePatch(BINARY_PATCH).files;
    assert.deepEqual(literal.map(file => [file.path, file.binary, file.hunks.length]), [["bin.dat", true, 0]]);
  });

  it("attaches 'No newline at end of file' to the line before it, on either side", () => {
    const { module } = setup();
    const eof = module.parsePatch(GIT_PATCH).files.find(file => file.path === "eof.txt");
    assert.deepEqual(eof.hunks[0].lines.map(line => [line.kind, line.noNewline]), [["removed", true], ["added", true]]);
  });

  it("marks a hunk that ends before its header's line counts as cut off, and the file and the result with it", () => {
    const { module } = setup();
    const cut = module.parsePatch("@@ -1,10 +1,10 @@\n same\n-old\n+new\n", { path: "cut.txt" });
    assert.equal(cut.truncated, true);
    assert.equal(cut.files[0].truncated, true);
    assert.equal(cut.files[0].hunks[0].truncated, true);
    assert.equal(cut.files[0].hunks[0].lines.length, 3);
    const followed = module.parsePatch(["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,5 +1,5 @@", " a", "diff --git a/y b/y", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-y", "+Y"].join("\n"));
    assert.deepEqual(followed.files.map(file => [file.path, file.truncated, file.hunks[0].lines.length]), [["x", true, 1], ["y", false, 2]]);
  });

  it("stops reading at maxChars on a line boundary and reports the patch as cut off", () => {
    const { module } = setup();
    const text = longPatch(300);
    const capped = module.parsePatch(text, { maxChars: 500 });
    assert.equal(capped.truncated, true);
    const lines = capped.files[0].hunks[0].lines;
    assert.ok(lines.length > 10 && lines.length < 60);
    assert.ok(lines.every(line => /^(old|new|same) \d+$/.test(line.text)));
    assert.equal(module.PATCH_MAX_CHARS, 2097152);
  });

  it("ends a hunk by its line counts, so a plain multi-file diff starts each file at its --- line", () => {
    const { module } = setup();
    const plain = ["--- one.txt\t2026-11-01 10:00:00", "+++ one.txt\t2026-11-02 10:00:00", "@@ -1 +1 @@", "-a", "+b", "--- two.txt", "+++ two.txt", "@@ -1,2 +1,2 @@", "--- kept as a removed line", "+++ kept as an added line", " end"].join("\n");
    const { files } = module.parsePatch(plain);
    assert.deepEqual(files.map(file => file.path), ["one.txt", "two.txt"]);
    assert.deepEqual(files[1].hunks[0].lines.map(line => [line.kind, line.text]), [["removed", "-- kept as a removed line"], ["added", "++ kept as an added line"], ["context", "end"]]);
  });

  it("never throws on text that is not a patch, and gives the caller's file when GitHub sent no patch", () => {
    const { module } = setup();
    for (const junk of ["", "hello\nworld", "@@ nonsense @@", "\\ No newline at end of file", "diff --git", "+++ ", null, undefined, 42]) {
      assert.doesNotThrow(() => module.parsePatch(junk));
    }
    assert.deepEqual(module.parsePatch("just words\n- and a dash\n").files, []);
    const missing = module.parsePatch(undefined, { path: "docs/new.md", oldPath: "docs/old.md", status: "renamed" });
    assert.deepEqual(missing.files.map(file => [file.path, file.oldPath, file.status, file.hunks.length]), [["docs/new.md", "docs/old.md", "renamed", 0]]);
    assert.equal(module.parsePatch(undefined, { path: "img.png", status: "removed", binary: true }).files[0].status, "deleted");
  });

  it("reads a CRLF patch like an LF patch", () => {
    const { module } = setup();
    const { files } = module.parsePatch("@@ -1,2 +1,2 @@\r\n keep\r\n-old\r\n+new\r\n", { path: "w.txt" });
    assert.deepEqual(files[0].hunks[0].lines.map(line => [line.kind, line.text]), [["context", "keep"], ["removed", "old"], ["added", "new"]]);
    assert.equal(files[0].truncated, false);
  });

  it("recognizes a combined diff of a merge and does not read it as a normal diff", () => {
    const { module } = setup();
    const { files } = module.parsePatch(COMBINED_PATCH);
    assert.deepEqual(files.map(file => [file.path, file.combined, file.hunks.length]), [["eof.txt", true, 0]]);
  });
});

describe("orbit-core ui/diff-view: diffView", () => {
  it("puts outside text in the DOM only as text nodes: markup and script-looking input create no element", async () => {
    const { doc, host, module, stats, clock } = setup();
    const hostile = [
      "diff --git \"a/<b>x</b>.md\" \"b/<b>x</b>.md\"",
      "--- \"a/<b>x</b>.md\"",
      "+++ \"b/<b>x</b>.md\"",
      "@@ -1,2 +1,3 @@ <i onmouseover=alert(1)>section</i>",
      " <img src=x onerror=alert(1)>",
      "-<script>alert(1)</script>",
      "+<script>alert(2)</script>",
      "+<a href=\"javascript:alert(3)\">&lt;click&gt;</a>",
      "",
    ].join("\n");
    const view = module.diffView(host, { patch: hostile });
    await clock.drain();
    assert.equal(stats.htmlWrites, 0);
    for (const tag of ["script", "img", "b", "i", "a"]) assert.equal(stats.created.get(tag) || 0, 0, `no <${tag}> may be created`);
    assert.ok(elementsIn(view.el).every(element => ["div", "span", "section", "button", "svg", "ins", "del"].includes(element.localName)));
    const texts = [...view.el.querySelectorAll(".orbit-ui-diff-text")].map(span => span.textContent);
    assert.deepEqual(texts, ["<img src=x onerror=alert(1)>", "<script>alert(1)</script>", "<script>alert(2)</script>", "<a href=\"javascript:alert(3)\">&lt;click&gt;</a>"]);
    assert.equal(view.el.querySelector(".orbit-ui-diff-context").textContent, "<i onmouseover=alert(1)>section</i>");
    assert.equal(view.el.querySelector(".orbit-ui-diff-path").textContent, "<b>x</b>.md");
    view.dispose();
    assert.equal(doc.body.contains(view.el), false);
  });

  it("draws at most firstRows rows synchronously, then the rest in slices that stay within the frame budget", async () => {
    const { host, module, clock, win } = setup({ elementCostMs: 0.1 });
    const view = module.diffView(host, { patch: longPatch(900), rowCap: 5000 });
    const firstPaint = lineRows(view.el).length + view.el.querySelectorAll(".orbit-ui-diff-hunk, .orbit-ui-diff-file-head").length;
    assert.equal(firstPaint, module.DIFF_FIRST_PAINT_ROWS);
    const { FRAME_SLICE_MS } = loadCore("runtime/frame.js");
    let previous = lineRows(view.el).length, steps = 0, largest = 0;
    while (lineRows(view.el).length < 900 && steps < 500) {
      const before = clock.now;
      await clock.frame();
      const drawn = lineRows(view.el).length - previous;
      previous += drawn;
      if (drawn) largest = Math.max(largest, drawn);
      steps++;
      assert.ok(clock.now - before >= 0);
    }
    assert.equal(lineRows(view.el).length, 900);
    const rowCostMs = 0.1 * 4;
    assert.ok(largest * rowCostMs <= FRAME_SLICE_MS + rowCostMs + 0.6, `a slice drew ${largest} rows`);
    assert.ok(steps > 10, "the remaining rows took several slices");
    await view.ready;
    view.dispose();
    assert.equal(win.document.body.contains(view.el), false);
  });

  it("keeps rows past the row cap behind a Show more button that draws the next page", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: longPatch(250), rowCap: 100, firstRows: 20 });
    await clock.drain();
    const rowsNow = () => view.el.querySelectorAll(".orbit-ui-diff-line, .orbit-ui-diff-hunk").length;
    assert.equal(rowsNow(), 100);
    const more = () => view.el.querySelector(".orbit-ui-diff-more button[data-action='more']");
    assert.match(more().textContent, /100/);
    more().click();
    await clock.drain();
    assert.equal(rowsNow(), 200);
    assert.match(more().textContent, /51/);
    more().click();
    await clock.drain();
    assert.equal(rowsNow(), 251);
    assert.equal(more(), null);
    view.dispose();
  });

  it("builds nothing for a folded file until it opens", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: GIT_PATCH, open: file => file.path === "a.txt" });
    await clock.drain();
    const renamed = fileByPath(view.el, "new-name.md");
    assert.equal(renamed.querySelector(".orbit-ui-diff-body"), null);
    const toggle = renamed.querySelector("button.orbit-ui-diff-file-toggle");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    const opening = view.open("new-name.md");
    await clock.drain();
    await opening;
    const body = renamed.querySelector(".orbit-ui-diff-body");
    assert.ok(body);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(toggle.getAttribute("aria-controls"), body.id);
    assert.equal(body.querySelectorAll(".orbit-ui-diff-line").length, 6);
    view.open("new-name.md", false);
    assert.equal(body.hidden, true);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    view.dispose();
  });

  it("answers a click on a file header in the same task: expanded state, first rows and a reveal, and reports the toggle", async () => {
    const { host, module, clock, leftovers } = setup();
    const toggles = [];
    const view = module.diffView(host, { patch: GIT_PATCH, open: false, onToggle: (file, open) => toggles.push([file.path, open]) });
    await clock.drain();
    const section = fileByPath(view.el, "a.txt");
    const toggle = section.querySelector("button.orbit-ui-diff-file-toggle");
    toggle.click();
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(section.classList.contains("is-open"));
    const body = section.querySelector(".orbit-ui-diff-body");
    assert.equal(toggle.getAttribute("aria-controls"), body.id);
    assert.equal(body.querySelectorAll(".orbit-ui-diff-line").length, 10);
    assert.ok(body.classList.contains("orbit-ui-reveal"));
    assert.deepEqual(toggles, [["a.txt", true]]);
    toggle.click();
    assert.equal(body.hidden, true);
    assert.equal(body.classList.contains("orbit-ui-reveal"), false);
    assert.deepEqual(toggles, [["a.txt", true], ["a.txt", false]]);
    await clock.drain();
    assert.equal(leftovers().timers, 0);
    view.dispose();
  });

  it("draws the headers of a large diff in slices as well, and opens a file asked for before its header exists", async () => {
    const { host, module, clock } = setup({ elementCostMs: 0.05 });
    const patch = Array.from({ length: 400 }, (_, index) => longPatch(3, { path: `f${index}.txt` })).join("");
    const view = module.diffView(host, { patch, firstRows: 40, open: false });
    const synchronous = view.el.querySelectorAll("section.orbit-ui-diff-file").length;
    assert.ok(synchronous >= 1 && synchronous <= 40, `${synchronous} headers were built at once`);
    view.open("f399.txt");
    await clock.drain();
    assert.equal(view.el.querySelectorAll("section.orbit-ui-diff-file").length, 400);
    const last = fileByPath(view.el, "f399.txt");
    assert.ok(last.classList.contains("is-open"));
    assert.equal(last.querySelectorAll(".orbit-ui-diff-line").length, 3);
    assert.equal(fileByPath(view.el, "f398.txt").classList.contains("is-open"), false);
    view.dispose();
  });

  it("reads no layout while it builds", async () => {
    const { host, module, clock, stats } = setup();
    const before = stats.layoutReads;
    const view = module.diffView(host, { patch: GIT_PATCH + PURE_MOVES, open: true, mode: "split" });
    await clock.drain();
    assert.equal(stats.layoutReads, before);
    view.dispose();
  });

  it("takes a new file's path and status from the set() that brings its patch, while display settings persist", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: "@@ -1 +1 @@\n-a\n+b\n", path: "one.md", status: "renamed", oldPath: "zero.md", mode: "split" });
    view.set({ patch: "@@ -1 +1 @@\n-c\n+d\n", path: "two.md" });
    await clock.drain();
    const [file] = view.files;
    assert.deepEqual([file.path, file.status, file.oldPath], ["two.md", "modified", ""]);
    assert.equal(view.mode, "split");
    view.dispose();
  });

  it("opens files in order while the opened rows fit one row cap, and always opens the first file", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: [longPatch(30, { path: "a.js" }), longPatch(30, { path: "b.js" }), longPatch(30, { path: "c.js" })].join(""), rowCap: 70 });
    await clock.drain();
    const opened = [...view.el.querySelectorAll("section.orbit-ui-diff-file")].map(section => [section.dataset.path, section.classList.contains("is-open")]);
    assert.deepEqual(opened, [["a.js", true], ["b.js", true], ["c.js", false]]);
    view.dispose();
  });

  it("names each file's status, path and counts in its header, with five stat blocks in proportion", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: GIT_PATCH });
    await clock.drain();
    const header = path => fileByPath(view.el, path).querySelector("button.orbit-ui-diff-file-toggle");
    assert.equal(header("gone.md").querySelector(".orbit-ui-kind").getAttribute("aria-label"), "删除文件");
    assert.equal(header("gone.md").querySelector(".orbit-ui-kind").dataset.tone, "red");
    assert.equal(header("empty-added.txt").querySelector(".orbit-ui-kind").getAttribute("aria-label"), "新增文件");
    assert.equal(header("new-name.md").querySelector(".orbit-ui-diff-old").textContent, "old-name.md");
    assert.equal(header("中文 目录/笔记.md").querySelector(".orbit-ui-diff-dir").textContent, "中文 目录/");
    assert.equal(header("中文 目录/笔记.md").querySelector(".orbit-ui-diff-name").textContent, "笔记.md");
    const stat = header("a.txt").querySelector(".orbit-ui-diff-stat");
    assert.equal(stat.querySelector(".is-added").textContent, "+2");
    assert.equal(stat.querySelector(".is-removed").textContent, "−1");
    assert.deepEqual([...stat.querySelectorAll(".orbit-ui-diff-block")].map(block => block.className.split(" ")[1]), ["is-added", "is-added", "is-removed", "is-neutral", "is-neutral"]);
    assert.equal(header("bin.dat").querySelector(".orbit-ui-diff-stat"), null);
    view.dispose();
  });

  it("says why a file shows no lines: binary, empty, moved without changes, mode change, cut off or combined", async () => {
    const { host, module, clock } = setup();
    const notesOf = view => Object.fromEntries([...view.el.querySelectorAll("section.orbit-ui-diff-file")].map(section => [section.dataset.path, [...section.querySelectorAll(".orbit-ui-diff-note-text")].map(note => note.textContent)]));
    const view = module.diffView(host, { patch: GIT_PATCH + PURE_MOVES + COMBINED_PATCH, open: true });
    await clock.drain();
    const notes = notesOf(view);
    assert.deepEqual(notes["bin.dat"], ["二进制文件，不显示内容。"]);
    assert.deepEqual(notes["empty-added.txt"], ["这个文件是空的。"]);
    assert.deepEqual(notes["mode.sh"], ["文件模式从 100644 改为 100755。"]);
    assert.deepEqual(notes["copied.md"], ["复制了文件，内容没有改动。"]);
    assert.deepEqual(notes["renamed-a.txt"], ["只重命名了文件，内容没有改动。"]);
    assert.deepEqual(notes["eof.txt"], ["不显示合并提交的组合差异。"]);
    view.set({ patch: "@@ -1,9 +1,9 @@\n a\n", path: "cut.md" });
    await clock.drain();
    assert.deepEqual(notesOf(view)["cut.md"], ["差异过长，其余部分没有显示。"]);
    let opened = null;
    view.set({ patch: undefined, path: "big.bin", status: "modified", noteAction: { label: "在 GitHub 上查看", action: "github", onClick: file => { opened = file.path; } } });
    await clock.drain();
    const action = view.el.querySelector(".orbit-ui-diff-note button[data-action='github']");
    action.click();
    assert.equal(opened, "big.bin");
    view.dispose();
  });

  it("draws a partial hunk, such as the excerpt of a review comment, without calling it cut off", async () => {
    const { host, module, clock } = setup();
    const excerpt = "@@ -16,33 +16,40 @@ class Connection\n   open();\n-  retry(3);\n+  retry(5);";
    const view = module.diffView(host, { patch: excerpt, path: "src/connection.js", fileHeader: false, partial: true });
    await clock.drain();
    assert.equal(view.truncated, true);
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-note").length, 0);
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-line").length, 3);
    assert.ok(view.el.classList.contains("mod-bare"));
    assert.equal(view.el.querySelector(".orbit-ui-diff-file-head"), null);
    view.set({ partial: false });
    await clock.drain();
    assert.equal(view.el.querySelector(".orbit-ui-diff-note-text").textContent, "差异过长，其余部分没有显示。");
    view.dispose();
  });

  it("marks only the changed words of a line replaced one for one, and leaves a wholly new line unmarked", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: "@@ -1,2 +1,2 @@\n-the quick brown fox\n-abc\n+the quick red fox\n+xyz\n", path: "words.txt" });
    await clock.drain();
    const lines = [...view.el.querySelectorAll(".orbit-ui-diff-line")];
    assert.deepEqual(lines.map(line => line.querySelector("del, ins")?.textContent ?? null), ["brown", null, "red", null]);
    assert.equal(lines[0].querySelector(".orbit-ui-diff-text").textContent, "the quick brown fox");
    view.set({ wordMarks: false });
    await clock.drain();
    assert.equal(view.el.querySelectorAll("ins, del").length, 0);
    view.dispose();
  });

  it("shows the old line number on removed lines and the new number on the others", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: "@@ -10,3 +20,3 @@\n keep\n-gone\n+came\n tail\n", path: "n.txt" });
    await clock.drain();
    const numbers = [...view.el.querySelectorAll(".orbit-ui-diff-line")].map(line => [line.querySelector(".orbit-ui-diff-sign").textContent, line.querySelector(".orbit-ui-diff-num").textContent]);
    assert.deepEqual(numbers, [["", "20"], ["−", "11"], ["+", "21"], ["", "22"]]);
    assert.equal(view.el.querySelector(".orbit-ui-diff-range").textContent, "@@ −10,3 +20,3 @@");
    assert.equal(view.el.querySelector(".orbit-ui-diff-body").style.getPropertyValue("--orbit-ui-diff-digits"), "2");
    view.dispose();
  });

  it("unified mode keeps one number column; numbers: \"both\" is an option that shows the old and the new number of each line", async () => {
    const { host, module, clock } = setup();
    const patch = "@@ -10,3 +20,3 @@\n keep\n-gone\n+came\n tail\n";
    const view = module.diffView(host, { patch, path: "n.txt" });
    await clock.drain();
    const columns = () => [...view.el.querySelectorAll(".orbit-ui-diff-line")].map(line => [...line.querySelectorAll(".orbit-ui-diff-num")].map(cell => cell.textContent));
    assert.deepEqual(columns(), [["20"], ["11"], ["21"], ["22"]]);
    assert.equal(view.el.querySelector(".orbit-ui-diff-body").dataset.numbers, "one");
    view.set({ numbers: "both" });
    await clock.drain();
    assert.deepEqual(columns(), [["10", "20"], ["11", ""], ["", "21"], ["12", "22"]]);
    assert.equal(view.el.querySelector(".orbit-ui-diff-body").dataset.numbers, "both");
    assert.deepEqual([...view.el.querySelector(".orbit-ui-diff-line").querySelectorAll(".orbit-ui-diff-num")].map(cell => cell.className), ["orbit-ui-diff-num mod-old", "orbit-ui-diff-num mod-new"]);
    const splitting = view.setMode("split");
    await clock.drain();
    await splitting;
    assert.equal(view.el.querySelector(".orbit-ui-diff-body").dataset.numbers, "one");
    assert.ok([...view.el.querySelectorAll(".orbit-ui-diff-half")].every(half => half.querySelectorAll(".orbit-ui-diff-num").length <= 1));
    view.set({ mode: "unified", numbers: "three" });
    await clock.drain();
    assert.deepEqual(columns(), [["20"], ["11"], ["21"], ["22"]]);
    view.dispose();
  });

  it("pairs removed and added lines side by side in split mode and pads the shorter side", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: "@@ -1,4 +1,3 @@\n a\n-b\n-c\n+B\n d\n", path: "s.txt", mode: "split" });
    await clock.drain();
    const pairs = [...view.el.querySelectorAll(".orbit-ui-diff-pair")].map(pair => [...pair.querySelectorAll(".orbit-ui-diff-half")].map(half => `${half.className.split(" ")[1]}:${half.querySelector(".orbit-ui-diff-num")?.textContent ?? ""}`));
    assert.deepEqual(pairs, [["is-context:1", "is-context:1"], ["is-removed:2", "is-added:2"], ["is-removed:3", "is-empty:"], ["is-context:4", "is-context:3"]]);
    const switching = view.setMode("unified");
    await clock.drain();
    await switching;
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-pair").length, 0);
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-line").length, 5);
    view.dispose();
  });

  it("in auto mode waits for the first width measurement and switches to split at DIFF_SPLIT_MIN_PX", async () => {
    const { host, module, clock, resize, leftovers } = setup();
    const view = module.diffView(host, { patch: "@@ -1 +1 @@\n-a\n+b\n", path: "auto.txt", mode: "auto" });
    assert.equal(view.el.childNodes.length, 0);
    resize(view.el, module.DIFF_SPLIT_MIN_PX);
    await clock.drain();
    assert.equal(view.mode, "split");
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-pair").length, 1);
    resize(view.el, module.DIFF_SPLIT_MIN_PX - 1);
    await clock.drain();
    assert.equal(view.mode, "unified");
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-line").length, 2);
    view.setMode("split");
    assert.equal(leftovers().observers, 0);
    await clock.drain();
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-pair").length, 1);
    view.dispose();
    assert.equal(leftovers().observers, 0);
  });

  it("cuts a line longer than DIFF_LINE_MAX_CHARS and names how much is hidden", async () => {
    const { host, module, clock } = setup();
    const long = "x".repeat(module.DIFF_LINE_MAX_CHARS + 25);
    const view = module.diffView(host, { patch: `@@ -1 +1 @@\n-a\n+${long}\n`, path: "min.js" });
    await clock.drain();
    const text = view.el.querySelectorAll(".orbit-ui-diff-text")[1];
    assert.equal(text.firstChild.textContent.length, module.DIFF_LINE_MAX_CHARS);
    assert.equal(text.querySelector(".orbit-ui-diff-cut").getAttribute("aria-label"), "还有 25 个字符");
    view.dispose();
  });

  it("names the missing newline at the end of a file with an accessible mark", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: GIT_PATCH, open: file => file.path === "eof.txt" });
    await clock.drain();
    const marks = [...fileByPath(view.el, "eof.txt").querySelectorAll(".orbit-ui-diff-eof")];
    assert.equal(marks.length, 2);
    assert.ok(marks.every(mark => mark.getAttribute("role") === "img" && mark.getAttribute("aria-label") === "文件末尾没有换行符"));
    view.dispose();
  });

  it("lets a newer set() abort the slices of the older one, so no stale row is drawn", async () => {
    const { host, module, clock } = setup({ elementCostMs: 0.1 });
    const view = module.diffView(host, { patch: longPatch(600, { path: "first.js" }), firstRows: 10 });
    view.set({ patch: "@@ -1 +1 @@\n-a\n+b\n", path: "second.js" });
    await clock.drain();
    assert.deepEqual([...view.el.querySelectorAll("section.orbit-ui-diff-file")].map(section => section.dataset.path), ["second.js"]);
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-line").length, 2);
    view.dispose();
  });

  it("leaves no observer, frame, timer or listener behind once disposed, even mid-drawing", async () => {
    const { host, module, clock, resize, leftovers } = setup({ elementCostMs: 0.1 });
    const view = module.diffView(host, { patch: longPatch(800), mode: "auto" });
    resize(view.el, 400);
    await clock.frame();
    const drawn = view.el.querySelectorAll(".orbit-ui-diff-line").length;
    assert.ok(drawn > 0 && drawn < 800);
    view.dispose();
    assert.deepEqual(leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: leftovers().frames, timers: leftovers().timers });
    await clock.drain();
    assert.deepEqual(leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
    assert.equal(view.el.querySelectorAll(".orbit-ui-diff-line").length, drawn);
  });

  it("reports an error raised while drawing in slices instead of swallowing it", async () => {
    const { host, module, clock } = setup();
    const errors = [];
    const broken = { kind: "added", oldNumber: 0, newNumber: 1, noNewline: false, get text() { throw new Error("unreadable line"); } };
    const files = [{ path: "x.txt", oldPath: "", status: "modified", binary: false, combined: false, similarity: null, oldMode: "", newMode: "", additions: 1, deletions: 0, truncated: false, hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, section: "", truncated: false, lines: [broken] }] }];
    const view = module.diffView(host, { files, firstRows: 0, onError: error => errors.push(error.message) });
    await clock.drain();
    assert.deepEqual(errors, ["unreadable line"]);
    view.dispose();
  });

  it("asks for the diff kit layer, which carries this module's stylesheet", () => {
    const { doc, host, module } = setup();
    module.diffView(host, { patch: "" }).dispose();
    const layer = doc.head.querySelector("style[data-orbit-kit='diff']");
    assert.ok(layer);
    assert.match(layer.textContent, /\.orbit-ui-diff-line/);
    assert.ok(doc.head.querySelector("style[data-orbit-kit='tokens']"));
  });

  it("shows an empty state, not a blank region, when there is nothing to draw", async () => {
    const { host, module, clock } = setup();
    const view = module.diffView(host, { patch: "", emptyText: "没有改动" });
    await clock.drain();
    assert.equal(view.el.querySelector(".orbit-ui-diff-empty").textContent, "没有改动");
    assert.equal(view.el.getAttribute("aria-label"), "改动");
    view.dispose();
  });
});
