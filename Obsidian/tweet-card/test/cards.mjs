import assert from "node:assert/strict";
import { createNetwork } from "../../orbit-testkit/network.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export function cards(t, { addresses, ...options } = {}) {
  const network = createNetwork({ addresses, clock: options.clock });
  const host = createObsidian({ ...options, network });
  const sandbox = host.sandbox();
  t.after(async () => {
    await host.dispose();
    assert.equal(network.pending(), 0, "no requests left in flight");
    host.clock.assertIdle();
  });
  return Object.assign(host, { network, source: name => sandbox.source(`tweet-card/src/${name}.js`) });
}
