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
const { ORDER, LEGACY_KEYS, reorder } = require("../../orbit-collab-core/properties");
const { t, language } = require("../../orbit-collab-core/i18n");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";
const MAX_SUFFIX = 20;
const FRONT = /^(?:﻿)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// The suite's own keys: the property model's keys, the keys it replaces, and every orbit_ key (including later ones).
const SUITE_KEYS = new Set([...ORDER, ...LEGACY_KEYS]);
const suiteKey = key => SUITE_KEYS.has(key) || /^orbit_/i.test(key);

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
// Prose with inline code spans held aside, transformed, and the spans put back.
function transformProse(text, report) {
  const spans = [];
  let out = text.replace(/(`+)[^`\n](?:[^\n]*?[^`\n])?\1(?!`)/g, match => `\u0000${spans.push(match) - 1}\u0000`);
  out = out.replace(/%%[\s\S]*?%%/g, () => { report.comments++; return ""; });
  // The line stays English in every interface language: it is part of the published text, not of the interface.
  const attachment = name => { report.attachments.push(name); return `(attachment: ${name})`; };
  out = out.replace(/!\[\[([^\]\n]+)\]\]/g, (match, inner) => attachment(baseName(inner)));
  out = out.replace(/!\[([^\]\n]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\)/g, (match, alt, target) => (SCHEME.test(target) ? match : attachment(baseName(target))));
  // "card" and "nocard" titles go, and with them a card's width at the end of the link text (`[text|480](url "card")`;
  // as Orbit Cards reads it, two to four digits after a pipe that no backslash escapes). Other links keep their text.
  out = out.replace(/(?:(?<!\\)\|\d{2,4})?(\]\(<?[^)\s>]+>?)\s+"(?:no)?card"\)/g, (match, head) => { report.cardTitles++; return `${head})`; });
  out = out.replace(/\[\[([^\]\n]+)\]\]/g, (match, inner) => { report.links++; return wikiText(inner); });
  out = out.replace(/(^|[^!\\])\[([^\]\n]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\)/g, (match, before, label, target) => {
    if (SCHEME.test(target) || target.startsWith("#")) return match;
    report.links++; return `${before}${label}`;
  });
  return out.replace(/\n{3,}/g, "\n\n").replace(/\u0000(\d+)\u0000/g, (match, index) => spans[Number(index)]);
}
// { text, removed: { keys, comments, cardTitles, links, attachments } } for a page's full text.
function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const report = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  let front = "", body = source;
  const match = FRONT.exec(source);
  if (match) {
    const { yaml, removed } = stripFrontMatter(match[1]);
    report.keys = removed; front = yaml ? `---\n${yaml}\n---\n` : ""; body = source.slice(match[0].length);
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
  const source = String(raw || "").replace(/\r\n/g, "\n"), front = FRONT.exec(source);
  const prose = segments(front ? source.slice(front[0].length) : source).filter(part => !part.code).map(part => part.text).join("\n")
    .replace(/`[^`\n]*`/g, " ").replace(/%%[\s\S]*?%%/g, " ").replace(/\]\([^)\n]*\)/g, "]").replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const han = (prose.match(/\p{Script=Han}/gu) || []).length, words = (prose.match(/\p{Script=Latin}+/gu) || []).length;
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
    const owners = denied.owners.map(login => `@${login}`).join(language() === "en" ? ", " : "、");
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
  let step = t("the branch"), branch = pull?.head?.ref || "";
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
    }
    step = t("the page property");
    const value = publishedValue({ repo, path, text, pr: number });
    await plugin.app.fileManager.processFrontMatter(file, frontmatter => { frontmatter[PROPERTY] = value; reorder(frontmatter); });
    return { repo, path, branch, pr: number, url, value };
  } catch (error) { return fail(error); }
}
// The dialog for 「发布到仓库…」: repository, target path, new branch or an open docs/ pull request, and a preview of
// what is removed. Confirming calls publishPage with the chosen values.
async function openPublishDialog(plugin, file) {
  const { Modal, Notice, Setting } = require("obsidian");
  const kit = require("../../orbit-collab-core/ui-kit");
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
