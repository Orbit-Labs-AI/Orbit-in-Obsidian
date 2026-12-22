import { createObsidian } from "../obsidian.mjs";
import { contract, identityCases, syncCases, notifyCases, journalCases, capabilityCases } from "../contracts/index.mjs";
import { createIdentityFake, createSyncFake, createNotifyFake, createJournalFake, createCapabilitiesFake } from "../fakes/index.mjs";

function fixture(t) {
  const host = createObsidian();
  t.after(() => host.dispose());
  return host;
}

const plugin = folder => async t => {
  const host = fixture(t);
  const provider = await host.clock.until(host.load(folder));
  return provider.api;
};

contract("Identity", identityCases, { provider: plugin("orbit-identity"), fake: () => createIdentityFake() });
contract("Sync", syncCases, { provider: plugin("orbit-sync"), fake: () => createSyncFake() });
contract("Notify", notifyCases, { provider: plugin("orbit-notify"), fake: () => createNotifyFake() });
contract("capabilities", capabilityCases, {
  provider(t) {
    const host = fixture(t);
    const { orbitOf, registerCapabilities } = host.sandbox().source("orbit-core/runtime/capabilities.js");
    return { orbit: orbitOf(host.app), register: options => registerCapabilities(host.app, options) };
  },
  fake: () => createCapabilitiesFake(),
});
contract("journal", journalCases, {
  provider(t) {
    const host = createObsidian();
    const { Journal } = host.sandbox().source("orbit-core/collab/journal.js");
    const journal = new Journal({ adapter: host.vault.adapter, actor: () => "alice", checkIgnore: async () => false });
    t.after(async () => { await journal.dispose(); await host.dispose(); });
    return journal;
  },
  fake: () => createJournalFake({ actor: "alice" }),
});
