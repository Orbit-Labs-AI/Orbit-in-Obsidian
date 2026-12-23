"use strict";

function vaultMediaFilter(app) {
  let base = "";
  try {
    const probe = String(app?.vault?.adapter?.getResourcePath?.("orbit-vault-probe") || "");
    const at = probe.lastIndexOf("/orbit-vault-probe");
    if (at > 0 && /^app:\/\/[^/?#]+\//i.test(probe)) base = probe.slice(0, at + 1);
  } catch {}
  return url => {
    if (!base || typeof url !== "string" || !url.startsWith(base)) return false;
    const path = url.slice(base.length).split(/[?#]/, 1)[0];
    return Boolean(path) && !/(?:^|\/)\.\.?(?:\/|$)|%(?:2e|2f|5c|00)|[\\\u0000-\u001f\u007f]/i.test(path);
  };
}

module.exports = { vaultMediaFilter };
