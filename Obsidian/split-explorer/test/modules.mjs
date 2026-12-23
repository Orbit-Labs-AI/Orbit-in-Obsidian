import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createVault, normalizePath } from "../../orbit-testkit/vault.mjs";

const places = [["core", "orbit-core/split-explorer/"], ["team", "split-explorer/src/collab/"]];

export function loadModules({ locale = "en", vault = createVault(createMemoryDisk()) } = {}) {
  const { source } = loader.createSandbox({ ...vault.classes, normalizePath, moment: { locale: () => locale } });
  return { source, ...Object.fromEntries(places.map(([name, folder]) => [name, file => source(folder + file + ".js")])) };
}

export async function vaultWith(t, paths, options) {
  const vault = createVault(createMemoryDisk(Object.fromEntries(paths.map(path => [path, ""])), options));
  t.after(() => vault.adapter.unwatch());
  await vault.load();
  return vault;
}
