import { act } from "../../contracts/detail.ts";
import { openIdentity } from "../../contracts/identity.ts";
import { inboxModule, ring, type WaitingSource } from "../../contracts/inbox.ts";
import type { HeldWhy, Transport } from "../../contracts/sync.ts";
import type { Context, Revision, Speaker } from "../../kernel/index.ts";

const delay = 10 * 60_000;
const open = () => act(openIdentity, {}, []);

export function pendingCount(held: Iterable<readonly [string, HeldWhy]>) {
  let count = 0;
  for (const [, why] of held) if (why === "rights-pending") count++;
  return count;
}

export function rulesWaiting(context: Context) {
  let count = 0, since = 0;
  const wake = async (caller: Speaker) => {
    if (context.isOn(inboxModule)) await caller.call(ring, { at: new Date(context.now()).toISOString() });
  };
  function update(road: Transport) {
    if (context.workspace.kind !== "team") return;
    const next = pendingCount(road.held());
    if (count === next) return;
    if (!count) {
      since = context.now();
      context.work.at(new Date(since + delay).toISOString(), "rules-waiting", wake);
    } else if (context.now() >= since + delay) {
      context.work.once("rules-refresh", "now", wake);
    } else if (!next) context.work.forget("rules-waiting");
    count = next;
  }
  const source: WaitingSource = {
    read() {
      if (!count || context.now() < since + delay) return { entries: [] };
      const began = new Date(since).toISOString();
      return { entries: [{
        entry: "sync/rules", item: "sync:rules", kind: "message", round: began, since: began,
        title: context.say({
          en: `${count === 1 ? "One arriving change is" : count + " arriving changes are"} still waiting because this device can't confirm the team maintainer list.`,
          zh: `${count} 处到达的修改仍在等待，因为这台设备无法确认团队的维护者名单。`,
        }),
        line: context.say({ en: "Check the list, or ask a maintainer to confirm this device.", zh: "请核对名单，或请一位维护者确认这台设备。" }),
        where: null, from: null, due: null, revision: null, private: true,
      }] };
    },
    opens: open,
    steps: one => [{
      id: "identity", icon: "users", name: openIdentity.name, after: openIdentity.name,
      item: { key: one.item, title: one.title, revision: one.round as Revision }, act: open,
    }],
  };
  return { update, source };
}
