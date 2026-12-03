"use strict";

const field = list => Object.freeze(["operation", ...list]);

const SYNC_REQUEST_FIELDS = Object.freeze({
  "sync.status": field([]),
  "sync.pause": field(["minutes"]),
  "sync.resume": field([]),
  "sync.now": field([]),
  "sync.cleanup": field(["dryRun"]),
  "sync.deletions": field(["action"]),
  "sync.access": field(["action", "path", "paths"]),
  "sync.signers": field(["action", "commit", "fingerprint", "fingerprints"]),
});

module.exports = { SYNC_REQUEST_FIELDS };
