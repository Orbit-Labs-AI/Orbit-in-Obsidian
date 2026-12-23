import { it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { shellInstaller, teamInstaller, tree } from "./helpers/one-step-installer.mjs";

shellInstaller(() => {
  for (const [name, program, hook] of [
    ["partial enabled-list backup", "cp", '*/backup/community-plugins.json) printf "[" > "$last"; exit 1;;'],
    ["interrupted build backup", "cp", '*/backup/orbit-board/styles.css) exit 1;;'],
    ["short build backup", "cp", '*/backup/orbit-board/styles.css) printf "short" > "$last"; exit 0;;'],
    ["failed uninstall", "rm", '*/plugins/orbit-board/styles.css) exit 1;;'],
    ["corrupted replacement", "mv", '*/plugins/orbit-sync/main.js) /bin/mv "$@" && printf "short" > "$last"; exit 0;;'],
    ["failed enabled-list write", "mv", '*/.obsidian/community-plugins.json) exit 1;;'],
  ]) {
    it(name + " leaves the whole vault exactly as it was", async t => {
      const { install, release, root, vault } = teamInstaller(t);
      const target = vault(name, { plugins: ["orbit-identity", "other-plugin"], files: {
        "plugins/orbit-identity/main.js": "old",
        "plugins/orbit-identity/data.json": "{\"keep\":true}",
        "plugins/orbit-board/main.js": "previous",
        "plugins/orbit-board/styles.css": "complete css",
      } });
      const before = tree(target);
      const bin = path.join(root, name + "-bin");
      mkdirSync(bin);
      writeFileSync(path.join(bin, program), [
        "#!/bin/sh", 'for last in "$@"; do :; done', 'case "$last" in', hook, 'esac', 'exec /bin/' + program + ' "$@"', "",
      ].join("\n"), { mode: 0o755 });
      const operation = program === "rm" ? ["--uninstall"] : ["--offline", release];
      const result = await install([...operation, "--vault", target, "--yes"], { env: { PATH: bin + path.delimiter + process.env.PATH } });
      assert.notEqual(result.code, 0, result.out);
      assert.deepEqual(tree(target), before, result.out);
      assert.match(result.out, /nothing was changed|restored/i);
    });
  }

  it("keeps a complete recovery copy and still restores the other files when one rollback move fails", async t => {
    const { install, release, root, vault } = teamInstaller(t);
    const target = vault("locked rollback", { files: {
      "plugins/orbit-identity/main.js": "first",
      "plugins/orbit-identity/styles.css": "second",
      "plugins/orbit-board/main.js": "third",
    } });
    const bin = path.join(root, "locked-bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "mv"), [
      "#!/bin/sh", 'for last in "$@"; do :; done', 'case "$last" in',
      '  */plugins/orbit-comments/main.js) : > "$HOME/locked"; exit 1;;',
      '  */plugins/orbit-identity/styles.css) if [ -e "$HOME/locked" ]; then exit 1; fi;;',
      'esac', 'exec /bin/mv "$@"', "",
    ].join("\n"), { mode: 0o755 });
    const result = await install(["--offline", release, "--vault", target, "--yes"], { env: { PATH: bin + path.delimiter + process.env.PATH } });
    assert.notEqual(result.code, 0, result.out);
    const backup = result.out.match(/(\/[^\n]+\/backup)$/m)?.[1];
    assert.ok(backup && existsSync(backup), result.out);
    assert.equal(readFileSync(path.join(backup, "orbit-identity", "styles.css"), "utf8"), "second");
    assert.equal(readFileSync(path.join(backup, "orbit-board", "main.js"), "utf8"), "third");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-identity", "main.js"), "utf8"), "first");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "main.js"), "utf8"), "third");
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins", "orbit-decisions")), false);
  });
});
