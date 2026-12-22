import assert from "node:assert/strict";
import { createNetwork } from "../../orbit-testkit/network.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export const ID = "orbit-tweet-card";
export const MANIFEST = { id: ID, name: "Orbit Cards", version: "0.0.5", dir: `.obsidian/plugins/${ID}` };
export const CACHE_PATH = `${MANIFEST.dir}/cache.json`;
export const DATA_PATH = `${MANIFEST.dir}/data.json`;

export function cards(t, { addresses, data, files, plugins, ...options } = {}) {
  const network = createNetwork({ addresses, clock: options.clock });
  const host = createObsidian({
    ...options, network,
    files: data ? { ...files, [DATA_PATH]: JSON.stringify(data) } : files,
  });
  Object.assign(host.app.plugins.plugins, plugins);
  const sandbox = host.sandbox();
  t.after(async () => {
    const plugin = host.app.plugins.plugins[ID];
    if (plugin) {
      await host.unload(ID);
      await plugin.writeChain;
    }
    await host.vault.adapter.queue(() => {});
    await host.dispose();
    assert.equal(network.pending(), 0, "no requests left in flight");
    host.clock.assertIdle();
  });
  const source = name => sandbox.source(`tweet-card/src/${name}.js`);
  const loadCards = () => host.load({ ...MANIFEST, Plugin: source("plugin") });
  return Object.assign(host, { network, source, loadCards });
}

export async function startCards(t, options) {
  const host = cards(t, options);
  await host.vault.load();
  const plugin = await host.loadCards();
  await plugin.ready;
  return Object.assign(host, { plugin });
}
