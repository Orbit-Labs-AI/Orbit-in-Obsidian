import type { DroppedSettingEntry, OldSettingEntry } from "./old-settings.ts";

export const WORKSPACE_SETTINGS: readonly OldSettingEntry[] = [
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "language",
    "to": "ui.language",
    "for": "person",
    "fromOld": "Prefer orbit-identity or orbit-personal language; fall back to split-explorer, diagrams or tweet-card. 'zh' and 'zh-CN' become 'zh-CN' and 'en' stays 'en' where that differs from Obsidian's own language; everything else, also 'auto', becomes 'obsidian'."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "language",
    "to": "ui.language",
    "for": "person",
    "fromOld": "Prefer orbit-identity or orbit-personal language; fall back to split-explorer, diagrams or tweet-card. 'zh' and 'zh-CN' become 'zh-CN' and 'en' stays 'en' where that differs from Obsidian's own language; everything else, also 'auto', becomes 'obsidian'."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "language",
    "to": "ui.language",
    "for": "person",
    "fromOld": "Prefer orbit-identity or orbit-personal language; fall back to split-explorer, diagrams or tweet-card. 'zh' and 'zh-CN' become 'zh-CN' and 'en' stays 'en' where that differs from Obsidian's own language; everything else, also 'auto', becomes 'obsidian'."
  },
  {
    "edition": "team",
    "plugin": "orbit-diagrams",
    "key": "language",
    "to": "ui.language",
    "for": "person",
    "fromOld": "Prefer orbit-identity or orbit-personal language; fall back to split-explorer, diagrams or tweet-card. 'zh' and 'zh-CN' become 'zh-CN' and 'en' stays 'en' where that differs from Obsidian's own language; everything else, also 'auto', becomes 'obsidian'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "language",
    "to": "ui.language",
    "for": "person",
    "fromOld": "Prefer orbit-identity or orbit-personal language; fall back to split-explorer, diagrams or tweet-card. 'zh' and 'zh-CN' become 'zh-CN' and 'en' stays 'en' where that differs from Obsidian's own language; everything else, also 'auto', becomes 'obsidian'."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "textWidthDefault",
    "to": "layout.text-width-default",
    "for": "device",
    "fromOld": "Convert old 0..100 integer v to pixels via 700 + 10 * clamp(round(v), 0, 100); device localStorage 'orbit-text-width' overrides the default if set."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "textWidthDefault",
    "to": "layout.text-width-default",
    "for": "device",
    "fromOld": "Convert old 0..100 integer v to pixels via 700 + 10 * clamp(round(v), 0, 100); device localStorage 'orbit-text-width' overrides the default if set."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "keepsAppearance",
    "to": "config.keep-own-appearance",
    "for": "device",
    "fromOld": "Dev.23 keepsAppearance is a computed getter (config-sync.js:118), not a stored boolean; derive true when orbit-sync device state has a non-empty normalized appearance override (state.appearance) or legacy boolean/string true, otherwise false."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "textWidthSlider",
    "to": "layout.status-bar-entries",
    "for": "device",
    "fromOld": "The list holds what is hidden. A stored textWidthSlider false puts the entry of the text width into it."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "textWidthSlider",
    "to": "layout.status-bar-entries",
    "for": "device",
    "fromOld": "The list holds what is hidden. A stored textWidthSlider false puts the entry of the text width into it."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "enabled",
    "to": "sync.method",
    "for": "device",
    "fromOld": "If orbit-sync existed: enabled===true maps to 'git' (or 'both' if Obsidian Sync is also active on this vault); enabled===false maps to 'obsidian-sync' if Obsidian Sync is active, else 'none'."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "fetchSeconds",
    "to": "git.check-interval",
    "for": "device",
    "fromOld": "Clamp stored integer to 5..120 seconds; non-numeric values fall back to 10."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "branch",
    "to": "git.branch",
    "for": "device",
    "fromOld": "Keep trimmed string as-is (empty string means follow the checked-out branch)."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "gitBinary",
    "to": "git.program",
    "for": "device",
    "fromOld": "Keep stored device-local path string; never copied to shared settings."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "letObsidianGit",
    "to": "git.runner",
    "for": "device",
    "fromOld": "Map letObsidianGit === true to 'obsidian-git', otherwise 'orbit'."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "remoteHeadProbe",
    "to": "git.ask-github-first",
    "for": "team",
    "fromOld": "Copy stored boolean remoteHeadProbe directly (defaults to false)."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "layout",
    "to": "split.layout",
    "for": "device",
    "fromOld": "Keep 'lists' and 'panes'; the former 'switch' layout means 'panes'."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "splitActive",
    "to": "split.layout",
    "for": "device",
    "fromOld": "Use 'single' when splitting was disabled. Otherwise retain the active layout."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "protection.privateFolder",
    "to": "guard.private-folder",
    "for": "person",
    "fromOld": "Strip the trailing slash from a valid folder name; keep an explicit empty choice and leave an invalid choice unresolved."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "hiddenExtensions",
    "to": "split.hidden-extensions",
    "for": "person",
    "fromOld": "Keep lowercase extension strings stripped of leading dots (invalid entries dropped). dev.23 stored them without the dot; a dot is put in front."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "newestFirst",
    "to": "split.newest-first",
    "for": "person",
    "fromOld": "Copy stored boolean newestFirst directly (defaults to true)."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "showHidden",
    "to": "split.show-hidden",
    "for": "device",
    "fromOld": "Copy stored boolean showHidden directly (defaults to true)."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "hiddenSection",
    "to": "split.hidden-section",
    "for": "device",
    "fromOld": "Keep 'agent' or 'human'; any other value defaults to 'agent'."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "hidden",
    "to": "split.hidden-exceptions",
    "for": "device",
    "fromOld": "Keep the stored lines with their leading ! (hidden) or without it (shown), in this device's layer."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "property",
    "to": "split.section-property",
    "for": "team",
    "fromOld": "Keep non-empty safe property key (rejecting reserved JS keys); fall back to 'workspace'."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "moves",
    "to": "split.default-move-scope",
    "for": "device",
    "fromOld": "Keep 'vault' or 'device'; any other value defaults to 'vault'."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "rules",
    "to": "split.device-rules",
    "for": "device",
    "fromOld": "Keep trimmed non-empty string lines from old rules array in device-local storage, fixing the dev.23 bug where it was shared."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "history",
    "to": "split.keep-history",
    "for": "device",
    "fromOld": "Copy stored boolean history directly (defaults to true)."
  }
] as const;

export const DROPPED_WORKSPACE_SETTINGS: readonly DroppedSettingEntry[] = [
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "enableFolderAttribution",
    "reason": "dead",
    "fate": "Ignored; standard New note already records the author when property.auto-author is enabled."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "defaultFolder",
    "reason": "decided-by-program",
    "fate": "Ignored; Obsidian's built-in default new-note folder applies after removing the redundant attributed-note command."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "textWidthSliderLength",
    "reason": "decided-by-program",
    "fate": "Discarded; the status bar width slider is sized adaptively in CSS."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "decisionFormat",
    "reason": "decided-by-program",
    "fate": "Read once by transfer during legacy record import, then retired; dev.24 store uses one decision schema."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "storeLayout",
    "reason": "decided-by-program",
    "fate": "Read once by transfer to locate legacy layout-1 or layout-2 folders during migration, then retired."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "textWidthSliderLength",
    "reason": "decided-by-program",
    "fate": "Discarded; the status bar width slider is sized adaptively in CSS."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "guide",
    "reason": "state-not-setting",
    "fate": "Migrated into device onboarding state so existing Personal users are not shown first-start prompts again."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "comments.showResolved",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated from localStorage orbit-personal-comments-show-resolved into device comments toolbar view state."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "obsidianGit",
    "reason": "state-not-setting",
    "fate": "Migrated into device Git handover state so saved Obsidian Git timer values can still be restored if handed back."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "upstream",
    "reason": "state-not-setting",
    "fate": "Discarded; Git upstream branch reference is read directly from the repository."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "sync.json:plugins.*.policy",
    "reason": "merged-into:config.team-policy",
    "fate": "Read once by transfer to seed team-layer locks for eligible team settings; device and personal settings are never locked."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "sync.json:plugins.*.keys",
    "reason": "merged-into:config.team-policy",
    "fate": "Read once by transfer to migrate shared plugin keys into corresponding team-layer settings."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "sync.json:plugins.*.local",
    "reason": "merged-into:config.team-policy",
    "fate": "Superseded by per-setting layer declarations (device/person/team) in module contracts."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "sync.json:plugins.*.defaults",
    "reason": "merged-into:config.team-policy",
    "fate": "Read once by transfer to seed team-layer default values for mapped settings."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "sync.json:startup",
    "reason": "record-not-setting",
    "fate": "Migrated by transfer into layout module team startup view records."
  },
  {
    "edition": "team",
    "plugin": "orbit-sync",
    "key": "signersPin",
    "reason": "record-not-setting",
    "fate": "Kept as guard's typed device-local trust record (root, commit, accepted maintainer fingerprints) and shown via guard's own settings part; never converted to text."
  }
] as const;
