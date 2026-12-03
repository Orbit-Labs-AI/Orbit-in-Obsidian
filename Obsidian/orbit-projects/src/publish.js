"use strict";
const { createHash } = require("crypto");
const { ORDER, LEGACY_KEYS } = require("../../orbit-core/collab/properties");
const { t, language } = require("../../orbit-core/runtime/i18n");
const publications = () => require("./publications");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";
const MAX_SUFFIX = 20;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const VAULT_SCHEME = /^(?:obsidian|file|app):/i;
const BARE_VAULT_URL = /<(?:obsidian|file|app):[^>\s]*>|\b(?:obsidian|file|app):\/\/[^\s)>\]]*/gi;
const REFERENCE_DEFINITION = /^ {0,3}\[(?!\^)(?:\\.|[^\\\]\n])+\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const HTML_LINK = /<a\b([^>]{0,2000})>([\s\S]{0,2000}?)<\/a\s*>/gi;
const HTML_SOURCE = /<(img|video|audio|source|iframe|embed|object)\b([^>]{0,2000})>/gi;
const PUBLISH_DEADLINE_MS = 5 * 60 * 1000;
const externalTarget = target => SCHEME.test(target) && !VAULT_SCHEME.test(target);
const SUITE_KEYS = new Set([...ORDER, ...LEGACY_KEYS]);
const suiteKey = key => SUITE_KEYS.has(key) || /^orbit_/i.test(key);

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

function stripFrontMatter(yaml) {
  const entries = [];
  for (const line of yaml.split(/\r?\n/)) {
    const key = /^([^\s#-][^:]*?)\s*:(?:\s|$)/.exec(line)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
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
const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/;
const COMMENT_MARKS = Object.freeze([["%%", "%%"], ["<!--", "-->"]]);

function closesFence(line, fence) {
  const marker = FENCE_OPEN.exec(line)?.[1];
  return Boolean(marker && marker[0] === fence[0] && marker.length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(line));
}

function commentFreeLine(line, startsInComment, report) {
  let rest = line, kept = "", open = startsInComment || "";
  while (rest) {
    if (open) {
      const close = rest.indexOf(open);
      if (close === -1) return { kept, open };
      rest = rest.slice(close + open.length);
      open = "";
      continue;
    }
    const masked = maskCodeSpans(rest);
    let start = -1, mark = null;
    for (const pair of COMMENT_MARKS) {
      const at = masked.text.indexOf(pair[0]);
      if (at !== -1 && (start === -1 || at < start)) { start = at; mark = pair; }
    }
    if (start === -1) return { kept: kept + rest, open: "" };
    report.comments++;
    kept += restoreCodeSpans(masked.text.slice(0, start), masked.spans, masked.marker);
    rest = restoreCodeSpans(masked.text.slice(start + mark[0].length), masked.spans, masked.marker);
    open = mark[1];
  }
  return { kept, open };
}

function splitPage(body, report) {
  const parts = [];
  let lines = [], pending = "", fence = null, inComment = false, code = false;
  const flush = () => {
    if (pending) { lines.push(pending); pending = ""; }
    if (lines.length) parts.push({ code, text: lines.join("\n") });
    lines = [];
  };
  for (const line of body.split("\n")) {
    if (fence) {
      lines.push(line);
      if (closesFence(line, fence)) { flush(); fence = null; code = false; }
      continue;
    }
    const marker = inComment ? null : FENCE_OPEN.exec(line)?.[1];
    if (marker) {
      flush();
      fence = marker; code = true;
      lines.push(line);
      continue;
    }
    const { kept, open } = commentFreeLine(line, inComment, report);
    pending += kept;
    inComment = open;
    if (!open) { lines.push(pending); pending = ""; }
  }
  flush();
  return parts;
}
const baseName = target => decodeURIComponentSafe(String(target).split("#")[0].split("|")[0].split("/").pop().trim());
function decodeURIComponentSafe(value) { try { return decodeURIComponent(value); } catch { return value; } }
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
            if (externalTarget(parsed.target)) out += stripAllTargets ? chunk.slice(i + 2, close) : chunk.slice(i, parsed.end);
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
            if (externalTarget(parsed.target) || parsed.target.startsWith("#")) {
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

const ATTRIBUTES = {
  href: /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i,
  data: /(?:^|\s)data\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i,
  src: /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i,
};
function attributeOf(attributes, name) {
  const match = ATTRIBUTES[name].exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

const vaultTarget = value => typeof value === "string" && value.trim() !== "" && !value.trim().startsWith("#") && !externalTarget(value.trim());

function rewriteHtml(text, report) {
  if (!text.includes("<")) return text;
  return text
    .replace(HTML_LINK, (whole, attributes, inner) => {
      if (!vaultTarget(attributeOf(attributes, "href"))) return whole;
      report.links++;
      return inner;
    })
    .replace(HTML_SOURCE, (whole, tag, attributes) => {
      const source = attributeOf(attributes, tag.toLowerCase() === "object" ? "data" : "src");
      if (!vaultTarget(source)) return whole;
      const name = baseName(source.trim());
      report.attachments.push(name);
      return `(attachment: ${name})`;
    });
}

function dropReferenceDefinitions(text, report) {
  if (!text.includes("]:")) return text;
  return text.split("\n").filter(line => {
    const match = REFERENCE_DEFINITION.exec(line);
    if (!match) return true;
    const target = unescapeMarkdown((match[1] ?? match[2] ?? "").trim());
    if (externalTarget(target) || target.startsWith("#")) return true;
    report.links++;
    return false;
  }).join("\n");
}

function transformProse(text, report) {
  const masked = maskCodeSpans(text);
  const chunks = rewriteHtml(dropReferenceDefinitions(masked.text, report), report).split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) chunks[c] = rewriteChunk(chunks[c], report);
  const out = chunks.join("").replace(BARE_VAULT_URL, () => { report.links++; return ""; }).replace(/\n{3,}/g, "\n\n");
  return restoreCodeSpans(out, masked.spans, masked.marker);
}

function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const report = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  let front = "", body = source;
  const match = parseFrontmatterBlock(source);
  if (match) {
    const { yaml, removed } = stripFrontMatter(match.yaml);
    report.keys = removed; front = yaml ? `---\n${yaml}\n---\n` : ""; body = source.slice(match.bodyStart);
  }
  const text = splitPage(body, report).map(part => (part.code ? part.text : transformProse(part.text, report))).join("\n");
  const joined = front ? `${front}${text.startsWith("\n") ? "" : "\n"}${text}` : text.replace(/^\n+/, "");
  return { text: `${joined.replace(/\s+$/, "")}\n`, removed: report };
}
const textHash = text => createHash("sha256").update(String(text), "utf8").digest("hex").slice(0, 12);
function slug(name) {
  const value = String(name || "").replace(/\.md$/i, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return value || "page";
}
const stamp = (date = new Date()) => `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
function branchCandidates(name, date = new Date()) {
  const first = `${BRANCH_PREFIX}${slug(name)}-${stamp(date)}`;
  return [first, ...Array.from({ length: MAX_SUFFIX - 1 }, (_, index) => `${first}-${index + 2}`)];
}
function targetPath(value) {
  const path = String(value || "").trim().replace(/^\/+/, "");
  if (!path || path.length > 255 || /[\\\u0000-\u001f\u007f]/.test(path) || !/\.md$/i.test(path)) return null;
  return path.split("/").every(part => part && part === part.trim() && part !== "." && part !== "..") ? path : null;
}
function pageLanguage(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n"), front = parseFrontmatterBlock(source);
  const dummy = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  const body = splitPage(front ? source.slice(front.bodyStart) : source, dummy).filter(part => !part.code).map(part => part.text).join("\n");
  const masked = maskCodeSpans(body);
  const cleaned = rewriteChunk(masked.text, dummy, true)
    .replace(/\uE000[^\uE001]*\uE001/g, " ")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const han = (cleaned.match(/\p{Script=Han}/gu) || []).length, words = (cleaned.match(/\p{Script=Latin}+/gu) || []).length;
  return han > words ? "zh-CN" : "en-US";
}
const defaultTarget = (docs, fileName, raw = "") => targetPath(`${docs ? String(docs).replace(/\/+$/, "") : `docs/human/${pageLanguage(raw)}`}/${String(fileName).replace(/\.md$/i, "")}.md`);
const publishedValue = ({ repo, path, hash, pr }) => `${repo}:${path}@${hash}#${pr}`;
function carriesPublished(plugin, file, raw) {
  if (Object.hasOwn(plugin.frontmatterOf(file) || {}, PROPERTY)) return true;
  const front = parseFrontmatterBlock(String(raw || "").replace(/\r\n/g, "\n"));
  return Boolean(front && /^orbit_published[ \t]*:/m.test(front.yaml));
}
function parsePublished(value) {
  const match = /^([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}):(.+)@([0-9a-f]{12})#(\d+)$/.exec(String(value || ""));
  return match ? { repo: match[1], path: match[2], hash: match[3], pr: Number(match[4]) } : null;
}

async function openDocsPulls(client, repo, viewer) {
  const pulls = await client.openPulls(repo);
  return pulls.filter(pull => pull?.user?.login?.toLowerCase() === String(viewer).toLowerCase() && String(pull?.head?.ref || "").startsWith(BRANCH_PREFIX)
    && (!pull.head.repo || pull.head.repo.full_name === repo));
}
function refusal(plugin, file) {
  if (!file || file.extension !== "md") return t("Only Markdown pages can be published.");
  if (!plugin.projectOf(file.path)) return t("This page is not inside a project folder bound to a repository.");
  if (String(plugin.frontmatterOf(file)?.status || "").toLowerCase() === "review") return t("This page is waiting for review. Publish it after the review.");
  const denied = plugin.editRefusal?.(file.path);
  if (denied) {
    if (denied.pending) return t("Waiting for Orbit Identity to verify edit permissions on this page.");
    const owners = (denied.owners || []).map(login => `@${login}`).join(language() === "en" ? ", " : "、");
    return owners ? t("You cannot edit this page, so you cannot publish it. In charge: {owners}.", { owners }) : t("You cannot edit this page, so you cannot publish it.");
  }
  if (!plugin.connected()) return t("Connect GitHub first.");
  return null;
}
const publishing = new Set();
const openDialogs = new Map();

const encodePathSegments = path => String(path).split("/").map(encodeURIComponent).join("/");

async function takenBranches(client, repo, candidates) {
  try {
    const answer = await client.conditional(client.url(`${client.repoPath(repo)}/git/matching-refs/heads/${encodePathSegments(candidates[0])}`));
    if (!Array.isArray(answer?.body)) return null;
    return new Set(answer.body.map(entry => String(entry?.ref || "").replace(/^refs\/heads\//, "")));
  } catch {
    return null;
  }
}

async function freeBranch(client, repo, candidates) {
  const taken = await takenBranches(client, repo, candidates);
  if (taken) return candidates.find(name => !taken.has(name)) || "";
  for (const candidate of candidates) if (!(await client.ref(repo, candidate))) return candidate;
  return "";
}

async function publishPage(plugin, file, { target, pull = null, onStep = null }) {
  const problem = refusal(plugin, file);
  if (problem) throw new Error(problem);
  const path = targetPath(target);
  if (!path) throw new Error(t("Choose a repository path that ends in .md."));
  if (publishing.has(file.path)) throw new Error(t("This page is being published already."));
  publishing.add(file.path);
  try { return await publishOnce(plugin, file, path, pull, onStep); }
  finally { publishing.delete(file.path); }
}

async function publishOnce(plugin, file, path, pull, onStep) {
  const project = plugin.projectOf(file.path), repo = project.repo, client = await plugin.client();
  if (!client) throw new Error(t("Connect GitHub first."));
  const tell = text => { try { onStep?.(text); } catch { return; } };
  const raw = await plugin.app.vault.read(file), { text } = prepare(raw);
  let step = t("the branch"), branch = pull?.head?.ref || "", createdBranch = "", pullCreated = false;
  const fail = error => { throw new Error(t("Publishing stopped at {step} on branch {branch}: {reason}", { step, branch: branch || "—", reason: error?.message || String(error) })); };
  try {
    let into, existing;
    if (pull) {
      tell(t("Checking the pull request…"));
      const [info, mine, current] = await Promise.all([client.repo(repo), openDocsPulls(client, repo, plugin.connection.state().login), client.getContent(repo, path, branch)]);
      into = String(info?.default_branch || "main");
      if (!mine.some(item => item.number === pull.number && item.head?.ref === branch)) throw new Error(t("That pull request is no longer open."));
      existing = current;
    } else {
      tell(t("Creating the branch…"));
      const candidates = branchCandidates(file.basename);
      const [info, free] = await Promise.all([client.repo(repo), freeBranch(client, repo, candidates)]);
      into = String(info?.default_branch || "main");
      if (!free) throw new Error(t("Every branch name for today is taken."));
      const head = await client.ref(repo, into);
      if (!head) throw new Error(t("The default branch was not found."));
      branch = free;
      const [, current] = await Promise.all([client.createRef(repo, branch, head), client.getContent(repo, path, head)]);
      createdBranch = branch;
      existing = current;
    }
    step = t("the file");
    tell(t("Uploading the page…"));
    await client.putContent(repo, path, { message: `docs: publish ${path}`, text, branch, sha: existing?.sha });
    let number = pull?.number, url = pull?.html_url || "";
    if (!pull) {
      step = t("the pull request");
      tell(t("Opening the pull request…"));
      const created = await client.createPull(repo, { title: `docs: ${file.basename}`, head: branch, base: into, body: "Published from the team vault with Orbit Projects." });
      number = created?.number; url = created?.html_url || "";
      if (!Number.isInteger(number)) throw new Error(t("GitHub answered with an error."));
      pullCreated = true;
    }
    step = t("the publication record");
    tell(t("Recording the publication…"));
    let hash = textHash(text);
    if (carriesPublished(plugin, file, raw)) {
      await plugin.app.fileManager.processFrontMatter(file, frontmatter => { delete frontmatter[PROPERTY]; });
      hash = textHash(prepare(await plugin.app.vault.read(file)).text);
    }
    const { record } = await publications().recordPublication(plugin, { by: plugin.connection.state().login, page: file.path, repo, path, hash, pr: number });
    return { repo, path, branch, pr: number, url, value: publishedValue(record), record };
  } catch (error) {
    if (createdBranch && !pullCreated) {
      try { await client.deleteRef(repo, createdBranch); } catch (cleanupError) { plugin.logger?.warn?.("projects.publish-cleanup-failed", { code: typeof cleanupError?.code === "string" ? cleanupError.code : cleanupError?.name || "error" }); }
    }
    return fail(error);
  }
}

async function previousPublication(plugin, file, project) {
  let record = null;
  try { record = (await publications().latestPublications(plugin)).get(file.path) || null; } catch { record = null; }
  const published = record ? publications().publicationInfo(record) : parsePublished(plugin.frontmatterOf(file)?.[PROPERTY]);
  return published && published.repo.toLowerCase() === String(project.repo).toLowerCase() ? published : null;
}

async function openPublishDialog(plugin, file) {
  const { Notice, Setting } = require("obsidian");
  const problem = refusal(plugin, file);
  if (problem) { new Notice(problem); return null; }
  if (openDialogs.has(file.path)) return openDialogs.get(file.path)?.modal || null;
  openDialogs.set(file.path, null);
  let raw;
  try { raw = await plugin.app.vault.read(file); }
  catch (error) { openDialogs.delete(file.path); throw error; }
  const { dialog } = require("../../orbit-core/ui/structures");
  const kit = require("../../orbit-core/collab/ui-kit");
  const project = plugin.projectOf(file.path);
  const { removed } = prepare(raw);
  const previous = await previousPublication(plugin, file, project);
  let target = previous?.path || defaultTarget(project.docs, file.basename, raw) || "";
  let choice = "", pulls = null, loading = null, dropdown = null, retry = null;

  function fillPulls() {
    if (!dropdown) return;
    const select = dropdown.selectEl;
    select.replaceChildren();
    dropdown.addOption("", t("New branch and pull request"));
    if (Array.isArray(pulls)) for (const pull of pulls) dropdown.addOption(String(pull.number), `#${pull.number} ${pull.title} (${pull.head.ref})`);
    else if (pulls === null) dropdown.addOption("loading", t("Loading your open pull requests…"));
    else dropdown.addOption("failed", t("Your open pull requests could not be loaded."));
    for (const option of select.querySelectorAll?.("option") || []) if (option.value === "loading" || option.value === "failed") option.disabled = true;
    dropdown.setValue(Array.isArray(pulls) && pulls.some(pull => String(pull.number) === choice) ? choice : "");
    if (retry) retry.hidden = !(pulls instanceof Error);
  }

  function loadPulls() {
    pulls = null;
    fillPulls();
    loading = (async () => {
      try {
        const client = await plugin.client();
        if (!client) throw new Error(t("Connect GitHub first."));
        const found = await openDocsPulls(client, project.repo, plugin.connection.state().login);
        if (!choice && previous && found.some(pull => pull.number === previous.pr)) choice = String(previous.pr);
        pulls = found;
      } catch (error) {
        pulls = error instanceof Error ? error : new Error(String(error));
      }
      fillPulls();
    })();
    return loading;
  }

  function build(h) {
    const body = h.body;
    new Setting(body).setName(t("Repository")).setDesc(project.repo);
    new Setting(body).setName(t("Path in the repository")).setDesc(t("The team's repositories keep pages for people under docs/human/<language>/."))
      .addText(text => { text.inputEl.dataset.field = "path"; text.setValue(target).onChange(value => { target = value; }); });
    const pullSetting = new Setting(body).setName(t("Pull request")).setDesc(t("A new branch {branch}, or one of your open pull requests, so pages in two languages go into one pull request.", { branch: branchCandidates(file.basename)[0] }))
      .addDropdown(control => {
        dropdown = control;
        control.selectEl.dataset.field = "pull";
        control.onChange(value => { choice = value === "loading" || value === "failed" ? "" : value; });
      });
    retry = kit.iconButton(pullSetting.controlEl, { icon: "rotate-cw", label: t("Retry"), size: "small", onClick: () => { void loadPulls(); } });
    retry.dataset.action = "retry-pulls";
    retry.hidden = true;
    fillPulls();
    const list = body.createEl("ul", { cls: "orbit-projects-publish-removed" });
    const line = text => list.createEl("li", { text });
    if (removed.keys.length) line(t("Properties removed: {keys}", { keys: removed.keys.join(", ") }));
    if (removed.comments) line(t("Comments removed: {count}", { count: removed.comments }));
    if (removed.cardTitles) line(t("Card link titles removed: {count}", { count: removed.cardTitles }));
    if (removed.links) line(t("Links to vault pages turned into text: {count}", { count: removed.links }));
    for (const name of removed.attachments) line(t("Not published: {name}", { name }));
    if (!list.childElementCount) line(t("The page is published as it is."));
    h.status?.el?.classList?.add("orbit-projects-connect-status");
  }

  async function publishChosen(h) {
    if (pulls === null && loading) await loading;
    const pull = Array.isArray(pulls) ? pulls.find(item => String(item.number) === choice) || null : null;
    const result = await plugin.publishPage(file.path, { target, pull, onStep: text => h.status?.set(text) });
    new Notice(t("Published to {repo} in pull request #{pr}.", { repo: result.repo, pr: result.pr }));
    return true;
  }

  const handle = dialog(plugin.app, {
    title: t("Publish to the repository"),
    size: "narrow",
    className: "orbit-projects-publish",
    cancel: true,
    primary: { label: t("Publish"), action: "publish", deadlineMs: PUBLISH_DEADLINE_MS, run: h => publishChosen(h) },
    onOpen: build,
    onClose: () => { openDialogs.delete(file.path); },
  });
  openDialogs.set(file.path, handle);
  handle.open();
  void loadPulls();
  return handle.modal;
}

module.exports = { PROPERTY, PUBLISH_DEADLINE_MS, prepare, textHash, branchCandidates, defaultTarget, parsePublished, refusal, publishPage, openPublishDialog };
