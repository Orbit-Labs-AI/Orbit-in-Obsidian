"use strict";

const f = list => Object.freeze(["operation", ...list]);
const SYNC_REQUEST_FIELDS = Object.freeze({
  "sync.status": f([]), "sync.pause": f(["minutes"]), "sync.resume": f([]), "sync.now": f([]),
  "sync.cleanup": f(["dryRun"]), "sync.deletions": f(["action"]),
  "sync.access": f(["action", "path", "paths"]), "sync.signers": f(["action", "commit", "fingerprint", "fingerprints"]),
});
module.exports = { SYNC_REQUEST_FIELDS };
