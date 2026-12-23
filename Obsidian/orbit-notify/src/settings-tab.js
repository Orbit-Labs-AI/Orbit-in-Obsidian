"use strict";
const { PluginSettingTab, Setting } = require("obsidian");
const { KINDS } = require("../../orbit-collab-core/notifications");
const { validLogin } = require("../../orbit-core/runtime/login");
const { t } = require("../../orbit-core/runtime/i18n");
const { SETTINGS_URL, NEEDS, STEPS, OPEN_IN, FEED_STATUS, failText, node, glyph, platform, safely } = require("./common");

const isArr = Array.isArray;
const OPEN_IN_LABELS = { reuse: "Go to the tab that shows it, else use the current tab", current: "Open in the current tab", tab: "Open in a new tab" };
const PERMISSION = {
  granted: "System notifications: allowed",
  denied: "System notifications: blocked. Allow Obsidian in your system notification settings.",
  default: "System notifications: not enabled yet",
  unsupported: "System notifications are unavailable on this device.",
};
const KIND_SETTINGS = [
  ["mention", "Mentions and assignments", "Someone mentions you or @all, asks for your decision, or assigns a page or task to you."],
  ["task", "Task updates", "A task you created or assigned was completed."],
  ["comment", "Discussions", "Comments on your text, pages, tasks or decisions, replies to you, and replies in threads you joined."],
  ["edit", "Edits", "Another member edits text you wrote or a page you own."],
  ["decision", "Decision results", "A decision you could vote on has an outcome."],
  ["review", "Agent page reviews", "An agent page waits for your review or re-review, or a reviewer asks for changes to your page."],
  ["agent", "Notices", "Announcements to everyone, messages to you, and your own agents' reports."],
];

class NotifySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  hide() { clearTimeout(this.foldTimer); this.foldTimer = null; }
  run(action) {
    this.errorEl.textContent = "";
    void Promise.resolve().then(action).catch(e => { this.errorEl.textContent = failText(e, this.app, "settings"); });
  }
  waitingForStore() {
    return safely(() => {
      const identity = this.plugin.app.plugins?.plugins?.["orbit-identity"];
      const state = typeof identity?.api?.storeReadiness === "function" ? identity.api.storeReadiness() : identity?.storeReadiness?.();
      return state?.waiting || [];
    }, []);
  }
  display() {
    const c = this.containerEl, p = this.plugin;
    c.replaceChildren();
    c.classList.add("orbit-notify-settings");
    this.errorEl = node(c, "p", "", "orbit-notify-settings-error");
    this.errorEl.setAttribute("role", "alert");
    if (!p.delivery) { this.errorEl.textContent = t(p.lastError || "Notification state is unavailable. Preserve local data and review it before restarting."); return; }
    const st = p.delivery.state, team = p.teamSettings(), locked = Boolean(team?.managed && team.editable === false);
    const save = patch => this.run(async () => { await p.delivery.settings(patch); p.publishSettings(); await p.refresh(); });
    const set = (name, desc) => { const s = new Setting(c).setName(t(name)); return desc ? s.setDesc(t(desc)) : s; };
    const head = name => set(name).setHeading();
    const toggle = (name, desc, val, onChange, disabled = locked) => set(name, desc).addToggle(ctrl => ctrl.setValue(val).setDisabled(disabled).onChange(onChange));
    if (team?.managed) {
      const names = (isArr(team.maintainers) ? team.maintainers : []).filter(validLogin).map(l => `@${l}`).join("、");
      const note = node(c, "div", undefined, "orbit-notify-team");
      glyph(note, locked ? "lock" : "users");
      node(note, "span", locked
        ? t("Team settings · managed by {maintainers}", { maintainers: names || t("the maintainers") })
        : t("Team settings: your changes here apply to every member."));
    }
    const waiting = this.waitingForStore();
    const held = k => k === "task" && st.kinds.task !== false && waiting.length > 0;
    head("System banners");
    toggle("Show system banners",
      "On by default. Banners appear in the system notification center. When off, notifications still arrive here; new ones raise one banner when you turn this on again.",
      st.enabled, v => save({ enabled: v }));
    this.check = set("Banner test");
    this.renderCheck();
    const perm = p.permissionState(), access = set("System notification permission", PERMISSION[perm]);
    if (perm === "default") access.addButton(ctrl => ctrl.setButtonText(t("Enable system notifications")).onClick(() => this.run(async () => { await p.permission(); this.display(); })));
    set("When you click a notification", "Cmd/Ctrl-click or a middle click always opens a new tab.").addDropdown(ctrl => {
      for (const v of OPEN_IN) ctrl.addOption(v, t(OPEN_IN_LABELS[v]));
      ctrl.setValue(p.device.openIn || "reuse").onChange(v => p.saveDevice({ openIn: OPEN_IN.includes(v) ? v : "reuse" }, { quiet: true }));
    });
    toggle("Show team activity on start",
      "After the first sync of a session, team activity opens as a tab when it has something to show you since your last visit (with the filters you chose there).",
      p.device.bulletinOnStart !== false, v => p.saveDevice({ bulletinOnStart: Boolean(v) }, { quiet: true }), false);
    toggle("Show previews in banners",
      "Off by default. Banners always name the item and who acted; this adds the start of the text (a comment, the line that mentions you) as plain text. Previews can appear on the lock screen.",
      st.previews, v => save({ previews: v }));
    head("Notify me about");
    for (const [k, name, desc] of KIND_SETTINGS.filter(([k]) => KINDS.includes(k))) {
      const s = toggle(name, desc, st.kinds[k] !== false, v => save({ kinds: { [k]: v } }), locked || held(k));
      if (held(k)) s.descEl.createDiv({ text: t("You can turn this off once every member runs Orbit Collab 0.0.6 or later (waiting: {members}).", { members: waiting.map(l => `@${l}`).join("、") }) });
    }
    head("Grouping");
    set("Fold window (minutes)", "Further updates from the same person on the same page within this window join the earlier notification instead of raising a new banner. Comment threads fold for five minutes.")
      .addSlider(sl => sl.setLimits(5, 240, 5).setValue(st.foldMinutes).setDynamicTooltip().setDisabled(locked).onChange(v => {
        clearTimeout(this.foldTimer);
        this.foldTimer = setTimeout(() => save({ foldMinutes: v }), 400);
      }));
    head("Git activity");
    set((FEED_STATUS[p.feed?.status?.state] || FEED_STATUS.idle)[0]).setDesc(p.feedDetails())
      .addExtraButton(ctrl => ctrl.setIcon("refresh-cw").setTooltip(t("Refresh")).onClick(() => this.run(async () => { await p.refresh({ force: true }); this.display(); })));
    node(c, "p",
      t("Your read marks, archived to-dos and snoozes follow your account on every device. A new device loads the last 30 days of activity quietly. Changes someone is still editing arrive once, when the edit is finished. Git is only read, never written."),
      "setting-item-description orbit-notify-settings-note");
  }
  refreshTeam() { if (this.containerEl?.isConnected && this.containerEl.childElementCount) this.display(); }
  renderCheck() {
    const s = this.check, p = this.plugin, os = platform(), chk = p.device.check;
    s.controlEl.replaceChildren();
    const copy = { seen: "You confirmed that banners appear on this device.", pending: "Test banner sent. Did you see it?", missed: STEPS[os] };
    s.setDesc(t(copy[chk] || NEEDS[os]));
    const add = (label, fn, cta = false) => s.addButton(ctrl => {
      ctrl.setButtonText(t(label)).onClick(() => this.run(async () => { await fn(); this.renderCheck(); }));
      if (cta) ctrl.setCta();
    });
    if (chk === "pending") { add("I saw it", () => p.confirmBanner(true), true); add("I did not", () => p.confirmBanner(false)); }
    else add(chk === "missed" ? "Test again" : "Send test banner", () => p.sendTest(), chk !== "seen");
    if (SETTINGS_URL[os]) add("Open System Settings", () => p.openSystemSettings());
  }
}

module.exports = { NotifySettings };
