"use strict";

const bare = raw => raw.replace(/^\uFEFF/, "");
const plain = text => String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

const isCanvas = path => /\.canvas$/i.test(path);
const plainIn = (path, text) => (isCanvas(path) ? require("./json-layout").obsidianText(plain(text)) : plain(text));

const withoutMark = edit => (raw, ...rest) => {
  const text = bare(raw), next = edit(text, ...rest);
  return raw === text ? next : "\uFEFF" + next;
};

module.exports = { bare, plain, plainIn, isCanvas, withoutMark };
