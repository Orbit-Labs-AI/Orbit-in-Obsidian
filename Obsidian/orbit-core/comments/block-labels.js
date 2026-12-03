"use strict";

const BLOCK_LABELS = Object.freeze({ paragraph: "Paragraph", list: "List", item: "List item", code: "Code block", math: "Formula", table: "Table", callout: "Callout", quote: "Quote", heading: "Section",
  embed: "Embed", footnote: "Footnote", html: "HTML block", rule: "Divider", comment: "Hidden comment", frontmatter: "Properties" });

const BLOCK_ICONS = Object.freeze({ paragraph: "pilcrow", list: "list", item: "list", code: "code", math: "sigma", table: "table", callout: "info", quote: "quote", heading: "heading", embed: "image",
  footnote: "footprints", html: "code", rule: "minus", comment: "eye-off", frontmatter: "list" });

module.exports = { BLOCK_LABELS, BLOCK_ICONS };
