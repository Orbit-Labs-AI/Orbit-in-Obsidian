"use strict";

const { ignoredAmong } = require("../orbit-core/node/git-ignores");
const { OwnPlaces } = require("../orbit-core/collab/own-places");
const { gitBinary, headSignature } = require("./git-history");

function teamPlaces(app, access) {
  return new OwnPlaces({
    ready: async () => { await access()?.ready(); },
    folder: () => access()?.privateFolder ?? (access() ? null : ""),
    ignored: async paths => {
      const base = app.vault.adapter.getBasePath?.();
      return base && await headSignature(base) !== "none" ? ignoredAmong(base, paths, { binary: await gitBinary(app) }) : [];
    },
  });
}

module.exports = { teamPlaces };
