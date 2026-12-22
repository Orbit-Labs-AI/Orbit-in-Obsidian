"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { defaultTarget, parsePublished, prepare, textHash } = require("./publish-markdown");
const { PROPERTY, branchCandidates, checkContext, checkPlan, openDocsPulls, publicationPlan, publications, publishPage, refusal } = require("./publish-run");

const PUBLISH_DEADLINE_MS = 300000;

const openDialogs = new Map();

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
  const { record: rec, unsure } = await publications().publicationOf(plugin, file.path).catch(() => ({ record: null, unsure: true }));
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
      if (unsure && !prevRaw) require("../../orbit-core/ui/controls").banner(b, { tone: "warning", text: t("Orbit cannot tell whether this page was published before under another name. Check the path and the pull request.") });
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
