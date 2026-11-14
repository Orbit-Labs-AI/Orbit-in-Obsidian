"use strict";
// Publishing a final page from the vault to its project's repository as a pull request (Orbit Projects 0.0.1).
//
// The pure part (prepare, slug, branchCandidates, targetPath, pageLanguage, defaultTarget, publishedValue, parsePublished)
// turns a page into the text the repository gets: the suite's own front matter keys go, `%%…%%` comments go, "card" and
// "nocard" link titles go with a card's width, wiki links and relative links to vault pages become their text, and
// embeds become a line "(attachment: name)" and are listed as not published. Fenced code and inline code are left exactly
// as written. It also proposes where the page goes: the binding's folder, or docs/human/<language>/ by the page's text.
//
// The rest (publishPage, openPublishDialog) talks to GitHub and Obsidian: a new branch from the default branch's head,
// or one of the member's open pull requests whose branch starts with docs/ (so the pages of two languages go into one pull
// request); then the file; then the pull request when it is new; then `orbit_published` on the page. Nothing is deleted
// or merged, and a failure names the step and the branch.
const { createHash } = require("crypto");
const { ORDER, LEGACY_KEYS, reorder } = require("../../orbit-core/collab/properties");
const { t, language } = require("../../orbit-core/runtime/i18n");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";
const MAX_SUFFIX = 20;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// The suite's own keys: the property model's keys, the keys it replaces, and every orbit_ key (including later ones).
const SUITE_KEYS = new Set([...ORDER, ...LEGACY_KEYS]);
const suiteKey = key => SUITE_KEYS.has(key) || /^orbit_/i.test(key);

// Linear frontmatter splitter (handles BOM and empty `---\n---` without backtracking). Expects `\n` line endings.
function parseFrontmatterBlock(source) {
  let start = source.startsWith("\uFEFF") ? 1 : 0;
  if (!source.startsWith("---\n", start)) return null;
  const yamlStart = start + 4;
  if (source.startsWith("---", yamlStart)) {
    let end = yamlStart + 3;
    while (end < source.length && (source[end] === " " || source[end] === "\t")) end++;
    if (end === source.length || source[end] === "\n") return { yaml: "", bodyStart: end < source.length ? end + 1 : end };
  }
  let pos = yamlStart;
  while (pos < source.length) {
    const nl = source.indexOf("\n", pos);
    const lineEnd = nl === -1 ? source.length : nl;
    const line = source.slice(pos, lineEnd);
    const trimmed = line.replace(/[ \t]+$/, "");
    if (trimmed === "---" || trimmed === "...") {
      return { yaml: source.slice(yamlStart, pos - 1), bodyStart: nl === -1 ? source.length : nl + 1 };
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return null;
}

const isEscaped = (text, index) => {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
};

// Replaces CommonMark inline code spans (1+ matching backticks, bounded by blank lines) in strict O(n) time, returning
// `{ text, spans, marker }` so prose rewriting never touches inline code and restoration is collision-free.
function maskCodeSpans(text) {
  let marker = "\uE000OC_";
  while (text.includes(marker)) marker += "_";
  const spans = [];
  const chunks = text.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) {
    const chunk = chunks[c];
    if (!chunk.includes("`")) continue;
    const runs = [];
    const byLen = new Map();
    for (let pos = 0; pos < chunk.length; ) {
      if (chunk[pos] !== "`") { pos++; continue; }
      const start = pos;
      while (pos < chunk.length && chunk[pos] === "`") pos++;
      const len = pos - start;
      const idx = runs.length;
      runs.push({ start, len, escaped: isEscaped(chunk, start) });
      let bucket = byLen.get(len);
      if (!bucket) byLen.set(len, (bucket = []));
      bucket.push(idx);
    }
    if (runs.length < 2) continue;
    const cursorByLen = new Map();
    let out = "", copied = 0;
    for (let idx = 0; idx < runs.length; ) {
      const opener = runs[idx];
      if (opener.escaped) { idx++; continue; }
      const list = byLen.get(opener.len);
      let ptr = cursorByLen.get(opener.len) || 0;
      while (ptr < list.length && list[ptr] <= idx) ptr++;
      cursorByLen.set(opener.len, ptr);
      if (ptr >= list.length) { idx++; continue; }
      const closer = runs[list[ptr]];
      cursorByLen.set(opener.len, ptr + 1);
      const endPos = closer.start + closer.len;
      out += chunk.slice(copied, opener.start);
      spans.push(chunk.slice(opener.start, endPos));
      out += `${marker}${spans.length - 1}\uE001`;
      copied = endPos;
      while (idx < runs.length && runs[idx].start < endPos) idx++;
    }
    if (copied > 0) chunks[c] = out + chunk.slice(copied);
  }
  return { text: chunks.join(""), spans, marker };
}

function restoreCodeSpans(text, spans, marker) {
  if (!spans.length) return text;
  let out = "", pos = 0;
  while (pos < text.length) {
    const hit = text.indexOf(marker, pos);
    if (hit === -1) { out += text.slice(pos); break; }
    const end = text.indexOf("\uE001", hit + marker.length);
    if (end === -1) { out += text.slice(pos); break; }
    const idx = Number(text.slice(hit + marker.length, end));
    out += text.slice(pos, hit) + (Number.isInteger(idx) && idx >= 0 && idx < spans.length ? spans[idx] : text.slice(hit, end + 1));
    pos = end + 1;
  }
  return out;
}

// Single-pass bracket matching per paragraph chunk (unescaped `[` paired with `]`) in O(n) time.
function buildBracketCloseMap(chunk) {
  const closeOf = Object.create(null);
  const stack = [];
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "[") stack.push(i);
    else if (ch === "]" && stack.length > 0) closeOf[stack.pop()] = i;
  }
  return closeOf;
}

const unescapeMarkdown = value => String(value).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ])/g, "$1");

// Parses CommonMark inline link `(dest "title")` starting at `(` (`parenPos`), supporting `<path with spaces>`, balanced
// parens inside bare paths/URLs, and double-quoted, single-quoted or parenthesized optional titles.
function parseParenTarget(chunk, parenPos) {
  if (chunk[parenPos] !== "(") return null;
  let p = parenPos + 1;
  const skipWs = () => {
    while (p < chunk.length && (chunk[p] === " " || chunk[p] === "\t")) p++;
    if (chunk[p] === "\n") {
      p++;
      while (p < chunk.length && (chunk[p] === " " || chunk[p] === "\t")) p++;
    }
  };
  skipWs();
  let rawDest = "", target = "";
  if (chunk[p] === "<") {
    const angleStart = p++;
    while (p < chunk.length) {
      if (chunk[p] === "\\" && p + 1 < chunk.length) { p += 2; continue; }
      if (chunk[p] === ">" ) break;
      if (chunk[p] === "<" || chunk[p] === "\n") return null;
      p++;
    }
    if (chunk[p] !== ">") return null;
    rawDest = chunk.slice(angleStart, p + 1);
    target = unescapeMarkdown(chunk.slice(angleStart + 1, p).trim());
    p++;
  } else {
    const destStart = p;
    let depth = 0;
    while (p < chunk.length) {
      const ch = chunk[p];
      if (ch === "\\" && p + 1 < chunk.length) { p += 2; continue; }
      if (ch === "(") { depth++; p++; continue; }
      if (ch === ")") {
        if (depth === 0) break;
        depth--; p++; continue;
      }
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") break;
      const code = chunk.charCodeAt(p);
      if (code < 0x20 || code === 0x7f) return null;
      p++;
    }
    if (depth !== 0) return null;
    rawDest = chunk.slice(destStart, p);
    target = unescapeMarkdown(rawDest);
  }
  const beforeWs = p;
  skipWs();
  const hadWs = p > beforeWs;
  let title = null;
  if (p < chunk.length && chunk[p] !== ")") {
    if (!hadWs) return null;
    const open = chunk[p];
    if (open !== '"' && open !== "'" && open !== "(") return null;
    const close = open === "(" ? ")" : open;
    p++;
    const titleStart = p;
    while (p < chunk.length) {
      if (chunk[p] === "\\" && p + 1 < chunk.length) { p += 2; continue; }
      if (chunk[p] === close) break;
      if (open === "(" && chunk[p] === "(") return null;
      p++;
    }
    if (chunk[p] !== close) return null;
    title = unescapeMarkdown(chunk.slice(titleStart, p));
    p++;
    skipWs();
  }
  if (chunk[p] !== ")") return null;
  return { rawDest, target, title, end: p + 1 };
}

// The kept front matter lines and the stripped keys. Line based: a top-level `key:` starts an entry, and indented lines,
// list items and comments belong to the entry above them, which is how Obsidian writes front matter.
function stripFrontMatter(yaml) {
  const entries = [];
  for (const line of yaml.split(/\r?\n/)) {
    const key = /^([^\s#\-][^:]*?)\s*:(?:\s|$)/.exec(line)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
    if (key !== undefined || !entries.length) entries.push({ key: key ?? null, lines: [line] });
    else entries.at(-1).lines.push(line);
  }
  const kept = [], removed = [];
  for (const entry of entries) {
    if (entry.key !== null && suiteKey(entry.key)) removed.push(entry.key);
    else kept.push(...entry.lines);
  }
  return { yaml: kept.join("\n").trim() ? kept.join("\n") : "", removed };
}
// Splits Markdown into prose and fenced code: [{ code, text }]. A fence closes on the same character, at least as long.
function segments(body) {
  const out = [];
  let fence = null, buffer = [];
  const flush = code => { if (buffer.length) out.push({ code, text: buffer.join("\n") }); buffer = []; };
  for (const line of body.split("\n")) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!fence && marker) { flush(false); fence = marker; buffer.push(line); continue; }
    if (fence) {
      buffer.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(line)) { flush(true); fence = null; }
      continue;
    }
    buffer.push(line);
  }
  flush(Boolean(fence));
  return out;
}
const baseName = target => decodeURIComponentSafe(String(target).split("#")[0].split("|")[0].split("/").pop().trim());
function decodeURIComponentSafe(value) { try { return decodeURIComponent(value); } catch { return value; } }
// The text Obsidian shows for a wiki link: the alias, else the page name and heading ("page > heading").
function wikiText(inner) {
  const [target, alias] = inner.split("|");
  if (alias !== undefined && alias.trim()) return alias.trim();
  const [page, ...headings] = target.split("#");
  const name = page.trim() ? page.trim().split("/").pop().replace(/\.md$/i, "") : "";
  return [name, ...headings.map(part => part.trim()).filter(Boolean)].filter(Boolean).join(" > ");
}

function rewriteChunk(chunk, report, stripAllTargets = false) {
  const closeOf = buildBracketCloseMap(chunk);
  const attachment = name => { report.attachments.push(name); return `(attachment: ${name})`; };
  let out = "", i = 0;
  while (i < chunk.length) {
    if (!isEscaped(chunk, i)) {
      if (chunk.startsWith("![[", i)) {
        const close = chunk.indexOf("]]", i + 3);
        if (close !== -1 && !chunk.slice(i + 3, close).includes("\n")) {
          out += attachment(baseName(chunk.slice(i + 3, close)));
          i = close + 2;
          continue;
        }
      }
      if (chunk.startsWith("[[", i)) {
        const close = chunk.indexOf("]]", i + 2);
        if (close !== -1 && !chunk.slice(i + 2, close).includes("\n")) {
          report.links++;
          out += wikiText(chunk.slice(i + 2, close));
          i = close + 2;
          continue;
        }
      }
      if (chunk[i] === "!" && chunk[i + 1] === "[" && chunk[i + 2] !== "[") {
        const close = closeOf[i + 1];
        if (close !== undefined && chunk[close + 1] === "(") {
          const parsed = parseParenTarget(chunk, close + 1);
          if (parsed) {
            if (SCHEME.test(parsed.target)) out += stripAllTargets ? chunk.slice(i + 2, close) : chunk.slice(i, parsed.end);
            else out += attachment(baseName(parsed.target));
            i = parsed.end;
            continue;
          }
        }
      }
      if (chunk[i] === "[" && chunk[i + 1] !== "[" && !(i > 0 && chunk[i - 1] === "!" && !isEscaped(chunk, i - 1))) {
        const close = closeOf[i];
        if (close !== undefined && chunk[close + 1] === "(") {
          const parsed = parseParenTarget(chunk, close + 1);
          if (parsed) {
            let label = rewriteChunk(chunk.slice(i + 1, close), report, stripAllTargets);
            const cardTitle = parsed.title === "card" || parsed.title === "nocard";
            if (cardTitle) {
              report.cardTitles++;
              label = label.replace(/(?<!\\)\|\d{2,4}$/, "");
            }
            if (SCHEME.test(parsed.target) || parsed.target.startsWith("#")) {
              if (stripAllTargets) out += label;
              else if (cardTitle) out += `[${label}](${parsed.rawDest})`;
              else out += `[${label}${chunk.slice(close, parsed.end)}`;
            } else {
              report.links++;
              out += label;
            }
            i = parsed.end;
            continue;
          }
        }
      }
    }
    out += chunk[i++];
  }
  return out;
}

// Prose with inline code spans held aside, comments stripped, and Markdown/wiki links rewritten linearly (SLICE7-14).
function transformProse(text, report) {
  const masked = maskCodeSpans(text);
  let out = masked.text.replace(/%%[\s\S]*?%%/g, () => { report.comments++; return ""; });
  const chunks = out.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) {
    chunks[c] = rewriteChunk(chunks[c], report);
  }
  out = chunks.join("").replace(/\n{3,}/g, "\n\n");
  return restoreCodeSpans(out, masked.spans, masked.marker);
}
// { text, removed: { keys, comments, cardTitles, links, attachments } } for a page's full text.
function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const report = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  let front = "", body = source;
  const match = parseFrontmatterBlock(source);
  if (match) {
    const { yaml, removed } = stripFrontMatter(match.yaml);
    report.keys = removed; front = yaml ? `---\n${yaml}\n---\n` : ""; body = source.slice(match.bodyStart);
  }
  const text = segments(body).map(part => (part.code ? part.text : transformProse(part.text, report))).join("\n");
  const joined = front ? `${front}${text.startsWith("\n") ? "" : "\n"}${text}` : text.replace(/^\n+/, "");
  return { text: `${joined.replace(/\s+$/, "")}\n`, removed: report };
}
// The first 12 hex digits of the SHA-256 of the published text.
const textHash = text => createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 12);
// A branch-safe slug of a file name: letters and digits of any script, lowercase, joined by hyphens; "page" when none.
function slug(name) {
  const value = String(name || "").replace(/\.md$/i, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return value || "page";
}
const stamp = (date = new Date()) => `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
// docs/<slug>-<YYYYMMDD>, then -2, -3 … for a name that exists.
function branchCandidates(name, date = new Date()) {
  const first = `${BRANCH_PREFIX}${slug(name)}-${stamp(date)}`;
  return [first, ...Array.from({ length: MAX_SUFFIX - 1 }, (_, index) => `${first}-${index + 2}`)];
}
// A repository path for a page: relative segments, no dot segments, a Markdown file. Returns the path or null.
function targetPath(value) {
  const path = String(value || "").trim().replace(/^\/+/, "");
  if (!path || path.length > 255 || /[\\\u0000-\u001f\u007f]/.test(path) || !/\.md$/i.test(path)) return null;
  return path.split("/").every(part => part && part === part.trim() && part !== "." && part !== "..") ? path : null;
}
// "zh-CN" when the page's prose (without front matter, code, comments and link targets) has more Han characters than
// Latin words, else "en-US": a Chinese sentence with a few English names stays Chinese, and the other way round.
function pageLanguage(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n"), front = parseFrontmatterBlock(source);
  const body = segments(front ? source.slice(front.bodyStart) : source).filter(part => !part.code).map(part => part.text).join("\n");
  const masked = maskCodeSpans(body);
  const dummy = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  const cleaned = rewriteChunk(masked.text.replace(/%%[\s\S]*?%%/g, " "), dummy, true)
    .replace(/\uE000[^\uE001]*\uE001/g, " ")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const han = (cleaned.match(/\p{Script=Han}/gu) || []).length, words = (cleaned.match(/\p{Script=Latin}+/gu) || []).length;
  return han > words ? "zh-CN" : "en-US";
}
// The path the dialog proposes: <docs>/<file name>.md when the binding names a folder for published pages, else
// docs/human/<language>/<file name>.md by the page's text (`raw`), where the team's repositories keep pages for people.
const defaultTarget = (docs, fileName, raw = "") => targetPath(`${docs ? String(docs).replace(/\/+$/, "") : `docs/human/${pageLanguage(raw)}`}/${String(fileName).replace(/\.md$/i, "")}.md`);
const publishedValue = ({ repo, path, text, pr }) => `${repo}:${path}@${textHash(text)}#${pr}`;
function parsePublished(value) {
  const match = /^([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}):(.+)@([0-9a-f]{12})#(\d+)$/.exec(String(value || ""));
  return match ? { repo: match[1], path: match[2], hash: match[3], pr: Number(match[4]) } : null;
}

// ---- GitHub and Obsidian ----

// The member's open pull requests on `repo` whose branch starts with docs/ (from this repository, not a fork).
async function openDocsPulls(client, repo, viewer) {
  const pulls = await client.openPulls(repo);
  return pulls.filter(pull => pull?.user?.login?.toLowerCase() === String(viewer).toLowerCase() && String(pull?.head?.ref || "").startsWith(BRANCH_PREFIX)
    && (!pull.head.repo || pull.head.repo.full_name === repo));
}
// Why a page cannot be published now, or null. `plugin` gives projectOf, frontmatterOf, editRefusal and connected. Every
// reason is known on this device, so a refused page sends nothing to GitHub.
function refusal(plugin, file) {
  if (!file || file.extension !== "md") return t("Only Markdown pages can be published.");
  if (!plugin.projectOf(file.path)) return t("This page is not inside a project folder bound to a repository.");
  if (String(plugin.frontmatterOf(file)?.status || "").toLowerCase() === "review") return t("This page is waiting for review. Publish it after the review.");
  // Publishing writes orbit_published into the page: a member who may not edit it while the rules are enforced may not.
  const denied = plugin.editRefusal?.(file.path);
  if (denied) {
    if (denied.pending) return t("Waiting for Orbit Identity to verify edit permissions on this page.");
    const owners = (denied.owners || []).map(login => `@${login}`).join(language() === "en" ? ", " : "、");
    return owners ? t("You cannot edit this page, so you cannot publish it. In charge: {owners}.", { owners }) : t("You cannot edit this page, so you cannot publish it.");
  }
  if (!plugin.connected()) return t("Connect GitHub first.");
  return null;
}
// Publishes `file` with the confirmed choices: { target, pull } where pull is one of openDocsPulls' answers or null for a
// new branch. Returns { repo, path, branch, pr, url, value }.
async function publishPage(plugin, file, { target, pull = null }) {
  const problem = refusal(plugin, file);
  if (problem) throw new Error(problem);
  const path = targetPath(target);
  if (!path) throw new Error(t("Choose a repository path that ends in .md."));
  const project = plugin.projectOf(file.path), repo = project.repo, client = await plugin.client();
  if (!client) throw new Error(t("Connect GitHub first."));
  const { text } = prepare(await plugin.app.vault.read(file));
  let step = t("the branch"), branch = pull?.head?.ref || "", createdBranch = "", pullCreated = false;
  const fail = error => { throw new Error(t("Publishing stopped at {step} on branch {branch}: {reason}", { step, branch: branch || "—", reason: error?.message || String(error) })); };
  try {
    const info = await client.repo(repo), into = String(info?.default_branch || "main");
    if (pull) {
      const mine = await openDocsPulls(client, repo, plugin.connection.state().login);
      if (!mine.some(item => item.number === pull.number && item.head?.ref === branch)) throw new Error(t("That pull request is no longer open."));
    } else {
      const head = await client.ref(repo, into);
      if (!head) throw new Error(t("The default branch was not found."));
      branch = "";
      for (const candidate of branchCandidates(file.basename)) if (!(await client.ref(repo, candidate))) { branch = candidate; break; }
      if (!branch) throw new Error(t("Every branch name for today is taken."));
      await client.createRef(repo, branch, head);
      createdBranch = branch;
    }
    step = t("the file");
    const existing = await client.getContent(repo, path, branch);
    await client.putContent(repo, path, { message: `docs: publish ${path}`, text, branch, sha: existing?.sha });
    let number = pull?.number, url = pull?.html_url || "";
    if (!pull) {
      step = t("the pull request");
      const created = await client.createPull(repo, { title: `docs: ${file.basename}`, head: branch, base: into, body: "Published from the team vault with Orbit Projects." });
      number = created?.number; url = created?.html_url || "";
      if (!Number.isInteger(number)) throw new Error(t("GitHub answered with an error."));
      pullCreated = true;
    }
    step = t("the page property");
    let value = publishedValue({ repo, path, text, pr: number });
    await plugin.app.fileManager.processFrontMatter(file, frontmatter => { frontmatter[PROPERTY] = value; reorder(frontmatter); });
    // Obsidian's processFrontMatter re-serializes custom YAML properties (quotes, flow arrays, key ordering). Recompute
    // the published hash against the settled vault file so the Published tab does not mark it changed immediately (SLICE7-16).
    const postRaw = await plugin.app.vault.read(file);
    const { text: postText } = prepare(postRaw);
    const postValue = publishedValue({ repo, path, text: postText, pr: number });
    if (postValue !== value) {
      await plugin.app.fileManager.processFrontMatter(file, frontmatter => { frontmatter[PROPERTY] = postValue; reorder(frontmatter); });
      value = postValue;
    }
    return { repo, path, branch, pr: number, url, value };
  } catch (error) {
    // Clean up an orphan remote branch we created if pushing the file or creating the PR failed (SLICE7-17).
    if (createdBranch && !pullCreated) {
      try { await client.deleteRef(repo, createdBranch); } catch { /* Best-effort orphan branch cleanup. */ }
    }
    return fail(error);
  }
}
// The dialog for 「发布到仓库…」: repository, target path, new branch or an open docs/ pull request, and a preview of
// what is removed. Confirming calls publishPage with the chosen values.
async function openPublishDialog(plugin, file) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-core/collab/ui-kit");
  const problem = refusal(plugin, file);
  if (problem) { new Notice(problem); return null; }
  const project = plugin.projectOf(file.path), client = await plugin.client();
  if (!client) { new Notice(t("Connect GitHub first.")); return null; }
  const raw = await plugin.app.vault.read(file), { removed } = prepare(raw);
  let pulls = [];
  try { pulls = await openDocsPulls(client, project.repo, plugin.connection.state().login); } catch { pulls = []; }
  class PublishModal extends Modal {
    onOpen() {
      this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-projects-publish");
      this.titleEl.setText(t("Publish to the repository"));
      const el = this.contentEl;
      let target = defaultTarget(project.docs, file.basename, raw) || "", choice = "";
      new Setting(el).setName(t("Repository")).setDesc(project.repo);
      new Setting(el).setName(t("Path in the repository")).setDesc(t("The team's repositories keep pages for people under docs/human/<language>/."))
        .addText(text => { text.inputEl.dataset.field = "path"; text.setValue(target).onChange(value => { target = value; }); });
      new Setting(el).setName(t("Pull request")).setDesc(t("A new branch {branch}, or one of your open pull requests, so pages in two languages go into one pull request.", { branch: branchCandidates(file.basename)[0] }))
        .addDropdown(dropdown => {
          dropdown.selectEl.dataset.field = "pull";
          dropdown.addOption("", t("New branch and pull request"));
          for (const pull of pulls) dropdown.addOption(String(pull.number), `#${pull.number} ${pull.title} (${pull.head.ref})`);
          dropdown.onChange(value => { choice = value; });
        });
      const list = el.createEl("ul", { cls: "orbit-projects-publish-removed" });
      const line = text => list.createEl("li", { text });
      if (removed.keys.length) line(t("Properties removed: {keys}", { keys: removed.keys.join(", ") }));
      if (removed.comments) line(t("Comments removed: {count}", { count: removed.comments }));
      if (removed.cardTitles) line(t("Card link titles removed: {count}", { count: removed.cardTitles }));
      if (removed.links) line(t("Links to vault pages turned into text: {count}", { count: removed.links }));
      for (const name of removed.attachments) line(t("Not published: {name}", { name }));
      if (!list.childElementCount) line(t("The page is published as it is."));
      const status = el.createDiv({ cls: "orbit-projects-connect-status" });
      // The suite's footer order: Cancel (quiet), then the primary action, on the right; the kit's loading state while it
      // publishes.
      const footer = el.createDiv({ cls: "orbit-ui-modal-footer" });
      footer.createSpan({ cls: "orbit-ui-spacer" });
      kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => this.close() });
      const confirm = kit.button(footer, { label: t("Publish"), variant: "primary" });
      confirm.dataset.action = "publish";
      const busy = on => { confirm.disabled = on; confirm.classList.toggle("is-loading", on); if (on) confirm.setAttribute("aria-busy", "true"); else confirm.removeAttribute("aria-busy"); };
      confirm.addEventListener("click", async () => {
        busy(true); status.textContent = t("Publishing…"); status.removeAttribute("data-tone");
        try {
          const result = await plugin.publishPage(file.path, { target, pull: pulls.find(pull => String(pull.number) === choice) || null });
          this.close();
          new Notice(t("Published to {repo} in pull request #{pr}.", { repo: result.repo, pr: result.pr }));
        } catch (error) { status.textContent = error?.message || String(error); status.dataset.tone = "error"; busy(false); }
      });
    }
    onClose() { this.contentEl.empty(); }
  }
  const modal = new PublishModal(plugin.app);
  modal.open();
  return modal;
}

module.exports = { PROPERTY, BRANCH_PREFIX, prepare, textHash, slug, branchCandidates, targetPath, pageLanguage, defaultTarget, publishedValue, parsePublished,
  openDocsPulls, refusal, publishPage, openPublishDialog };
