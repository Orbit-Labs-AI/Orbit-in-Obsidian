"use strict";
const { createHash } = require("crypto");
const { ORDER, LEGACY_KEYS } = require("../../orbit-core/collab/properties");
const { splitFrontmatter } = require("../../orbit-core/markdown/frontmatter");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { t, language } = require("../../orbit-core/runtime/i18n");
const publications = () => require("./publications");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";
const PUBLISH_DEADLINE_MS = 5 * 60 * 1000;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i, VAULT_SCHEME = /^(?:obsidian|file|app):/i;
const BARE_VAULT = /<(?:obsidian|file|app):[^>\s]*>|\b(?:obsidian|file|app):\/\/[^\s)>\]]*/gi;
const REF_DEF = /^ {0,3}\[(?!\^)(?:\\.|[^\\\]\n])+\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const HTML_LINK = /<a\b([^>]{0,2000})>([\s\S]{0,2000}?)<\/a\s*>/gi, HTML_SRC = /<(img|video|audio|source|iframe|embed|object)\b([^>]{0,2000})>/gi;
const SUITE_KEYS = new Set([...ORDER, ...LEGACY_KEYS]);
const extTarget = s => SCHEME.test(s) && !VAULT_SCHEME.test(s);
const unesc = s => String(s).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ])/g, "$1");
const baseName = s => { const p = String(s).split("#")[0].split("|")[0].split("/").pop().trim(); try { return decodeURIComponent(p); } catch { return p; } };
const vaultTarget = v => typeof v === "string" && v.trim() !== "" && !v.trim().startsWith("#") && !extTarget(v.trim());
const publishing = new Set(), openDialogs = new Map();

function isEscaped(s, i) { let n = 0; while (i > 0 && s[--i] === "\\") n++; return (n & 1) === 1; }

function maskCodeSpans(text) {
  let marker = "\uE000OC_";
  while (text.includes(marker)) marker += "_";
  const spans = [], chunks = text.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) {
    const ch = chunks[c];
    if (!ch.includes("`")) continue;
    const runs = [], byLen = new Map();
    for (let p = 0; p < ch.length;) {
      if (ch[p] !== "`") { p++; continue; }
      const s = p; while (ch[p] === "`") p++;
      const len = p - s, idx = runs.length;
      runs.push({ s, len, esc: isEscaped(ch, s) });
      (byLen.get(len) || (byLen.set(len, []), byLen.get(len))).push(idx);
    }
    if (runs.length < 2) continue;
    const cur = new Map();
    let out = "", pos = 0;
    for (let idx = 0; idx < runs.length;) {
      const op = runs[idx];
      if (op.esc) { idx++; continue; }
      const list = byLen.get(op.len);
      let ptr = cur.get(op.len) || 0;
      while (ptr < list.length && list[ptr] <= idx) ptr++;
      cur.set(op.len, ptr);
      if (ptr >= list.length) { idx++; continue; }
      const cl = runs[list[ptr]], end = cl.s + cl.len;
      cur.set(op.len, ptr + 1);
      out += ch.slice(pos, op.s) + `${marker}${spans.push(ch.slice(op.s, end)) - 1}\uE001`;
      pos = end;
      while (idx < runs.length && runs[idx].s < end) idx++;
    }
    if (pos) chunks[c] = out + ch.slice(pos);
  }
  return { text: chunks.join(""), spans, marker };
}

function restoreCodeSpans(text, spans, marker) {
  if (!spans.length) return text;
  let out = "", pos = 0;
  while (pos < text.length) {
    const hit = text.indexOf(marker, pos), end = hit < 0 ? -1 : text.indexOf("\uE001", hit + marker.length);
    if (end < 0) return out + text.slice(pos);
    const idx = Number(text.slice(hit + marker.length, end));
    out += text.slice(pos, hit) + (Number.isInteger(idx) && idx >= 0 && idx < spans.length ? spans[idx] : text.slice(hit, end + 1));
    pos = end + 1;
  }
  return out;
}

function parseParenTarget(ch, at) {
  if (ch[at] !== "(") return null;
  let p = at + 1, rawDest = "", target = "", title = null;
  const ws = () => { while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; if (ch[p] === "\n") { p++; while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; } };
  ws();
  if (ch[p] === "<") {
    const s = p++;
    while (p < ch.length && ch[p] !== ">") { if (ch[p] === "\\" && p + 1 < ch.length) p += 2; else if (ch[p] === "<" || ch[p] === "\n") return null; else p++; }
    if (ch[p] !== ">") return null;
    rawDest = ch.slice(s, ++p); target = unesc(rawDest.slice(1, -1).trim());
  } else {
    const s = p; let d = 0;
    while (p < ch.length) {
      const c = ch[p];
      if (c === "\\" && p + 1 < ch.length) { p += 2; continue; }
      if (c === "(") d++;
      else if (c === ")") { if (!d) break; d--; }
      else if (c <= " " || c === "\x7f") { if (" \t\r\n".includes(c)) break; return null; }
      p++;
    }
    if (d) return null;
    rawDest = ch.slice(s, p); target = unesc(rawDest);
  }
  const bWs = p; ws();
  if (p < ch.length && ch[p] !== ")") {
    const op = ch[p], cl = op === "(" ? ")" : op;
    if (p === bWs || !`"'(`.includes(op)) return null;
    const ts = ++p;
    while (p < ch.length && ch[p] !== cl) { if (ch[p] === "\\" && p + 1 < ch.length) p += 2; else if (op === "(" && ch[p] === "(") return null; else p++; }
    if (ch[p] !== cl) return null;
    title = unesc(ch.slice(ts, p++)); ws();
  }
  return ch[p] === ")" ? { rawDest, target, title, end: p + 1 } : null;
}

function splitPage(body, report) {
  const parts = [], MARKS = [["%%", "%%"], ["<!--", "-->"]];
  let lines = [], pending = "", fence = null, open = "", code = false;
  const flush = () => { if (pending) { lines.push(pending); pending = ""; } if (lines.length) parts.push({ code, text: lines.join("\n") }); lines = []; };
  for (const line of body.split("\n")) {
    if (fence) { lines.push(line); if (isFenceClose(line, fence)) { flush(); fence = null; code = false; } continue; }
    const op = open ? null : parseFenceOpen(line);
    if (op) { flush(); fence = op; code = true; lines.push(line); continue; }
    let rest = line;
    while (rest) {
      if (open) { const cl = rest.indexOf(open); if (cl < 0) { rest = ""; break; } rest = rest.slice(cl + open.length); open = ""; continue; }
      const m = maskCodeSpans(rest);
      let s = -1, pair = null;
      for (const mk of MARKS) { const at = m.text.indexOf(mk[0]); if (at >= 0 && (s < 0 || at < s)) { s = at; pair = mk; } }
      if (s < 0) { pending += rest; break; }
      report.comments++;
      pending += restoreCodeSpans(m.text.slice(0, s), m.spans, m.marker);
      rest = restoreCodeSpans(m.text.slice(s + pair[0].length), m.spans, m.marker);
      open = pair[1];
    }
    if (!open) { lines.push(pending); pending = ""; }
  }
  flush();
  return parts;
}

function rewriteChunk(ch, report, stripAll = false) {
  const closeOf = Object.create(null), stk = [];
  for (let i = 0; i < ch.length; i++) { if (ch[i] === "\\") i++; else if (ch[i] === "[") stk.push(i); else if (ch[i] === "]" && stk.length) closeOf[stk.pop()] = i; }
  const att = n => { report.attachments.push(n); return `(attachment: ${n})`; };
  let out = "", i = 0;
  while (i < ch.length) {
    if (!isEscaped(ch, i)) {
      if (ch.startsWith("![[", i) || ch.startsWith("[[", i)) {
        const emb = ch[i] === "!", len = emb ? 3 : 2, cl = ch.indexOf("]]", i + len);
        if (cl > 0 && !ch.slice(i + len, cl).includes("\n")) {
          const inner = ch.slice(i + len, cl);
          if (emb) out += att(baseName(inner));
          else {
            report.links++;
            const [tgt, alias] = inner.split("|");
            if (alias?.trim()) out += alias.trim();
            else { const [pg, ...hs] = tgt.split("#"); out += [pg.trim().split("/").pop().replace(/\.md$/i, ""), ...hs.map(x => x.trim())].filter(Boolean).join(" > "); }
          }
          i = cl + 2; continue;
        }
      }
      const isImg = ch[i] === "!" && ch[i + 1] === "[" && ch[i + 2] !== "[";
      const isLnk = !isImg && ch[i] === "[" && ch[i + 1] !== "[" && !(i > 0 && ch[i - 1] === "!" && !isEscaped(ch, i - 1));
      if (isImg || isLnk) {
        const cl = closeOf[isImg ? i + 1 : i], parsed = cl !== undefined && ch[cl + 1] === "(" ? parseParenTarget(ch, cl + 1) : null;
        if (parsed) {
          if (isImg) out += extTarget(parsed.target) ? (stripAll ? ch.slice(i + 2, cl) : ch.slice(i, parsed.end)) : att(baseName(parsed.target));
          else {
            let lbl = rewriteChunk(ch.slice(i + 1, cl), report, stripAll);
            const card = parsed.title === "card" || parsed.title === "nocard";
            if (card) { report.cardTitles++; lbl = lbl.replace(/(?<!\\)\|\d{2,4}$/, ""); }
            if (extTarget(parsed.target) || parsed.target.startsWith("#")) out += stripAll ? lbl : card ? `[${lbl}](${parsed.rawDest})` : `[${lbl}${ch.slice(cl, parsed.end)}`;
            else { report.links++; out += lbl; }
          }
          i = parsed.end; continue;
        }
      }
    }
    out += ch[i++];
  }
  return out;
}

function attrOf(attrs, name) { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs); return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null; }

function transformProse(text, report) {
  const masked = maskCodeSpans(text);
  let src = masked.text.includes("]:") ? masked.text.split("\n").filter(l => {
    const m = REF_DEF.exec(l);
    if (!m) return true;
    const tgt = unesc((m[1] ?? m[2] ?? "").trim());
    if (extTarget(tgt) || tgt.startsWith("#")) return true;
    report.links++; return false;
  }).join("\n") : masked.text;
  if (src.includes("<")) {
    src = src.replace(HTML_LINK, (w, a, inner) => (vaultTarget(attrOf(a, "href")) ? (report.links++, inner) : w))
      .replace(HTML_SRC, (w, tag, a) => { const s = attrOf(a, tag.toLowerCase() === "object" ? "data" : "src"); if (!vaultTarget(s)) return w; const n = baseName(s.trim()); report.attachments.push(n); return `(attachment: ${n})`; });
  }
  const chunks = src.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) chunks[c] = rewriteChunk(chunks[c], report);
  return restoreCodeSpans(chunks.join("").replace(BARE_VAULT, () => { report.links++; return ""; }).replace(/\n{3,}/g, "\n\n"), masked.spans, masked.marker);
}

function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n"), report = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  const split = splitFrontmatter(source, null);
  let front = "", body = source;
  if (split.hasFrontmatter) {
    const entries = [], kept = [];
    for (const line of split.frontmatter.split(/\r?\n/)) {
      const k = /^([^\s#-][^:]*?)\s*:(?:\s|$)/.exec(line)?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
      if (k !== undefined || !entries.length) entries.push({ k: k ?? null, lines: [line] }); else entries.at(-1).lines.push(line);
    }
    for (const e of entries) if (e.k !== null && (SUITE_KEYS.has(e.k) || /^orbit_/i.test(e.k))) report.keys.push(e.k); else kept.push(...e.lines);
    const y = kept.join("\n");
    front = y.trim() ? `---\n${y}\n---\n` : ""; body = split.body;
  }
  const text = splitPage(body, report).map(p => (p.code ? p.text : transformProse(p.text, report))).join("\n");
  const joined = front ? `${front}${text.startsWith("\n") ? "" : "\n"}${text}` : text.replace(/^\n+/, "");
  return { text: `${joined.replace(/\s+$/, "")}\n`, removed: report };
}

const textHash = s => createHash("sha256").update(String(s), "utf8").digest("hex").slice(0, 12);
const branchCandidates = (name, d = new Date()) => {
  const sl = String(name || "").replace(/\.md$/i, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "page";
  const first = `${BRANCH_PREFIX}${sl}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return [first, ...Array.from({ length: 19 }, (_, i) => `${first}-${i + 2}`)];
};
const targetPath = v => { const p = String(v || "").trim().replace(/^\/+/, ""); return p && p.length <= 255 && !/[\\\u0000-\u001f\u007f]/.test(p) && /\.md$/i.test(p) && p.split("/").every(x => x && x === x.trim() && x !== "." && x !== "..") ? p : null; };
const defaultTarget = (docs, fileName, raw = "") => {
  const dummy = { keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] };
  const body = splitPage(splitFrontmatter(String(raw || "").replace(/\r\n/g, "\n"), null).body, dummy).filter(p => !p.code).map(p => p.text).join("\n");
  const cleaned = rewriteChunk(maskCodeSpans(body).text, dummy, true).replace(/\uE000[^\uE001]*\uE001/g, " ").replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const lang = (cleaned.match(/\p{Script=Han}/gu) || []).length > (cleaned.match(/\p{Script=Latin}+/gu) || []).length ? "zh-CN" : "en-US";
  return targetPath(`${docs ? String(docs).replace(/\/+$/, "") : `docs/human/${lang}`}/${String(fileName).replace(/\.md$/i, "")}.md`);
};
const parsePublished = v => { const m = /^([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}):(.+)@([0-9a-f]{12})#(\d+)$/.exec(String(v || "")); return m ? { repo: m[1], path: m[2], hash: m[3], pr: Number(m[4]) } : null; };
const openDocsPulls = async (client, repo, viewer) => (await client.openPulls(repo)).filter(p => p?.user?.login?.toLowerCase() === String(viewer).toLowerCase() && String(p?.head?.ref || "").startsWith(BRANCH_PREFIX) && (!p.head.repo || p.head.repo.full_name === repo));

function refusal(plugin, file) {
  if (!file || file.extension !== "md") return t("Only Markdown pages can be published.");
  if (!plugin.projectOf(file.path)) return t("This page is not inside a project folder bound to a repository.");
  if (String(plugin.frontmatterOf(file)?.status || "").toLowerCase() === "review") return t("This page is waiting for review. Publish it after the review.");
  const denied = plugin.editRefusal?.(file.path);
  if (denied) {
    if (denied.pending) return t("Waiting for Orbit Identity to verify edit permissions on this page.");
    const owners = (denied.owners || []).map(l => `@${l}`).join(language() === "en" ? ", " : "\u3001");
    return owners ? t("You cannot edit this page, so you cannot publish it. In charge: {owners}.", { owners }) : t("You cannot edit this page, so you cannot publish it.");
  }
  return plugin.connected() ? null : t("Connect GitHub first.");
}

async function freeBranch(client, repo, cands) {
  try {
    const ans = await client.conditional(client.url(`${client.repoPath(repo)}/git/matching-refs/heads/${cands[0].split("/").map(encodeURIComponent).join("/")}`));
    if (Array.isArray(ans?.body)) { const taken = new Set(ans.body.map(e => String(e?.ref || "").replace(/^refs\/heads\//, ""))); return cands.find(n => !taken.has(n)) || ""; }
  } catch {}
  for (const c of cands) if (!(await client.ref(repo, c))) return c;
  return "";
}

async function publishPage(plugin, file, { target, pull = null, onStep = null }) {
  const prob = refusal(plugin, file);
  if (prob) throw new Error(prob);
  const path = targetPath(target);
  if (!path) throw new Error(t("Choose a repository path that ends in .md."));
  if (publishing.has(file.path)) throw new Error(t("This page is being published already."));
  publishing.add(file.path);
  try {
    const repo = plugin.projectOf(file.path).repo, client = await plugin.client();
    if (!client) throw new Error(t("Connect GitHub first."));
    const tell = s => { try { onStep?.(s); } catch {} }, raw = await plugin.app.vault.read(file), { text } = prepare(raw);
    let step = t("the branch"), branch = pull?.head?.ref || "", createdBranch = "", pullCreated = false;
    try {
      let into, existing;
      if (pull) {
        tell(t("Checking the pull request…"));
        const [info, mine, cur] = await Promise.all([client.repo(repo), openDocsPulls(client, repo, plugin.connection.state().login), client.getContent(repo, path, branch)]);
        into = String(info?.default_branch || "main"); existing = cur;
        if (!mine.some(i => i.number === pull.number && i.head?.ref === branch)) throw new Error(t("That pull request is no longer open."));
      } else {
        tell(t("Creating the branch…"));
        const [info, free] = await Promise.all([client.repo(repo), freeBranch(client, repo, branchCandidates(file.basename))]);
        into = String(info?.default_branch || "main");
        if (!free) throw new Error(t("Every branch name for today is taken."));
        const head = await client.ref(repo, into);
        if (!head) throw new Error(t("The default branch was not found."));
        branch = free;
        [, existing] = await Promise.all([client.createRef(repo, branch, head), client.getContent(repo, path, head)]);
        createdBranch = branch;
      }
      step = t("the file"); tell(t("Uploading the page…"));
      await client.putContent(repo, path, { message: `docs: publish ${path}`, text, branch, sha: existing?.sha });
      let number = pull?.number, url = pull?.html_url || "";
      if (!pull) {
        step = t("the pull request"); tell(t("Opening the pull request…"));
        const cr = await client.createPull(repo, { title: `docs: ${file.basename}`, head: branch, base: into, body: "Published from the team vault with Orbit Projects." });
        number = cr?.number; url = cr?.html_url || "";
        if (!Number.isInteger(number)) throw new Error(t("GitHub answered with an error."));
        pullCreated = true;
      }
      step = t("the publication record"); tell(t("Recording the publication…"));
      let hash = textHash(text);
      if (Object.hasOwn(plugin.frontmatterOf(file) || {}, PROPERTY) || /^orbit_published[ \t]*:/m.test(splitFrontmatter(raw.replace(/\r\n/g, "\n"), null).frontmatter)) {
        await plugin.app.fileManager.processFrontMatter(file, fm => { delete fm[PROPERTY]; });
        hash = textHash(prepare(await plugin.app.vault.read(file)).text);
      }
      const { record } = await publications().recordPublication(plugin, { by: plugin.connection.state().login, page: file.path, repo, path, hash, pr: number });
      return { repo, path, branch, pr: number, url, value: `${record.repo}:${record.path}@${record.hash}#${record.pr}`, record };
    } catch (e) {
      if (createdBranch && !pullCreated) try { await client.deleteRef(repo, createdBranch); } catch (ce) { plugin.logger?.warn?.("projects.publish-cleanup-failed", { code: typeof ce?.code === "string" ? ce.code : ce?.name || "error" }); }
      throw new Error(t("Publishing stopped at {step} on branch {branch}: {reason}", { step, branch: branch || "—", reason: e?.message || String(e) }));
    }
  } finally { publishing.delete(file.path); }
}

async function openPublishDialog(plugin, file) {
  const { Notice, Setting } = require("obsidian"), prob = refusal(plugin, file);
  if (prob) { new Notice(prob); return null; }
  if (openDialogs.has(file.path)) return openDialogs.get(file.path)?.modal || null;
  openDialogs.set(file.path, null);
  let raw;
  try { raw = await plugin.app.vault.read(file); } catch (e) { openDialogs.delete(file.path); throw e; }
  const { dialog } = require("../../orbit-core/ui/structures"), kit = require("../../orbit-core/collab/ui-kit"), project = plugin.projectOf(file.path), { removed } = prepare(raw);
  let rec = null; try { rec = (await publications().latestPublications(plugin)).get(file.path) || null; } catch {}
  const prevRaw = rec ? publications().publicationInfo(rec) : parsePublished(plugin.frontmatterOf(file)?.[PROPERTY]);
  const prev = prevRaw && prevRaw.repo.toLowerCase() === String(project.repo).toLowerCase() ? prevRaw : null;
  let target = prev?.path || defaultTarget(project.docs, file.basename, raw) || "", choice = "", pulls = null, loading = null, dropdown = null, retry = null;

  const fill = () => {
    if (!dropdown) return;
    dropdown.selectEl.replaceChildren();
    dropdown.addOption("", t("New branch and pull request"));
    if (Array.isArray(pulls)) for (const p of pulls) dropdown.addOption(String(p.number), `#${p.number} ${p.title} (${p.head.ref})`);
    else dropdown.addOption(pulls === null ? "loading" : "failed", t(pulls === null ? "Loading your open pull requests…" : "Your open pull requests could not be loaded."));
    for (const o of dropdown.selectEl.querySelectorAll?.("option") || []) if (o.value === "loading" || o.value === "failed") o.disabled = true;
    dropdown.setValue(Array.isArray(pulls) && pulls.some(p => String(p.number) === choice) ? choice : "");
    if (retry) retry.hidden = !(pulls instanceof Error);
  };
  const loadPulls = () => (pulls = null, fill(), loading = (async () => {
    try {
      const client = await plugin.client();
      if (!client) throw new Error(t("Connect GitHub first."));
      const found = await openDocsPulls(client, project.repo, plugin.connection.state().login);
      if (!choice && prev && found.some(p => p.number === prev.pr)) choice = String(prev.pr);
      pulls = found;
    } catch (e) { pulls = e instanceof Error ? e : new Error(String(e)); }
    fill();
  })());

  const handle = dialog(plugin.app, {
    title: t("Publish to the repository"), size: "narrow", className: "orbit-projects-publish", cancel: true,
    primary: { label: t("Publish"), action: "publish", deadlineMs: PUBLISH_DEADLINE_MS, run: async h => {
      if (pulls === null && loading) await loading;
      const pull = Array.isArray(pulls) ? pulls.find(i => String(i.number) === choice) || null : null;
      const res = await plugin.publishPage(file.path, { target, pull, onStep: s => h.status?.set(s) });
      new Notice(t("Published to {repo} in pull request #{pr}.", { repo: res.repo, pr: res.pr }));
      return true;
    } },
    onOpen: h => {
      const b = h.body;
      new Setting(b).setName(t("Repository")).setDesc(project.repo);
      new Setting(b).setName(t("Path in the repository")).setDesc(t("The team's repositories keep pages for people under docs/human/<language>/."))
        .addText(c => { c.inputEl.dataset.field = "path"; c.setValue(target).onChange(v => { target = v; }); });
      const ps = new Setting(b).setName(t("Pull request")).setDesc(t("A new branch {branch}, or one of your open pull requests, so pages in two languages go into one pull request.", { branch: branchCandidates(file.basename)[0] }))
        .addDropdown(c => { dropdown = c; c.selectEl.dataset.field = "pull"; c.onChange(v => { choice = v === "loading" || v === "failed" ? "" : v; }); });
      retry = kit.iconButton(ps.controlEl, { icon: "rotate-cw", label: t("Retry"), size: "small", onClick: () => { void loadPulls(); } });
      retry.dataset.action = "retry-pulls"; retry.hidden = true;
      fill();
      const ul = b.createEl("ul", { cls: "orbit-projects-publish-removed" }), add = s => ul.createEl("li", { text: s });
      if (removed.keys.length) add(t("Properties removed: {keys}", { keys: removed.keys.join(", ") }));
      if (removed.comments) add(t("Comments removed: {count}", { count: removed.comments }));
      if (removed.cardTitles) add(t("Card link titles removed: {count}", { count: removed.cardTitles }));
      if (removed.links) add(t("Links to vault pages turned into text: {count}", { count: removed.links }));
      for (const n of removed.attachments) add(t("Not published: {name}", { name: n }));
      if (!ul.childElementCount) add(t("The page is published as it is."));
      h.status?.el?.classList?.add("orbit-projects-connect-status");
    },
    onClose: () => { openDialogs.delete(file.path); },
  });
  openDialogs.set(file.path, handle);
  handle.open();
  void loadPulls();
  return handle.modal;
}

module.exports = { PROPERTY, PUBLISH_DEADLINE_MS, prepare, textHash, branchCandidates, defaultTarget, parsePublished, refusal, publishPage, openPublishDialog };
