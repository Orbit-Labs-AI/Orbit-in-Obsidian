"use strict";

const bare = raw => raw.replace(/^\uFEFF/, "");
const plain = text => String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

const withoutMark = edit => (raw, ...rest) => {
  const text = bare(raw), next = edit(text, ...rest);
  return raw === text ? next : "\uFEFF" + next;
};

module.exports = { bare, plain, withoutMark };
