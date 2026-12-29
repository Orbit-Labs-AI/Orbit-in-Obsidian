import { cleaned, whyNoProject } from "./home.ts";
import { CONTENT_SETTINGS, DROPPED_PDF_SETTINGS } from "./old-settings-content.ts";
import { WORKSPACE_SETTINGS, DROPPED_WORKSPACE_SETTINGS } from "./old-settings-workspace.ts";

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
  ...WORKSPACE_SETTINGS,
  ...CONTENT_SETTINGS,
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
  ...DROPPED_WORKSPACE_SETTINGS,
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
  ...DROPPED_PDF_SETTINGS,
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
