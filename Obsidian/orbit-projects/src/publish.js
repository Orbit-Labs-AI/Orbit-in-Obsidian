"use strict";

const { createHash } = require("crypto");
const { ORDER } = require("../../orbit-core/collab/property-order");
const { isNeverMappedPath } = require("../../orbit-core/collab/vault-paths");
const { splitFrontmatter, parseYamlKeyLine } = require("../../orbit-core/markdown/frontmatter");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { memberError, readableError } = require("../../orbit-core/runtime/error-text");
const publications = () => require("./publications");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";
const PUBLISH_DEADLINE_MS = 300000;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const VAULT_SCHEME = /^(?:obsidian|file|app):/i;
const BARE_VAULT = /<(?:obsidian|file|app):[^>\s]*>|\b(?:obsidian|file|app):\/\/[^\s)>\]]*/gi;
const REF_DEF = /^ {0,3}\[(?!\^)(?:\\.|[^\\\]\n])+\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const HTML_LINK = /<a\b([^>]{0,2000})>([\s\S]{0,2000}?)<\/a\s*>/gi;
const HTML_SRC = /<(img|video|audio|source|iframe|embed|object)\b([^>]{0,2000})>/gi;
const SUITE_KEYS = new Set([...ORDER, "author", "authors", "agent", "agents", "reviewed_by", "reviewed_at", "review_basis"]);
const publishing = new Set();
const openDialogs = new Map();

const extTarget = s => SCHEME.test(s) && !VAULT_SCHEME.test(s);
const unesc = s => String(s).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ])/g, "$1");
const baseName = s => { const p = String(s).split("#")[0].split("|")[0].split("/").pop().trim(); try { return decodeURIComponent(p); } catch { return p; } };
const vaultTarget = v => typeof v === "string" && v.trim() !== "" && !v.trim().startsWith("#") && !extTarget(v.trim());
const isEscaped = (s, i) => { let n = 0; while (i > 0 && s[--i] === "\\") n++; return (n & 1) === 1; };

function maskCodeSpans(text) {
  let marker = "\uE000OC_";
  while (text.includes(marker)) marker += "_";
  const spans = [];
  const chunks = text.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) {
    const ch = chunks[c];
    if (!ch.includes("`")) continue;
    let out = "";
    let pos = 0;
    for (let i = 0; i < ch.length;) {
      if (ch[i] !== "`") { i++; continue; }
      const s = i;
      while (ch[i] === "`") i++;
      const len = i - s;
      if (isEscaped(ch, s)) continue;
      let j = i;
      let end = -1;
      while (j < ch.length) {
        if (ch[j] !== "`") { j++; continue; }
        const cs = j;
        while (ch[j] === "`") j++;
        if (j - cs === len) { end = j; break; }
      }
      if (end < 0) continue;
      out += ch.slice(pos, s) + `${marker}${spans.push(ch.slice(s, end)) - 1}\uE001`;
      pos = i = end;
    }
    if (pos) chunks[c] = out + ch.slice(pos);
  }
  return { text: chunks.join(""), spans, marker };
}

function restoreCodeSpans(text, spans, marker) {
  if (!spans.length) return text;
  const esc = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${esc}(\\d+)\uE001`, "g"), (m, idx) => spans[Number(idx)] ?? m);
}

function parseParenTarget(ch, at) {
  if (ch[at] !== "(") return null;
  let p = at + 1;
  let rawDest = "";
  let target = "";
  let title = null;
  const ws = () => { while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; if (ch[p] === "\n") { p++; while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; } };
  ws();
  if (ch[p] === "<") {
    const s = p++;
    while (p < ch.length && ch[p] !== ">") {
      if (ch[p] === "\\" && p + 1 < ch.length) p += 2;
      else if (ch[p] === "<" || ch[p] === "\n") return null;
      else p++;
    }
    if (ch[p] !== ">") return null;
    rawDest = ch.slice(s, ++p);
    target = unesc(rawDest.slice(1, -1).trim());
  } else {
    const s = p;
    let d = 0;
    while (p < ch.length) {
      const c = ch[p];
      if (c === "\\" && p + 1 < ch.length) { p += 2; continue; }
      if (c === "(") d++;
      else if (c === ")") { if (!d) break; d--; }
      else if (c <= " " || c === "\x7f") { if (" \t\r\n".includes(c)) break; return null; }
      p++;
    }
    if (d) return null;
    rawDest = ch.slice(s, p);
    target = unesc(rawDest);
  }
  const bWs = p;
  ws();
  if (p < ch.length && ch[p] !== ")") {
    const op = ch[p];
    const cl = op === "(" ? ")" : op;
    if (p === bWs || !`"'(`.includes(op)) return null;
    const ts = ++p;
    while (p < ch.length && ch[p] !== cl) {
      if (ch[p] === "\\" && p + 1 < ch.length) p += 2;
      else if (op === "(" && ch[p] === "(") return null;
      else p++;
    }
    if (ch[p] !== cl) return null;
    title = unesc(ch.slice(ts, p++));
    ws();
  }
  return ch[p] === ")" ? { rawDest, target, title, end: p + 1 } : null;
}

function splitPage(body, report) {
  const parts = [];
  let lines = [];
  let pending = "";
  let fence = null;
  let open = "";
  const flush = (code = false) => {
    if (pending) { lines.push(pending); pending = ""; }
    if (lines.length) parts.push({ code, text: lines.join("\n") });
    lines = [];
  };
  for (const line of body.split("\n")) {
    if (fence) { lines.push(line); if (isFenceClose(line, fence)) { flush(true); fence = null; } continue; }
    const op = open ? null : parseFenceOpen(line);
    if (op) { flush(false); fence = op; lines.push(line); continue; }
    let rest = line;
    while (rest) {
      if (open) {
        const cl = rest.indexOf(open);
        if (cl < 0) { rest = ""; break; }
        rest = rest.slice(cl + open.length);
        open = "";
        continue;
      }
      const m = maskCodeSpans(rest);
      const hits = [["%%", "%%"], ["<!--", "-->"]].map(mk => [m.text.indexOf(mk[0]), mk]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]);
      if (!hits.length) { pending += rest; break; }
      const [s, pair] = hits[0];
      report.comments++;
      pending += restoreCodeSpans(m.text.slice(0, s), m.spans, m.marker);
      rest = restoreCodeSpans(m.text.slice(s + pair[0].length), m.spans, m.marker);
      open = pair[1];
    }
    if (!open) { lines.push(pending); pending = ""; }
  }
  flush(Boolean(fence));
  return parts;
}

function rewriteChunk(ch, report, stripAll = false) {
  const closeOf = Object.create(null);
  const stk = [];
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === "\\") i++;
    else if (ch[i] === "[") stk.push(i);
    else if (ch[i] === "]" && stk.length) closeOf[stk.pop()] = i;
  }
  const att = n => { report.attachments.push(n); return `(attachment: ${n})`; };
  let out = "";
  for (let i = 0; i < ch.length;) {
    if (!isEscaped(ch, i)) {
      if (ch.startsWith("![[", i) || ch.startsWith("[[", i)) {
        const emb = ch[i] === "!";
        const cl = ch.indexOf("]]", i + (emb ? 3 : 2));
        if (cl > 0 && !ch.slice(i + (emb ? 3 : 2), cl).includes("\n")) {
          const inner = ch.slice(i + (emb ? 3 : 2), cl);
          if (emb) out += att(baseName(inner));
          else {
            report.links++;
            const [tgt, alias] = inner.split("|");
            out += alias?.trim() || (() => {
              const [pg, ...hs] = tgt.split("#");
              return [pg.trim().split("/").pop().replace(/\.md$/i, ""), ...hs.map(x => x.trim())].filter(Boolean).join(" > ");
            })();
          }
          i = cl + 2;
          continue;
        }
      }
      const isImg = ch[i] === "!" && ch[i + 1] === "[" && ch[i + 2] !== "[";
      const isLnk = !isImg && ch[i] === "[" && ch[i + 1] !== "[" && !(i > 0 && ch[i - 1] === "!" && !isEscaped(ch, i - 1));
      if (isImg || isLnk) {
        const cl = closeOf[isImg ? i + 1 : i];
        const parsed = cl !== undefined && ch[cl + 1] === "(" ? parseParenTarget(ch, cl + 1) : null;
        if (parsed) {
          if (isImg) out += extTarget(parsed.target) ? (stripAll ? ch.slice(i + 2, cl) : ch.slice(i, parsed.end)) : att(baseName(parsed.target));
          else {
            let lbl = rewriteChunk(ch.slice(i + 1, cl), report, stripAll);
            const card = parsed.title === "card" || parsed.title === "nocard";
            if (card) { report.cardTitles++; lbl = lbl.replace(/(?<!\\)\|\d{2,4}$/, ""); }
            if (extTarget(parsed.target) || parsed.target.startsWith("#")) out += stripAll ? lbl : card ? `[${lbl}](${parsed.rawDest})` : `[${lbl}${ch.slice(cl, parsed.end)}`;
            else { report.links++; out += lbl; }
          }
          i = parsed.end;
          continue;
        }
      }
    }
    out += ch[i++];
  }
  return out;
}

const attrOf = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};

const emptyReport = () => ({ keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] });

function transformLinks(text, report) {
  let src = text.includes("]:")
    ? text.split("\n").filter((line, i, lines) => {
      const l = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
      const continued = /^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*$/.test(l) && lines[i + 1];
      const m = REF_DEF.exec(continued ? l + " " + lines[i + 1].replace(/^(?: {0,3}>[ \t]?)+/, "").trim() : l);
      if (!m) return true;
      const tgt = unesc((m[1] ?? m[2] ?? "").trim());
      if (extTarget(tgt) || tgt.startsWith("#")) return true;
      if (continued) lines[i + 1] = "";
      report.links++;
      return false;
    }).join("\n")
    : text;
  if (src.includes("<")) {
    src = src
      .replace(HTML_LINK, (w, a, inner) => (vaultTarget(attrOf(a, "href")) ? (report.links++, inner) : w))
      .replace(HTML_SRC, (w, tag, a) => {
        const sources = (attrOf(a, "srcset") || "").split(",").map(v => v.trim().split(/\s+/)[0]);
        const s = [...sources, attrOf(a, "poster"), attrOf(a, tag.toLowerCase() === "object" ? "data" : "src")].find(vaultTarget);
        if (!vaultTarget(s)) return w;
        const n = baseName(s.trim());
        report.attachments.push(n);
        return `(attachment: ${n})`;
      });
  }
  const chunks = src.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) chunks[c] = rewriteChunk(chunks[c], report);
  return chunks.join("").replace(BARE_VAULT, () => (report.links++, ""));
}

function transformProse(text, report) {
  const masked = maskCodeSpans(text);
  return restoreCodeSpans(transformLinks(masked.text, report).replace(/\n{3,}/g, "\n\n"), masked.spans, masked.marker);
}

function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const report = emptyReport();
  const split = splitFrontmatter(source, null);
  let front = "";
  let body = source;
  if (split.hasFrontmatter) {
    const entries = [];
    const yaml = split.frontmatter.split(/\r?\n/);
    const indent = yaml.find(l => l.trim() && !l.trimStart().startsWith("#"))?.match(/^ */)?.[0] || "";
    for (const sourceLine of yaml) {
      const line = sourceLine.startsWith(indent) ? sourceLine.slice(indent.length) : sourceLine;
      const k = parseYamlKeyLine(line)?.key;
      if (/^(?:\{|\[|\?|<<:)/.test(line) || (!k && /^[^\s#-]/.test(line))) {
        throw new Error(t("The page has unsupported YAML. Check its properties before publishing."));
      }
      if (k !== undefined || !entries.length) entries.push({ k: k ?? null, lines: [line] });
      else entries.at(-1).lines.push(line);
    }
    const kept = [];
    for (const e of entries) {
      if (e.k !== null && (SUITE_KEYS.has(e.k) || /^orbit_/i.test(e.k))) report.keys.push(e.k);
      else {
        const field = e.lines.join("\n");
        if (transformLinks(field, emptyReport()) === field) kept.push(field);
        else if (e.k) report.keys.push(e.k);
      }
    }
    const y = kept.join("\n");
    front = y.trim() ? `---\n${y}\n---\n` : "";
    body = split.body;
  }
  let clean = "", offset = 0;
  for (const { at, line } of require("../../orbit-core/collab/review-callout").bodyCallouts(body)) {
    clean += body.slice(offset, at);
    offset = at + line.length;
  }
  if (offset) body = clean + body.slice(offset);
  const text = splitPage(body, report).map(p => (p.code ? p.text : transformProse(p.text, report))).join("\n");
  const joined = front ? `${front}${text.startsWith("\n") ? "" : "\n"}${text}` : text.replace(/^\n+/, "");
  return { text: `${joined.replace(/\s+$/, "")}\n`, removed: report };
}

const textHash = s => createHash("sha256").update(String(s), "utf8").digest("hex").slice(0, 12);

function branchCandidates(name, d = new Date()) {
  const sl = String(name || "").replace(/\.md$/i, "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "page";
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const first = `${BRANCH_PREFIX}${sl}-${stamp}`;
  return [first, ...Array.from({ length: 19 }, (_, i) => `${first}-${i + 2}`)];
}

const targetPath = v => {
  const p = String(v || "").trim().replace(/^\/+/, "");
  return p && p.length <= 255 && !/[\\\u0000-\u001f\u007f]/.test(p) && /\.md$/i.test(p)
    && p.split("/").every(x => x && x === x.trim() && x !== "." && x !== "..") ? p : null;
};

function defaultTarget(docs, fileName, raw = "") {
  const dummy = emptyReport();
  const body = splitPage(splitFrontmatter(String(raw || "").replace(/\r\n/g, "\n"), null).body, dummy).filter(p => !p.code).map(p => p.text).join("\n");
  const cleaned = rewriteChunk(maskCodeSpans(body).text, dummy, true).replace(/\uE000[^\uE001]*\uE001/g, " ").replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const lang = (cleaned.match(/\p{Script=Han}/gu) || []).length > (cleaned.match(/\p{Script=Latin}+/gu) || []).length ? "zh-CN" : "en-US";
  return targetPath(`${docs ? String(docs).replace(/\/+$/, "") : `docs/human/${lang}`}/${String(fileName).replace(/\.md$/i, "")}.md`);
}

const parsePublished = v => {
  const m = /^([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}):(.+)@([0-9a-f]{12})#(\d+)$/.exec(String(v || ""));
  return m ? { repo: m[1], path: m[2], hash: m[3], pr: Number(m[4]) } : null;
};

const eligiblePull = (p, repo, viewer) => Boolean(viewer && p?.user?.login?.toLowerCase() === viewer.toLowerCase()
  && (!p.state || p.state === "open") && String(p?.head?.ref || "").startsWith(BRANCH_PREFIX)
  && p.head.repo?.full_name?.toLowerCase() === repo.toLowerCase());
const openDocsPulls = async (client, repo, viewer) => (await client.openPulls(repo)).filter(p => eligiblePull(p, repo, viewer));

function refusal(plugin, file) {
  if (!file || file.extension !== "md") return t("Only Markdown pages can be published.");
  if (isNeverMappedPath(file.path) || !plugin.projectOf(file.path)) return t("This page is not inside a project folder bound to a repository.");
  const denied = plugin.editRefusal?.(file.path);
  if (denied) {
    if (denied.pending) return t("Waiting for Orbit Identity to verify edit permissions on this page.");
    const owners = (denied.owners || []).map(l => `@${l}`).join(language() === "en" ? ", " : "\u3001");
    return owners ? t("You cannot edit this page, so you cannot publish it. In charge: {owners}.", { owners }) : t("You cannot edit this page, so you cannot publish it.");
  }
  return plugin.connected() ? null : t("Connect GitHub first.");
}

async function freeBranch(client, repo, cands, verify) {
  try {
    const pfx = cands[0].split("/").map(encodeURIComponent).join("/");
    const ans = await client.conditional(client.url(`${client.repoPath(repo)}/git/matching-refs/heads/${pfx}`));
    if (Array.isArray(ans?.body)) {
      const taken = new Set(ans.body.map(e => String(e?.ref || "").replace(/^refs\/heads\//, "")));
      return cands.find(n => !taken.has(n)) || "";
    }
  } catch {}
  for (const c of cands) {
    await verify();
    if (!(await client.ref(repo, c))) return c;
  }
  return "";
}

const planChanged = () => new Error(t("The page, review or destination changed. Open Publish again."));
const viewerOf = plugin => String(plugin.connection.state().login || plugin.expectedLogin || plugin.actor?.() || "").toLowerCase();

async function reviewKey(plugin, page) {
  const identity = plugin.identity?.();
  if (!identity && !plugin.isManagedVault?.()) return "";
  const pending = () => new Error(t("Wait for Orbit Identity to verify the page review before publishing."));
  let verdict;
  try { verdict = await identity?.reviews?.check?.(page); } catch { throw pending(); }
  if (!verdict?.state || verdict.incomplete || verdict.conflicted) throw pending();
  if (!["none", "approved"].includes(verdict.state)) throw new Error(t("This page is waiting for review. Publish it after the review."));
  return JSON.stringify([verdict.state, verdict.decisionId, verdict.round]);
}

function checkContext(plugin, file, plan) {
  const reason = refusal(plugin, file);
  if (reason) throw new Error(reason);
  const p = plugin.projectOf(file.path);
  if (plugin.active === false || file.path !== plan.page || p.repo !== plan.repo || p.id !== plan.project
    || p.folder !== plan.folder || p.docs !== plan.docs || plugin.sessionKey?.() !== plan.session
    || (plan.login && viewerOf(plugin) !== plan.login)) throw planChanged();
}

async function checkPlan(plugin, file, plan) {
  checkContext(plugin, file, plan);
  if (await reviewKey(plugin, plan.page) !== plan.review) throw planChanged();
  if (plugin.checkBinding) await plugin.checkBinding(plan.page, plan);
  const raw = await plugin.app.vault.read(file);
  checkContext(plugin, file, plan);
  if (raw !== plan.raw) throw planChanged();
  for (const leaf of plugin.app.workspace?.getLeavesOfType?.("markdown") || []) {
    const v = leaf.view;
    if (v?.file?.path === plan.page && typeof v.editor?.getValue === "function"
      && v.editor.getValue().replace(/\r\n/g, "\n") !== raw.replace(/\r\n/g, "\n")) throw new Error(t("Save the latest page text before publishing."));
  }
}

async function publicationPlan(plugin, file) {
  const page = file.path, project = plugin.projectOf(page);
  if (!project) throw planChanged();
  const session = plugin.sessionKey?.(), login = viewerOf(plugin);
  const review = await reviewKey(plugin, page);
  const raw = await plugin.app.vault.read(file);
  const plan = Object.freeze({ page, session, login, review, raw, project: project.id, repo: project.repo, folder: project.folder, docs: project.docs });
  checkContext(plugin, file, plan);
  return plan;
}

function localReceipt(app, scope) {
  const key = "orbit-projects-publication:" + JSON.stringify(scope);
  const failure = () => new Error(t("The publication receipt could not be saved on this device."));
  return {
    read() {
      try {
        const raw = app.loadLocalStorage(key);
        if (!raw) return null;
        const v = JSON.parse(raw);
        if (!v || typeof v.branch !== "string" || !v.branch.startsWith(BRANCH_PREFIX) || !/^[a-f0-9]{12}$/.test(v.hash)) throw failure();
        return v;
      } catch { throw failure(); }
    },
    save(value) {
      try {
        const raw = value ? JSON.stringify(value) : null;
        app.saveLocalStorage(key, raw);
        if ((app.loadLocalStorage(key) || null) !== raw) throw failure();
      } catch { throw failure(); }
    },
  };
}

async function resumePublication(client, { saved, choice, repo, path, login, text, hash, verify }) {
  if (saved.hash !== hash) return null;
  if (saved.number) return { saved };
  const { branch } = saved;
  await verify();
  const matches = await client.openPulls(repo, { head: branch });
  const mine = matches.find(p => eligiblePull(p, repo, login) && p.head.ref === branch);
  if (mine && saved.created && saved.uploaded && (!mine.head.sha || mine.head.sha === saved.commit)) {
    return { saved: { ...saved, number: mine.number, url: mine.html_url || "" } };
  }
  await verify();
  const tip = await client.ref(repo, branch);
  if (!tip && !matches.length && !saved.pull && !saved.uploaded) return { saved: null };
  if (saved.uploaded) return saved.commit && tip === saved.commit && !matches.length ? { saved } : null;
  if (!tip || !saved.head || !(saved.created || saved.pull)) return null;
  if (saved.pull ? mine?.number !== saved.pull : matches.length) return null;
  await verify();
  const existing = await client.getContent(repo, path, tip);
  if (tip === saved.head) {
    if (saved.pull && (choice?.number !== saved.pull || choice?.branch !== branch)) return null;
    return { saved, existing };
  }
  if (existing?.text !== text) return null;
  await verify();
  const commit = await client.commit(repo, tip);
  if (commit?.author?.login?.toLowerCase() !== login || commit.parents?.length !== 1 || commit.parents[0].sha !== saved.head
    || commit.files?.length !== 1 || commit.files[0].filename !== path) return null;
  return { saved: { ...saved, uploaded: true, commit: tip, number: saved.pull } };
}

async function publishPage(plugin, file, { target, pull = null, onStep = null, plan: confirmed = null, confirmReplace = null, confirmRestart = null }) {
  const prob = refusal(plugin, file);
  if (prob) throw new Error(prob);
  const path = targetPath(target);
  if (!path) throw new Error(t("Choose a repository path that ends in .md."));
  const page = file.path;
  const choice = pull && { number: pull.number, branch: pull.head?.ref, sha: pull.head?.sha };
  if (publishing.has(page)) throw new Error(t("This page is being published already."));
  publishing.add(page);
  try {
    const original = confirmed || await publicationPlan(plugin, file);
    await checkPlan(plugin, file, original);
    const client = await plugin.client();
    if (!client) throw new Error(t("Connect GitHub first."));
    const login = viewerOf(plugin);
    checkContext(plugin, file, original);
    if (!login) throw planChanged();
    const plan = Object.freeze({ ...original, login });
    const { repo, raw } = plan;
    const { text } = prepare(raw);
    const hash = textHash(text);
    const verify = () => checkPlan(plugin, file, plan);
    const tell = s => { try { onStep?.(s); } catch {} };
    const receipt = localReceipt(plugin.app, [plugin.settings?.apiBase, plugin.actor?.(), login, repo, page, path]);
    let saved = receipt.read();
    let branch = saved?.branch || choice?.branch || "";
    let step = t("the branch");
    const inspect = () => memberError(t("Check branch {branch} on GitHub before retrying. No branch was deleted.", { branch }));
    try {
      let existing;
      if (saved) {
        const resumed = await resumePublication(client, { saved, choice, repo, path, login, text, hash, verify });
        if (!resumed && !(await confirmRestart?.({ branch, path }))) throw inspect();
        await verify();
        if (JSON.stringify(receipt.read()) !== JSON.stringify(saved)) throw inspect();
        saved = resumed?.saved || null;
        existing = resumed?.existing;
        receipt.save(saved);
      }
      if (!saved) {
        if (choice) {
          branch = choice.branch;
          tell(t("Checking the pull request…"));
          await verify();
          const current = typeof client.pull === "function" ? await client.pull(repo, choice.number)
            : (await openDocsPulls(client, repo, login)).find(p => p.number === choice.number);
          if (!eligiblePull(current, repo, login) || current.head.ref !== branch || current.number !== choice.number
            || !choice.sha || current.head.sha !== choice.sha) throw planChanged();
          await verify();
          existing = await client.getContent(repo, path, current.head.sha || branch);
          saved = { branch, hash, created: false, head: current.head.sha, pull: current.number, url: current.html_url || "" };
        } else {
          tell(t("Creating the branch…"));
          await verify();
          const [info, free] = await Promise.all([client.repo(repo), freeBranch(client, repo, branchCandidates(file.basename), verify)]);
          const into = String(info?.default_branch || "main");
          if (!free) throw new Error(t("Every branch name for today is taken."));
          await verify();
          const head = await client.ref(repo, into);
          if (!head) throw new Error(t("The default branch was not found."));
          branch = free;
          await verify();
          existing = await client.getContent(repo, path, head);
          await verify();
          saved = { branch, hash, created: false, into, head };
          receipt.save(saved);
          try {
            await client.createRef(repo, branch, head);
            saved.created = true;
            receipt.save(saved);
          } catch (e) {
            if (e?.status === 422) receipt.save(null);
            throw e;
          }
        }
      }
      if (!saved.uploaded) {
        step = t("the file");
        if (saved.pull && existing && existing.text !== text) {
          if (!(await confirmReplace?.({ path, branch }))) throw new Error(t("The file on GitHub differs from this page. Check it before replacing it."));
          await verify();
          const current = await client.pull(repo, saved.pull);
          if (!eligiblePull(current, repo, login) || current.head.ref !== branch || current.head.sha !== saved.head) throw planChanged();
        }
        tell(t("Uploading the page…"));
        await verify();
        receipt.save(saved);
        const result = await client.putContent(repo, path, { message: `docs: publish ${path}`, text, branch, sha: existing?.sha });
        saved = { ...saved, uploaded: true, commit: result?.commit?.sha || "", number: saved.pull };
        receipt.save(saved);
      }
      if (!saved.number) {
        step = t("the pull request");
        tell(t("Opening the pull request…"));
        if (saved.commit) {
          await verify();
          if (await client.ref(repo, branch) !== saved.commit) throw inspect();
        }
        await verify();
        const cr = await client.createPull(repo, { title: `docs: ${file.basename}`, head: branch, base: saved.into, body: "Published from the team vault with Orbit Projects." });
        if (!Number.isSafeInteger(cr?.number) || cr.number < 1) throw inspect();
        saved = { ...saved, number: cr.number, url: cr.html_url || "" };
        receipt.save(saved);
      }
      step = t("the publication record");
      tell(t("Recording the publication…"));
      checkContext(plugin, file, plan);
      const fields = { by: login, page, repo, path, hash, pr: saved.number };
      const check = () => checkContext(plugin, file, plan);
      let { record } = await publications().recordPublication(plugin, fields, check);
      if (Object.hasOwn(plugin.frontmatterOf(file) || {}, PROPERTY) || /^orbit_published[ \t]*:/m.test(splitFrontmatter(raw, null).frontmatter)) {
        if (await plugin.app.vault.read(file) === raw) {
          await verify();
          await plugin.app.fileManager.processFrontMatter(file, fm => { checkContext(plugin, file, plan); delete fm[PROPERTY]; });
          const after = await plugin.app.vault.read(file);
          if (splitFrontmatter(after, null).body === splitFrontmatter(raw, null).body) {
            const normalized = textHash(prepare(after).text);
            if (normalized !== hash) ({ record } = await publications().recordPublication(plugin, { ...fields, hash: normalized }, check));
          }
        }
      }
      receipt.save(null);
      return { repo, path, branch, pr: saved.number, url: saved.url, value: `${record.repo}:${record.path}@${record.hash}#${record.pr}`, record };
    } catch (e) {
      const reason = readableError(e);
      const message = reason
        ? t("Publishing stopped at {step} on branch {branch}: {reason}", { step, branch: branch || "—", reason })
        : t("Publishing stopped at {step} on branch {branch}. Your note is safe. Check Orbit diagnostics for details.", { step, branch: branch || "—" });
      throw memberError(message, reason ? e?.cause : e);
    }
  } finally {
    publishing.delete(page);
  }
}

async function openPublishDialog(plugin, file) {
  const { Notice } = require("obsidian");
  const prob = refusal(plugin, file);
  if (prob) { new Notice(prob); return null; }
  const page = file.path;
  if (openDialogs.has(page)) return openDialogs.get(page)?.modal || null;
  openDialogs.set(page, null);
  try {
    const plan = await publicationPlan(plugin, file);
    return await showPublishDialog(plugin, file, plan);
  } catch (error) {
    openDialogs.delete(page);
    throw error;
  }
}

async function showPublishDialog(plugin, file, plan) {
  const { Notice, Setting } = require("obsidian");
  const { raw, page } = plan;
  const { dialog } = require("../../orbit-core/ui/structures");
  const kit = require("../../orbit-core/collab/ui-kit");
  const project = plugin.projectOf(page);
  const { removed } = prepare(raw);
  let rec = null;
  try { rec = (await publications().latestPublications(plugin)).get(file.path) || null; } catch {}
  checkContext(plugin, file, plan);
  const prevRaw = rec ? publications().publicationInfo(rec) : parsePublished(plugin.frontmatterOf(file)?.[PROPERTY]);
  const prev = prevRaw && prevRaw.repo.toLowerCase() === String(project.repo).toLowerCase() ? prevRaw : null;
  let target = prev?.path || defaultTarget(project.docs, file.basename, raw) || "";
  let choice = "";
  let pulls = null;
  let dropdown = null;
  let retry = null;

  const fill = () => {
    if (!dropdown) return;
    if (handle.primary) handle.primary.disabled = pulls === null;
    dropdown.selectEl.replaceChildren();
    dropdown.addOption("", t("New branch and pull request"));
    if (Array.isArray(pulls)) for (const p of pulls) dropdown.addOption(String(p.number), `#${p.number} ${p.title} (${p.head.ref})`);
    else dropdown.addOption(pulls === null ? "loading" : "failed", t(pulls === null ? "Loading your open pull requests…" : "Your open pull requests could not be loaded."));
    for (const o of dropdown.selectEl.querySelectorAll?.("option") || []) if (o.value === "loading" || o.value === "failed") o.disabled = true;
    dropdown.setValue(Array.isArray(pulls) && pulls.some(p => String(p.number) === choice) ? choice : "");
    if (retry) retry.hidden = !(pulls instanceof Error);
  };

  const loadPulls = () => {
    pulls = null;
    fill();
    return (async () => {
      try {
        await checkPlan(plugin, file, plan);
        const client = await plugin.client();
        if (!client) throw new Error(t("Connect GitHub first."));
        await checkPlan(plugin, file, plan);
        const found = await openDocsPulls(client, project.repo, plugin.connection.state().login);
        checkContext(plugin, file, plan);
        if (!choice && prev && found.some(p => p.number === prev.pr)) choice = String(prev.pr);
        pulls = found;
      } catch (e) {
        pulls = e instanceof Error ? e : new Error(String(e));
      }
      fill();
    })();
  };

  const handle = dialog(plugin.app, {
    title: t("Publish to the repository"), size: "narrow", className: "orbit-projects-publish", cancel: true,
    primary: {
      label: t("Publish"), action: "publish", deadlineMs: PUBLISH_DEADLINE_MS,
      run: async h => {
        if (pulls === null) return false;
        checkContext(plugin, file, plan);
        const pull = Array.isArray(pulls) ? pulls.find(i => String(i.number) === choice) || null : null;
        const confirmReplace = ({ path, branch }) => require("./settings").askConfirm(plugin.app, {
          title: t("Replace {path} on {branch}?", { path, branch }),
          text: t("The file on GitHub differs from this page. Check it before replacing it."),
          confirmLabel: t("Replace file"), danger: true,
        });
        const confirmRestart = ({ branch, path }) => require("./settings").askConfirm(plugin.app, {
          title: t("Start a new publication of {path}?", { path }),
          text: t("Check {branch} on GitHub first. This device will forget the interrupted publication without deleting the branch or pull request.", { branch }),
          confirmLabel: t("Forget progress and publish"), danger: true,
        });
        const res = await plugin.publishPage(page, { plan, target, pull, confirmReplace, confirmRestart, onStep: s => h.status?.set(s) });
        new Notice(t("Published to {repo} in pull request #{pr}.", { repo: res.repo, pr: res.pr }));
        return true;
      },
    },
    onOpen: h => {
      const b = h.body;
      new Setting(b).setName(t("Repository")).setDesc(project.repo);
      new Setting(b).setName(t("Path in the repository")).setDesc(t("The team's repositories keep pages for people under docs/human/<language>/."))
        .addText(c => { c.inputEl.dataset.field = "path"; c.setValue(target).onChange(v => { target = v; }); });
      const ps = new Setting(b).setName(t("Pull request"))
        .setDesc(t("A new branch {branch}, or one of your open pull requests, so pages in two languages go into one pull request.", { branch: branchCandidates(file.basename)[0] }))
        .addDropdown(c => { dropdown = c; c.selectEl.dataset.field = "pull"; c.onChange(v => { choice = v === "loading" || v === "failed" ? "" : v; }); });
      retry = kit.iconButton(ps.controlEl, { icon: "rotate-cw", label: t("Retry"), size: "small", onClick: () => { void loadPulls(); } });
      retry.dataset.action = "retry-pulls";
      retry.hidden = true;
      fill();
      const ul = b.createEl("ul", { cls: "op-rem" });
      const notes = [
        removed.keys.length && t("Properties removed: {keys}", { keys: removed.keys.join(", ") }),
        removed.comments && t("Comments removed: {count}", { count: removed.comments }),
        removed.cardTitles && t("Card link titles removed: {count}", { count: removed.cardTitles }),
        removed.links && t("Links to vault pages turned into text: {count}", { count: removed.links }),
        ...removed.attachments.map(name => t("Not published: {name}", { name })),
      ].filter(Boolean);
      for (const s of notes.length ? notes : [t("The page is published as it is.")]) ul.createEl("li", { text: s });
      h.status?.el?.classList?.add("orbit-projects-connect-status");
    },
    onClose: () => { openDialogs.delete(page); },
  });
  openDialogs.set(page, handle);
  handle.open();
  void loadPulls();
  return handle.modal;
}

module.exports = {
  PROPERTY, PUBLISH_DEADLINE_MS,
  prepare, textHash, branchCandidates, defaultTarget, parsePublished, refusal, publishPage, openPublishDialog,
};
