import { it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { packageRelease } from "../../installer/package-release.mjs";
import { INSTALL, LABEL, PS1, TEAM, run, shellInstaller, supported, teamInstaller } from "./helpers/one-step-installer.mjs";

const NOWHERE = Object.freeze({ ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" });

function download(check) {
  return async t => {
    const openssl = await run("openssl", ["version"]).then(() => true, () => false);
    if (!openssl) return t.skip("openssl is not available to make a test certificate");
    const { install, release, root, vault } = teamInstaller(t);
    const certs = mkdtempSync(path.join(root, "certs-"));
    await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", path.join(certs, "key.pem"), "-out", path.join(certs, "cert.pem")]);
    const repo = TEAM.repository, requests = [];
    const releases = [
      { tag_name: "orbit-collab-v0.0.9", prerelease: false, draft: false },
      { tag_name: `orbit-collab-v${LABEL}`, prerelease: true, draft: false },
      { tag_name: "translator-v9.9.9", prerelease: false, draft: false },
      { tag_name: "orbit-collab-v0.1.0-dev.19", prerelease: true, draft: true },
      { tag_name: "orbit-personal-v0.0.11", prerelease: false, draft: false },
    ];
    const files = readdirSync(release);
    const assets = files.map((name, index) => ({ id: 100 + index, name }));
    const forged = [{ id: "1/../../../escape", name: "SHA256SUMS" }, { id: 7, name: "SHA256SUMS\tescape" }, { id: true, name: "SHA256SUMS" }];
    const server = createServer({ key: readFileSync(path.join(certs, "key.pem")), cert: readFileSync(path.join(certs, "cert.pem")) }, (request, response) => {
      const url = new URL(request.url, "https://127.0.0.1");
      requests.push({ host: request.headers.host, path: url.pathname, auth: request.headers.authorization ?? null });
      const send = (status, body, type = "application/json") => { response.writeHead(status, { "content-type": type }); response.end(body); };
      if (url.pathname === `/repos/${repo}/releases`) return send(200, JSON.stringify(releases));
      const tagged = url.pathname.match(new RegExp(`^/repos/${repo}/releases/tags/(.+)$`));
      if (tagged) return send(200, JSON.stringify({ tag_name: decodeURIComponent(tagged[1]), assets: decodeURIComponent(tagged[1]) === `orbit-collab-v${LABEL}` ? [...forged, ...assets] : [] }));
      const asset = url.pathname.match(new RegExp(`^/repos/${repo}/releases/assets/(\\d+)$`));
      if (asset) {
        if (request.headers.authorization !== "Bearer test-token") return send(404, "{}");
        const item = assets.find(entry => String(entry.id) === asset[1]);
        response.writeHead(302, { location: `https://localhost:${server.address().port}/storage/${encodeURIComponent(item.name)}` });
        return response.end();
      }
      const download = url.pathname.match(new RegExp(`^/(?:${repo}/releases/download/[^/]+|storage)/(.+)$`));
      if (download && files.includes(decodeURIComponent(download[1]))) return send(200, readFileSync(path.join(release, decodeURIComponent(download[1]))), "application/octet-stream");
      return send(404, "{}");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `https://127.0.0.1:${server.address().port}`;
    const env = { ORBIT_INSTALL_API: base, ORBIT_INSTALL_WEB: base, CURL_CA_BUNDLE: path.join(certs, "cert.pem"), SSL_CERT_FILE: path.join(certs, "cert.pem") };
    t.after(() => new Promise(resolve => server.close(resolve)));
    await check({ env, requests, install, release, root, vault });
  };
}

shellInstaller(() => {
  it("latest uses the stable release unless --pre selects a verified development build", download(async ({ install, vault, env }) => {
    const stable = await install(["--vault", vault("Download Stable"), "--yes"], { env });
    assert.equal(stable.code, 4, stable.out);
    assert.match(stable.out, /release orbit-collab-v0\.0\.9 has no SHA256SUMS file, so it cannot be verified/, "latest without --pre takes the newest release, 0.0.9, not a development build, a draft or another tool");
    const target = vault("Download Pre");
    const pre = await install(["--vault", target, "--yes", "--pre"], { env });
    assert.equal(pre.code, 0, pre.out);
    assert.match(pre.out, new RegExp(`orbit-collab-v${LABEL.replace(/\./g, "\\.")}`));
    assert.ok(existsSync(path.join(target, ".obsidian", "plugins", "orbit-diagrams", "main.js")));
  }));

  it("the installer in the archive of a development build installs that build when it is started without an option", download(async ({ install, release, root, vault, env }) => {
    const unpacked = path.join(root, "unpacked"), target = vault("Double Click");
    await run("unzip", ["-q", path.join(release, "orbit-installer-macos-linux.zip"), "-d", unpacked]);
    const done = await install(["--vault", target, "--yes"], { env, script: path.join(unpacked, "install.sh") });
    assert.equal(done.code, 0, done.out);
    assert.ok(done.out.includes(`(orbit-collab-v${LABEL})`), done.out);
    for (const id of TEAM.plugins) assert.ok(existsSync(path.join(target, ".obsidian", "plugins", id, "main.js")), id);
  }));

  it("the installer of a development build takes another release only when an option asks for one, and that of a full release takes the newest full one", download(async ({ install, requests, root, vault, env }) => {
    const installerOf = label => path.join(packageRelease({ out: path.join(root, label), from: path.join(root, "builds"), label, edition: "team" }).out, "install.sh");
    const development = installerOf("0.1.0-dev.17"), full = installerOf("0.0.8");
    const target = vault("Which Release");
    for (const [script, options, tag] of [
      [development, [], "orbit-collab-v0.1.0-dev.17"],
      [development, ["--edition", "team"], "orbit-collab-v0.1.0-dev.17"],
      [development, ["--pre"], `orbit-collab-v${LABEL}`],
      [development, ["--version", "0.1.0-dev.17", "--pre"], "orbit-collab-v0.1.0-dev.17"],
      [development, ["--version", "latest"], "orbit-collab-v0.0.9"],
      [development, ["--edition", "personal"], "orbit-personal-v0.0.11"],
      [full, [], "orbit-collab-v0.0.9"],
    ]) {
      requests.length = 0;
      const { out } = await install(["--vault", target, "--dry-run", ...options], { env, script });
      const asked = requests.map(item => item.path.split("/releases/tags/")[1]).filter(Boolean);
      assert.deepEqual(asked, [tag], `${path.basename(path.dirname(script))} ${options.join(" ")}: ${out}`);
    }
  }));

  it("an overridden API receives no token without explicit permission", download(async ({ install, vault, env, requests }) => {
    const withheld = await install(["--vault", vault("Download Withheld"), "--yes", "--version", LABEL], { env: { ...env, FAKE_GH_TOKEN: "test-token", GITHUB_TOKEN: "test-token" } });
    assert.equal(withheld.code, 0, withheld.out);
    assert.ok(requests.length > 0 && requests.every(item => item.auth === null), "an overridden API address gets no token without the test switch");
    assert.match(withheld.out, /no token is sent to https:\/\/127\.0\.0\.1/);
  }));

  it("the API receives the token but redirects and forged assets never do", download(async ({ install, vault, env, requests }) => {
    const tokened = await install(["--vault", vault("Download Token"), "--yes", "--version", LABEL], { env: { ...env, FAKE_GH_TOKEN: "test-token", ORBIT_INSTALL_SEND_TOKEN: "1" } });
    assert.equal(tokened.code, 0, tokened.out);
    const api = requests.filter(item => item.path.startsWith("/repos/")), storage = requests.filter(item => item.path.startsWith("/storage/"));
    assert.ok(api.length > 0 && api.every(item => item.auth === "Bearer test-token"), "every API request carries the token that the GitHub CLI gives");
    assert.ok(storage.length === TEAM.plugins.length + 1 && storage.every(item => item.auth === null), "no download from the storage host carries it");
    assert.ok(requests.every(item => !item.path.includes("escape")), "asset entries with a forged ID or name are ignored");
  }));

  it("unreachable and insecure downloads leave the vault unchanged", download(async ({ install, vault, env }) => {
    const offline = await install(["--vault", vault("No Network"), "--yes"], { env: { ...env, ...NOWHERE } });
    assert.equal(offline.code, 4, offline.out);
    assert.match(offline.out, /cannot reach .* Nothing was changed/);
    const plain = await install(["--vault", vault("Plain HTTP"), "--yes"], { env: { ...env, ORBIT_INSTALL_API: "http://127.0.0.1:9" } });
    assert.notEqual(plain.code, 0);
    assert.match(plain.out, /only HTTPS addresses/);
  }));
});

it("without a connection the installer of a development build says that it needs the network or a token, not that its own build is missing, and with --pre it looks for the newest one", async t => {
  const { install, release, vault } = teamInstaller(t);
  const script = path.join(release, path.basename(supported ? INSTALL : PS1)), target = vault("No Connection");
  for (const [options, wanted] of [[[], new RegExp(`cannot reach release ${LABEL} of ${TEAM.product} in `, "i")], [["--pre"], /cannot reach (?:the releases of |\S+'s releases)/i]]) {
    const result = await install(["--vault", target, "--yes", ...options], { env: NOWHERE, script });
    assert.equal(result.code, 4, result.out);
    assert.match(result.out, wanted);
    assert.match(result.out, /no network, or a private repository without a token \(set GITHUB_TOKEN or run gh auth login\)\. Nothing was changed\./);
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins")), false);
  }
});
