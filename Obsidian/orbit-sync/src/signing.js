"use strict";

const TRY_AGAIN_MS = 60000, SLOW_TRY = 10;
const SETTINGS = ["user.signingkey", "gpg.format", "gpg.program", "gpg.openpgp.program", "gpg.x509.program", "gpg.ssh.program", "gpg.ssh.defaultkeycommand", "commit.gpgsign"];
const PUBLIC_KEY = /^(?:key::)?\s*((?:ssh|ecdsa|sk)-\S+)\s+(\S+)(?:\s+(.+))?$/;

function keyName(cfg) {
  const key = cfg["user.signingkey"] || "", [, type, text, comment] = PUBLIC_KEY.exec(key) || [];
  if (text) return comment || `${type} …${text.slice(-12)}`;
  return key || (cfg["gpg.ssh.defaultkeycommand"] ? "gpg.ssh.defaultKeyCommand" : cfg["user.email"] || "");
}

class Signing {
  constructor(desk) { Object.assign(this, { desk, failure: null, setup: "", key: "" }); }

  async mode() {
    let cfg;
    try { cfg = await this.desk.config(); }
    catch (err) {
      this.desk.record("sync.signing-config-unavailable", {}, err);
      return { required: null, ssh: false, usable: false, sign: false, signOther: false, failing: false };
    }
    let required = false;
    try { const a = await this.desk.required(); required = a === true ? true : a === null ? null : false; } catch { required = null; }
    const setup = JSON.stringify(SETTINGS.map(name => cfg[name] || ""));
    if (this.setup && this.setup !== setup) this.works();
    Object.assign(this, { setup, key: keyName(cfg) });
    if (this.failure && this.desk.clock.now() >= this.failure.at) await this.tryAgain();
    const ssh = String(cfg["gpg.format"] || "").toLowerCase() === "ssh" && Boolean(cfg["user.signingkey"] || cfg["gpg.ssh.defaultkeycommand"]);
    const wanted = String(cfg["commit.gpgsign"] || "").toLowerCase() === "true", failing = Boolean(this.failure), usable = ssh && !failing;
    return { required, ssh, usable, sign: usable && (required !== false || wanted), signOther: wanted && !ssh && !failing, failing };
  }

  async tryAgain() {
    try { await this.commit(["HEAD^{tree}", "-m", "Can Git sign?"], { sign: true }); } catch { this.works(); }
  }

  async commit(args, { sign = false, env = {} } = {}) {
    const { git, clock, limitMs } = this.desk, write = (flags, options) => git.trimmed(["commit-tree", ...flags, ...args], options);
    if (!sign) return { commit: await write([], { env }), signed: false };
    const started = clock.now();
    let commit;
    try { commit = await write(["-S"], { env: { ...env, SSH_ASKPASS_REQUIRE: "force" }, timeout: limitMs }); }
    catch (err) {
      commit = await write([], { env }).catch(() => { throw err; });
      this.fails(err, clock.now() - started);
      return { commit, signed: false };
    }
    this.works();
    return { commit, signed: true };
  }

  fails(err, took) {
    const isKnown = Boolean(this.failure);
    this.failure = { at: this.desk.clock.now() + Math.max(TRY_AGAIN_MS, Math.min(took, this.desk.limitMs) * SLOW_TRY) };
    if (isKnown) return;
    this.desk.record("sync.signing-unavailable", {}, err);
    this.desk.tell({ key: this.key });
  }

  works() {
    if (!this.failure) return;
    this.failure = null;
    this.desk.tell(null);
  }
}

module.exports = { Signing, keyName };
