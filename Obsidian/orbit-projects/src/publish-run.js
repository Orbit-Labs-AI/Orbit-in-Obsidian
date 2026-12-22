"use strict";

const { isNeverMappedPath } = require("../../orbit-core/collab/vault-paths");
const { splitFrontmatter } = require("../../orbit-core/markdown/frontmatter");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { memberError, readableError } = require("../../orbit-core/runtime/error-text");
const { prepare, targetPath, textHash } = require("./publish-markdown");

const publications = () => require("./publications");

const PROPERTY = "orbit_published";
const BRANCH_PREFIX = "docs/";

const publishing = new Set();

function branchCandidates(name, d = new Date()) {
  const sl = String(name || "").replace(/\.md$/i, "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "page";
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const first = `${BRANCH_PREFIX}${sl}-${stamp}`;
  return [first, ...Array.from({ length: 19 }, (_, i) => `${first}-${i + 2}`)];
}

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

function assertPublishable(plugin, file) {
  const reason = refusal(plugin, file);
  if (reason) throw memberError(reason);
}

function checkContext(plugin, file, plan) {
  assertPublishable(plugin, file);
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
  assertPublishable(plugin, file);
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

module.exports = { PROPERTY, branchCandidates, checkContext, checkPlan, openDocsPulls, publicationPlan, publications, publishPage, refusal };
