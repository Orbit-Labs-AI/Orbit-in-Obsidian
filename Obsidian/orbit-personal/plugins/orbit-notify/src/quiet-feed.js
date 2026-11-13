"use strict";
// Orbit Personal: the stand-in for Orbit Notify's Git activity feed (orbit-notify/src/feed.js). A personal vault has no
// Git repository and one person, so there is no commit by someone else to turn into inbox rows. This feed has the
// surface the plugin calls and does nothing: it starts no process, reads no file and never fails.
//   - status: "ok" for the current account once a cycle ran, so nothing shows a Git state that needs a look, and the
//     activity view may open on start (bulletin.js waits for the feed's first run where Orbit Sync is absent);
//   - healthy(): always false, so no reminder waits for a feed row that would announce it (todos.js): reminders show
//     as soon as the record service lists them.
class QuietFeed {
  constructor({ clock = Date.now } = {}) { this.clock = clock; this.status = { state: "idle", actor: "", reason: "", at: 0, freshUntil: 0 }; }
  healthy() { return false; }
  held() { return false; }
  watch() { return () => {}; }
  async run(actor) {
    if (this.status.actor !== actor || this.status.state !== "ok") this.status = { state: "ok", actor, reason: "", at: this.clock(), freshUntil: 0 };
    return {};
  }
  dispose() {}
}
module.exports = { QuietFeed };
