import type { DroppedSettingEntry, OldSettingEntry } from "./old-settings.ts";

export const CONTENT_SETTINGS: readonly OldSettingEntry[] = [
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
  }
] as const;

export const DROPPED_PDF_SETTINGS: readonly DroppedSettingEntry[] = [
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
  }
] as const;
