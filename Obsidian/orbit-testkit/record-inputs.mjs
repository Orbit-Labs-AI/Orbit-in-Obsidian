import childProcess from "node:child_process";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, threadId } from "node:worker_threads";
import { inputName, stamp, TEST_FILE_PATTERN } from "./impact.mjs";

function observe(host, key, before) {
  if (typeof host[key] !== "function") return;
  host[key] = new Proxy(host[key], {
    apply(fn, receiver, args) {
      before(...args);
      return Reflect.apply(fn, receiver, args);
    },
  });
}

function record({ root, dir, alone, owner }) {
  const main = process.argv[1];
  const test = owner || (process.env.NODE_TEST_CONTEXT && main && inputName(root, main));
  if (!test || !TEST_FILE_PATTERN.test(test)) return;
  const started = process.hrtime.bigint();
  process.env.ORBIT_TEST_RUN = JSON.stringify({ root, dir, owner: test });
  if (!owner && alone && isMainThread) {
    const folder = fs.mkdtempSync(path.join(dir, "case-"));
    process.chdir(folder);
    Object.assign(process.env, { TMPDIR: folder, TMP: folder, TEMP: folder });
  }

  const inputs = Object.create(null);
  const write = fs.writeFileSync, list = fs.readdirSync;
  function note(file, tree = false, contents = false) {
    if (typeof file === "number" || !file) return;
    try {
      const name = inputName(root, file instanceof URL ? fileURLToPath(file) : String(file));
      if (!name) return;
      const absolute = path.join(root, name);
      if (!Object.hasOwn(inputs, name)) inputs[name] = stamp(absolute);
      if (tree) {
        for (const entry of list(absolute, { withFileTypes: true })) {
          if (entry.isDirectory() || contents) note(path.join(absolute, entry.name), entry.isDirectory(), contents);
        }
      }
    } catch {}
  }
  if (!owner) note(main);
  registerHooks({
    load(url, context, next) {
      if (url.startsWith("file:")) note(fileURLToPath(url));
      return next(url, context);
    },
  });
  for (const name of ["readFile", "open", "copyFile", "cp", "createReadStream", "readdir", "opendir", "glob", "readlink", "stat", "lstat", "exists", "access"]) {
    const read = (file, options) => {
      if (name === "glob") note(options?.cwd ?? process.cwd(), true);
      else if (name === "cp") note(file, true, true);
      else note(file, options?.recursive);
    };
    observe(fs, name, read);
    observe(fs, name + "Sync", read);
    observe(fs.promises, name, read);
  }
  const command = (file, args) => {
    for (const arg of [file, ...(Array.isArray(args) ? args : [])]) {
      if (typeof arg === "string" && path.isAbsolute(arg)) note(arg);
    }
  };
  observe(childProcess.ChildProcess.prototype, "spawn", options => command(options?.file, options?.args));
  observe(childProcess, "spawnSync", command);
  observe(childProcess, "execFileSync", command);
  syncBuiltinESMExports();
  process.once("exit", () => {
    const ms = owner ? null : Number((process.hrtime.bigint() - started) / 1000000n);
    write(path.join(dir, process.pid + "-" + threadId + ".json"), JSON.stringify({ test, inputs, ms }));
  });
}

if (process.env.ORBIT_TEST_RUN) record(JSON.parse(process.env.ORBIT_TEST_RUN));
