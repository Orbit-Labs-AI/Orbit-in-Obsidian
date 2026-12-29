import { act, type Step } from "../../contracts/detail.ts";
import { devices, known, openIdentity, trustDevice, unlinkRecords, type DeviceRow, type Source } from "../../contracts/identity.ts";
import { inboxModule, ring, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { Context, Eye, Key, Revision } from "../../kernel/index.ts";
import { fill, type Words } from "../../ui/index.ts";
import { deviceLabel, W } from "./words.ts";

const named = ([zh, en]: Words) => ({ zh, en });
const PREFIX = "device:";
const keyOf = (source: Source): Key<"device"> => `${PREFIX}${source}`;
const sourceOf = (item: Key): Source => (item.startsWith(PREFIX) ? item.slice(PREFIX.length) : item) as Source;

export function waitingForDevices(
  context: Context,
  listNow: (look: Eye) => Promise<readonly DeviceRow[]>,
): WaitingSource {
  const latest = new Map<Source, DeviceRow>();
  return {
    async read(look: Eye) {
      const rows = await listNow(look);
      latest.clear();
      const entries: Found[] = [];
      for (const row of rows) {
        if (row.former || (row.is !== "waiting" && row.is !== "stopped")) continue;
        latest.set(row.source, row);
        const name = deviceLabel(row.name);
        entries.push({
          entry: `identity/device/${row.source}`,
          item: keyOf(row.source),
          kind: "settle",
          round: `${row.is}:${row.code ?? ""}:${row.stoppedBy.join(",")}`,
          title: context.say(named(fill(row.is === "stopped" ? W.inboxStoppedTitle : W.statusWaitingOne, { device: name }))),
          line: row.code ? context.say(named(fill(W.inboxCode, { code: row.code }))) : null,
          where: context.say(named(W.title)),
          since: row.lastSeen,
          due: null,
          from: null,
          revision: null,
          private: true,
        });
      }
      return { entries };
    },
    opens(one) {
      return act(openIdentity, { source: sourceOf(one.item) }, []);
    },
    steps(one, stay): readonly Step[] {
      const row = latest.get(sourceOf(one.item));
      if (!row) return [];
      const revision = stay.get(devices, row.source)?.$.revision ?? stay.get(known, row.source)?.$.revision ?? ("" as Revision);
      const item = { key: keyOf(row.source), title: one.title, revision };
      if (row.is === "stopped") {
        return [{
          id: "still-mine",
          icon: "check",
          name: named(W.stillMine),
          after: named(W.inboxConfirmed),
          item,
          act: () => act(trustDevice, { key: row.source, seen: [...row.stoppedBy] }, []),
        }];
      }
      return [
        {
          id: "mine",
          icon: "check",
          name: named(W.itsMine),
          after: named(W.inboxConfirmed),
          item,
          act: () => act(trustDevice, { key: row.source, seen: [...row.stoppedBy] }, []),
        },
        {
          id: "not-mine",
          icon: "x",
          name: named(W.notMine),
          after: named(W.inboxNotMine),
          item,
          act: () => act(unlinkRecords, { source: row.source }, []),
        },
      ];
    },
  };
}

export function wakeInbox(context: Context) {
  if (!context.isOn(inboxModule)) return;
  context.work.once("refresh-inbox", "soon", async caller => {
    await caller.call(ring, { at: new Date(context.now()).toISOString() });
  });
}
