import { AsyncLocalStorage } from "node:async_hooks";
import { registerHooks } from "node:module";
import { DISK_OPERATIONS } from "../../../orbit-testkit/disk.mjs";

const files = new AsyncLocalStorage();
const operation = name => (...args) => files.getStore()[name](...args);

export const { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } =
  Object.fromEntries(DISK_OPERATIONS.map(name => [name, operation(name)]));

export async function loadInstaller() {
  const entry = new URL("../../build/install-lib.mjs?test-disk", import.meta.url).href;
  const hook = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === entry && name === "node:fs/promises") return { url: import.meta.url, shortCircuit: true };
      return next(name, context);
    },
  });
  try {
    const { installPlugins } = await import(entry);
    return (disk, options) => files.run(disk.fs.promises, installPlugins, options);
  } finally {
    hook.deregister();
  }
}
