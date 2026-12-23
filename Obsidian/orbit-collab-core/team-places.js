"use strict";

const { OwnPlaces } = require("../orbit-core/collab/own-places");

function teamPlaces(app, access) {
  return new OwnPlaces({
    ready: async () => { await access()?.ready(); },
    folder: () => access()?.privateFolder ?? (access() ? null : ""),
    ignored: async paths => {
      const { ignoredAmong } = require("../orbit-core/node/git-ignores"), { gitBinary, headSignature } = require("./git-history"), base = app.vault.adapter.getBasePath?.();
      return base && await headSignature(base) !== "none" ? ignoredAmong(base, paths, { binary: await gitBinary(app) }) : [];
    },
  });
}

module.exports = { teamPlaces };
