import { cleaned, whyNoProject } from "./home.ts";

export type LegacyEdition = "team" | "personal" | "both";

export interface OldSettingEntry {
  readonly edition: LegacyEdition;
  readonly plugin: string;
  readonly key: string;
  readonly to: string;
  readonly for: "team" | "person" | "device";
  readonly fromOld?: string;
}

export interface DroppedSettingEntry {
  readonly edition: LegacyEdition;
  readonly plugin: string;
  readonly key: string;
  readonly reason: string;
  readonly fate: string;
}

export const OLD_SETTINGS: readonly OldSettingEntry[] = [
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
    "fromOld": "splitOff true becomes 'single'; otherwise 'panes' or 'lists' as stored, and 'panes' for any other value."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "splitOff",
    "to": "split.layout",
    "for": "device",
    "fromOld": "splitOff true becomes 'single'; otherwise 'panes' or 'lists' as stored, and 'panes' for any other value."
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
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "scope.watchedFolders",
    "to": "document.watched-folders",
    "for": "team",
    "fromOld": "Keep the stored list of safe relative paths; [''] (the whole vault) and an empty list become []."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "scope.watchedFolders",
    "to": "document.watched-folders",
    "for": "team",
    "fromOld": "Keep the stored list of safe relative paths; [''] (the whole vault) and an empty list become []."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "excludedFolders",
    "to": "document.excluded-folders",
    "for": "team",
    "fromOld": "Take the normalized deduplicated union of orbit-identity excludedFolders and scope.json excludedFolders (preserving empty list only if explicitly cleared in scope.json)."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "scope.excludedFolders",
    "to": "document.excluded-folders",
    "for": "team",
    "fromOld": "Take the normalized deduplicated union of orbit-identity excludedFolders and scope.json excludedFolders (preserving empty list only if explicitly cleared in scope.json)."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "scope.excludedFolders",
    "to": "document.excluded-folders",
    "for": "team",
    "fromOld": "Take the normalized deduplicated union of orbit-identity excludedFolders and scope.json excludedFolders (preserving empty list only if explicitly cleared in scope.json)."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "archive",
    "to": "lifecycle.archive-folder",
    "for": "team",
    "fromOld": "Keep non-empty safe relative folder path trimmed of leading/trailing slashes; invalid or empty values fall back to 'Archive'."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "autoAttributeNewNotes",
    "to": "property.auto-author",
    "for": "team",
    "fromOld": "Copy stored boolean autoAttributeNewNotes directly (defaults to true)."
  },
  {
    "edition": "team",
    "plugin": "orbit-comments",
    "key": "margin",
    "to": "comment.show-in-margin",
    "for": "person",
    "fromOld": "Copy stored boolean margin directly (defaults to true); finally exposes Personal's previously hidden setting."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "comments.margin",
    "to": "comment.show-in-margin",
    "for": "person",
    "fromOld": "Copy stored boolean margin directly (defaults to true); finally exposes Personal's previously hidden setting."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "pasteLinks",
    "to": "card.paste-as-card",
    "for": "person",
    "fromOld": "Copy stored boolean pasteLinks directly (defaults to true)."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "offline",
    "to": "card.fetch-online",
    "for": "device",
    "fromOld": "Invert stored localStorage 'orbit-tweet-card-offline' (Team, writes string 'true' or null) or 'orbit-cards-offline' (Personal, accepts boolean or 'true'/'1'): offline === true || offline === 'true' || offline === '1' maps to false; absent, null, false, or 'false' maps to true."
  },
  {
    "edition": "personal",
    "plugin": "orbit-tweet-card",
    "key": "offline",
    "to": "card.fetch-online",
    "for": "device",
    "fromOld": "Invert stored localStorage 'orbit-tweet-card-offline' (Team, writes string 'true' or null) or 'orbit-cards-offline' (Personal, accepts boolean or 'true'/'1'): offline === true || offline === 'true' || offline === '1' maps to false; absent, null, false, or 'false' maps to true."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "replaceBuiltin",
    "to": "export.replace-builtin-pdf",
    "for": "device",
    "fromOld": "Copy stored boolean replaceBuiltin directly (defaults to true)."
  },
  {
    "edition": "team",
    "plugin": "orbit-comments",
    "key": "marginAutoFold",
    "to": "comment.auto-collapse-margin",
    "for": "person",
    "fromOld": "Copy stored boolean marginAutoFold directly (defaults to true)."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "comments.marginAutoFold",
    "to": "comment.auto-collapse-margin",
    "for": "person",
    "fromOld": "Copy stored boolean marginAutoFold directly (defaults to true)."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "livePreview",
    "to": "card.show-in",
    "for": "person",
    "fromOld": "Map (livePreview, readingView): (true,true)->'both', (false,true)->'reading', (true,false)->'preview', (false,false)->'off'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "readingView",
    "to": "card.show-in",
    "for": "person",
    "fromOld": "Map (livePreview, readingView): (true,true)->'both', (false,true)->'reading', (true,false)->'preview', (false,false)->'off'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "density",
    "to": "card.density",
    "for": "person",
    "fromOld": "Keep 'comfortable' or 'compact'; any other value defaults to 'comfortable'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "width",
    "to": "card.width",
    "for": "device",
    "fromOld": "Clamp stored number width to 320..800; fall back to 550."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "mediaHeight",
    "to": "card.media-height",
    "for": "device",
    "fromOld": "Clamp stored number mediaHeight to 160..900; fall back to 440."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "align",
    "to": "card.align",
    "for": "person",
    "fromOld": "Keep 'left' or 'center'; any other value defaults to 'left'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "scheme",
    "to": "card.color-scheme",
    "for": "device",
    "fromOld": "Keep 'auto', 'light', or 'dark'; any other value defaults to 'auto'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "dateStyle",
    "to": "card.date-format",
    "for": "person",
    "fromOld": "Keep 'datetime' or 'date'; any other value defaults to 'datetime'."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showMedia",
    "to": "card.x-show-media",
    "for": "person",
    "fromOld": "Set to false only if all four old booleans (showMedia, playInline, showQuotes, showPreviews) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "playInline",
    "to": "card.x-show-media",
    "for": "person",
    "fromOld": "Set to false only if all four old booleans (showMedia, playInline, showQuotes, showPreviews) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showQuotes",
    "to": "card.x-show-media",
    "for": "person",
    "fromOld": "Set to false only if all four old booleans (showMedia, playInline, showQuotes, showPreviews) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showPreviews",
    "to": "card.x-show-media",
    "for": "person",
    "fromOld": "Set to false only if all four old booleans (showMedia, playInline, showQuotes, showPreviews) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showMetrics",
    "to": "card.x-show-details",
    "for": "person",
    "fromOld": "Set to false only if all three old booleans (showMetrics, showNotes, showReplyTo) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showNotes",
    "to": "card.x-show-details",
    "for": "person",
    "fromOld": "Set to false only if all three old booleans (showMetrics, showNotes, showReplyTo) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "showReplyTo",
    "to": "card.x-show-details",
    "for": "person",
    "fromOld": "Set to false only if all three old booleans (showMetrics, showNotes, showReplyTo) were false; otherwise true."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "namedLinks",
    "to": "card.named-links",
    "for": "person",
    "fromOld": "Copy stored boolean namedLinks directly (defaults to false)."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "skipArchive",
    "to": "card.show-in-archive",
    "for": "team",
    "fromOld": "Invert stored boolean skipArchive: skipArchive === false maps to true; true or absent maps to false."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "refreshHours",
    "to": "card.refresh-hours",
    "for": "device",
    "fromOld": "Clamp stored number refreshHours to 1..168; fall back to 12."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "cacheSize",
    "to": "card.cache-limit",
    "for": "device",
    "fromOld": "Clamp stored number cacheSize to 0..1000; fall back to 300."
  },
  {
    "edition": "both",
    "plugin": "orbit-diagrams",
    "key": "theme",
    "to": "diagram.orbit-theme",
    "for": "person",
    "fromOld": "Copy stored boolean theme directly (defaults to true)."
  },
  {
    "edition": "both",
    "plugin": "orbit-diagrams",
    "key": "fit",
    "to": "diagram.fit-width",
    "for": "person",
    "fromOld": "Copy stored boolean fit directly (defaults to true)."
  },
  {
    "edition": "both",
    "plugin": "orbit-diagrams",
    "key": "fullView",
    "to": "diagram.full-size-button",
    "for": "person",
    "fromOld": "Copy stored boolean fullView directly (defaults to true)."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "customCss",
    "to": "export.pdf-custom-css",
    "for": "person",
    "fromOld": "Copy stored customCss string directly (truncated to 20,000 chars if longer)."
  },
  {
    "edition": "both",
    "plugin": "orbit-notify",
    "key": "enabled",
    "to": "notify.system-banners",
    "for": "device",
    "fromOld": "enabled false becomes 'off'; otherwise previews true becomes 'text', and anything else 'plain'. Kept on this device."
  },
  {
    "edition": "both",
    "plugin": "orbit-notify",
    "key": "previews",
    "to": "notify.system-banners",
    "for": "device",
    "fromOld": "enabled false becomes 'off'; otherwise previews true becomes 'text', and anything else 'plain'. Kept on this device."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "remindersEnabled",
    "to": "calendar.reminders",
    "for": "person",
    "fromOld": "Copy stored boolean remindersEnabled directly (defaults to true)."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "remindersEnabled",
    "to": "calendar.reminders",
    "for": "person",
    "fromOld": "Copy stored boolean remindersEnabled directly (defaults to true)."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "kinds.mention",
    "to": "notify.mentions",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.mention; a missing one means on."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "kinds.task",
    "to": "notify.tasks",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.task; a missing one means on."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "kinds.comment",
    "to": "notify.comments",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.comment; a missing one means on."
  },
  {
    "edition": "both",
    "plugin": "orbit-notify",
    "key": "kinds.review",
    "to": "notify.reviews",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.review; a missing one means on."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "kinds.decision",
    "to": "notify.decisions",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.decision; a missing one means on."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "kinds.edit",
    "to": "notify.edits",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.edit; a missing one means on."
  },
  {
    "edition": "both",
    "plugin": "orbit-notify",
    "key": "kinds.agent",
    "to": "notify.agents",
    "for": "person",
    "fromOld": "Copy the stored boolean kinds.agent; a missing one means on."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "foldMinutes",
    "to": "notify.group-minutes",
    "for": "person",
    "fromOld": "Clamp stored integer foldMinutes to 5..240; fall back to 30."
  },
  {
    "edition": "team",
    "plugin": "orbit-projects",
    "key": "source",
    "to": "forge.auth-source",
    "for": "device",
    "fromOld": "Map '' or 'auto' to 'auto'; keep 'token', 'gh', or 'git'; any other value defaults to 'auto'."
  },
  {
    "edition": "team",
    "plugin": "orbit-projects",
    "key": "apiBase",
    "to": "forge.api-address",
    "for": "device",
    "fromOld": "Keep validated HTTPS (or loopback HTTP) normalized apiBase URL; invalid or empty values fall back to 'https://api.github.com'."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "access.enforce",
    "to": "access.enforce-rules",
    "for": "team",
    "fromOld": "Copy stored boolean enforce from access.json directly (defaults to false)."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "tieBreaker",
    "to": "decision.tie-breaker",
    "for": "team",
    "fromOld": "Map stored GitHub login from team.json tieBreaker to the corresponding member's PersonId; empty string stays unset."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "memberRoot",
    "to": "identity.member-folder",
    "for": "team",
    "fromOld": "Prefer orbit-identity memberRoot over orbit-split-explorer memberRoot (resolving the dev.23 mismatch between '团队/成员与分工' and '团队'); empty stays default."
  },
  {
    "edition": "team",
    "plugin": "orbit-split-explorer",
    "key": "memberRoot",
    "to": "identity.member-folder",
    "for": "team",
    "fromOld": "Prefer orbit-identity memberRoot over orbit-split-explorer memberRoot (resolving the dev.23 mismatch between '团队/成员与分工' and '团队'); empty stays default."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "weeklyFolder",
    "to": "identity.weekly-folder",
    "for": "team",
    "fromOld": "Copy stored weeklyFolder template string directly (matches talk/design/identity.ts)."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "scope.rosterSource",
    "to": "identity.roster-note",
    "for": "team",
    "fromOld": "Copy stored rosterSource path from scope.json into identity.roster-note (matches talk/design/identity.ts)."
  },
  {
    "edition": "team",
    "plugin": "orbit-identity",
    "key": "guidePage",
    "to": "system.guide-note",
    "for": "team",
    "fromOld": "Copy stored relative note path guidePage directly; empty string means no custom team link."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "openIn",
    "to": "detail.open-notes",
    "for": "device",
    "fromOld": "reuse is the tab that shows it, tab is a new one."
  },
  {
    "edition": "personal",
    "plugin": "orbit-notify",
    "key": "openIn",
    "to": "detail.open-notes",
    "for": "device",
    "fromOld": "reuse is the tab that shows it, tab is a new one."
  }
] as const;

export const DROPPED_SETTINGS: readonly DroppedSettingEntry[] = [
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
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "threadFoldMinutes",
    "reason": "decided-by-program",
    "fate": "Discarded; had no UI while copy hardcoded 5 minutes; thread grouping stays fixed at 5 minutes."
  },
  {
    "edition": "both",
    "plugin": "orbit-notify",
    "key": "schema",
    "reason": "state-not-setting",
    "fate": "Read by transfer to parse legacy notify data format, then superseded by dev.24 store schema."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "actors",
    "reason": "state-not-setting",
    "fate": "Migrated by transfer into per-person inbox, receipt, and fold records in the store."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "check",
    "reason": "state-not-setting",
    "fate": "Migrated from localStorage orbit-notify-device into notify device banner-test status."
  },
  {
    "edition": "team",
    "plugin": "orbit-comments",
    "key": "showResolved",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated from localStorage orbit-comments-show-resolved into device comments toolbar view state."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "labels",
    "reason": "decided-by-program",
    "fate": "Discarded; two-list layout always displays clear section headings."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "position",
    "reason": "decided-by-program",
    "fate": "Discarded; two-list layout keeps the Agent section below the Human section consistently."
  },
  {
    "edition": "team",
    "plugin": "orbit-split-explorer",
    "key": "author",
    "reason": "dead",
    "fate": "Discarded; fallback author string was only used when Identity was not installed, impossible in single-package Orbit."
  },
  {
    "edition": "team",
    "plugin": "orbit-projects",
    "key": "lastProject",
    "reason": "state-not-setting",
    "fate": "Migrated into per-person device UI state for the Projects view."
  },
  {
    "edition": "team",
    "plugin": "orbit-projects",
    "key": "projects.json",
    "reason": "record-not-setting",
    "fate": "Migrated by transfer into explicit project records managed in the Projects view and Settings list."
  },
  {
    "edition": "team",
    "plugin": "orbit-tweet-card",
    "key": "blurSensitive",
    "reason": "decided-by-program",
    "fate": "Discarded; sensitive media in X cards is always blurred until clicked for safety."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "compactMentions",
    "reason": "dead",
    "fate": "Discarded; written as true in teamData but never read anywhere in code."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "showSecondary",
    "reason": "remembered-instead",
    "fate": "Read once for the filter of the board where showCanceled is absent."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "sorts",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the default Board saved view per tab instead of a Settings control."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "directions",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the default Board saved view sort direction instead of a Settings control."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "fields",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the default Board saved view visible columns instead of a Settings control."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "includeBroadcast",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the Mentions tab filter bar state."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "archivedOpen",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the Decisions tab group-collapse device view state."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "postsKind",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the Discussions tab active kind filter view state."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "postsStatus",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated into the Discussions tab unresolved/resolved filter view state."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "scope.maxFiles",
    "reason": "decided-by-program",
    "fate": "Discarded; event-driven indexing replaces the legacy polling file-count cap."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "scope.maxFileBytes",
    "reason": "decided-by-program",
    "fate": "Discarded; indexer and docmodel enforce safe streaming limits automatically."
  },
  {
    "edition": "personal",
    "plugin": "orbit-board",
    "key": "view.todos",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated from localStorage orbit-board-view into the Tasks board view toggle (per work/design/task.md)."
  },
  {
    "edition": "personal",
    "plugin": "orbit-board",
    "key": "view.choiceScope",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated from localStorage orbit-board-view into the Choices/Decisions tab filter state."
  },
  {
    "edition": "personal",
    "plugin": "orbit-board",
    "key": "view.waiting",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated from localStorage orbit-board-view into the Reviews tab filter state."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "lastDir",
    "reason": "state-not-setting",
    "fate": "Migrated into export module device state to preserve the last output folder."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "pageSize",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.pageSize) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "customWidth",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.customWidth) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "customHeight",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.customHeight) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "landscape",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.landscape) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "margin",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.margin) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "marginTop",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.marginTop) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "marginRight",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.marginRight) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "marginBottom",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.marginBottom) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "marginLeft",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.marginLeft) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "zoomMode",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.zoomMode) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "scale",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.scale) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "theme",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.theme) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "pageBackground",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.pageBackground) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "includeTitle",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.includeTitle) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "showProperties",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.showProperties) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "outline",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.outline) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "expandCallouts",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.expandCallouts) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "wrapCode",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.wrapCode) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "fitWide",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.fitWide) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "avoidBreaks",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.avoidBreaks) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "breakBefore",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.breakBefore) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "headerLeft",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.headerLeft) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "headerCenter",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.headerCenter) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "headerRight",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.headerRight) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "footerLeft",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.footerLeft) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "footerCenter",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.footerCenter) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "footerRight",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.footerRight) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "hfFontSize",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.hfFontSize) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "fontFamily",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.fontFamily) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "cjkFont",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.cjkFont) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "fontSize",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.fontSize) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "internalLinks",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.internalLinks) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "usePrintStyles",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.usePrintStyles) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "openAfterExport",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.openAfterExport) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "personal",
    "plugin": "orbit-pdf",
    "key": "multiMode",
    "reason": "view-or-dialog-memory",
    "fate": "Migrated verbatim into export module device dialog memory (export.last-options.multiMode) so the Export dialog remembers the user's last choice."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "layout",
    "reason": "remembered-instead",
    "fate": "Carried over once as the state of the board on this device; afterwards the board opens as one left it."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "groupBy",
    "reason": "remembered-instead",
    "fate": "Carried over once as the state of the board on this device; afterwards the board opens as one left it."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "density",
    "reason": "remembered-instead",
    "fate": "Carried over once as the state of the board on this device; the view menu of the board changes it."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "showDone",
    "reason": "remembered-instead",
    "fate": "Carried over once as a filter of the board; the count of finished tasks above the list shows and hides them."
  },
  {
    "edition": "team",
    "plugin": "orbit-board",
    "key": "showCanceled",
    "reason": "remembered-instead",
    "fate": "Carried over once as a filter of the board, beside finished tasks."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "newestFirst",
    "reason": "remembered-instead",
    "fate": "Carried over once as the order of the file list; the sort menu of the list changes it."
  },
  {
    "edition": "both",
    "plugin": "orbit-split-explorer",
    "key": "switcher",
    "reason": "record-not-setting",
    "fate": "Read once by transfer into the panes of split view (split.panes); the menu of a folder pins and unpins it."
  },
  {
    "edition": "team",
    "plugin": "orbit-comments",
    "key": "marginWidth",
    "reason": "remembered-instead",
    "fate": "Carried over once as the width on this device; dragging the edge changes it."
  },
  {
    "edition": "personal",
    "plugin": "orbit-personal",
    "key": "comments.marginWidth",
    "reason": "remembered-instead",
    "fate": "Carried over once as the width on this device; dragging the edge changes it."
  },
  {
    "edition": "team",
    "plugin": "orbit-notify",
    "key": "bulletinOnStart",
    "reason": "remembered-instead",
    "fate": "Carried over once: true leaves Activity open in the workspace; Obsidian opens again what was open."
  },
  {
    "edition": "team",
    "plugin": "orbit-projects",
    "key": "openIn",
    "reason": "remembered-instead",
    "fate": "Carried over once as the place of the Projects view; Obsidian opens a view again where it was left."
  },
  {
    "edition": "both",
    "plugin": "orbit-board",
    "key": "projectRoot",
    "reason": "record-not-setting",
    "fate": "Read once by transfer; the subfolders are offered as projects (project.md, Settings: none)."
  }
] as const;

const matchesEdition = (entryEdition: LegacyEdition, edition: "team" | "personal"): boolean =>
  entryEdition === "both" || entryEdition === edition;

export type OldSettingResolution =
  | { readonly kind: "mapped"; readonly entry: OldSettingEntry }
  | { readonly kind: "dropped"; readonly entry: DroppedSettingEntry };

export function lookupOldSetting(edition: "team" | "personal", plugin: string, key: string): OldSettingResolution | null {
  const mappedHit = OLD_SETTINGS.find(entry => matchesEdition(entry.edition, edition) && entry.plugin === plugin && entry.key === key);
  if (mappedHit) return { kind: "mapped", entry: mappedHit };
  const droppedHit = DROPPED_SETTINGS.find(entry => matchesEdition(entry.edition, edition) && entry.plugin === plugin && entry.key === key);
  if (droppedHit) return { kind: "dropped", entry: droppedHit };
  return null;
}

export const DEFAULT_LEGACY_PROJECT_ROOT = "项目";

export function readLegacyProjectRoot(value: unknown): string {
  const raw = typeof value === "string" ? value.trim().replace(/^\/+|\/+$/g, "") : "";
  if (!raw || raw.length > 512 || /[\\:*?"<>|\u0000-\u001f]/.test(raw)) return DEFAULT_LEGACY_PROJECT_ROOT;
  const parts = raw.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return DEFAULT_LEGACY_PROJECT_ROOT;
  return raw;
}

export interface LegacyProjectCandidate {
  readonly name: string;
  readonly folder: string;
}

export function legacyProjectFolders(
  projectRoot: unknown,
  vaultFolders: readonly string[],
  workspace: "solo" | "team" = "team",
): readonly LegacyProjectCandidate[] {
  const root = readLegacyProjectRoot(projectRoot);
  const prefix = root + "/";
  const seen = new Set<string>();
  const out: LegacyProjectCandidate[] = [];
  for (const raw of vaultFolders) {
    const folder = cleaned(raw);
    if (!folder.startsWith(prefix)) continue;
    const rest = folder.slice(prefix.length);
    const name = rest.split("/")[0];
    if (!name || rest.includes("/")) continue;
    const candidate = root + "/" + name;
    const key = candidate.normalize("NFC").toLowerCase();
    if (seen.has(key) || whyNoProject(candidate, workspace) !== null) continue;
    seen.add(key);
    out.push({ name, folder: candidate });
  }
  return out.sort((a, b) => a.folder.localeCompare(b.folder));
}
