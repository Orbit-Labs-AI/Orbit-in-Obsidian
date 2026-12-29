import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { stop, updateRemark, type OldPlace } from "../../../src/contracts/transfer.ts";
import { modules } from "../../../src/modules/index.ts";
import { oldPlaces, placesOf } from "../../../src/modules/transfer/places.ts";

const kit: { listAvailableStores(): string[]; readStore(name: string): { files: Map<string, Buffer>; localStorage: Record<string, unknown>; secretStorage: Record<string, string> } } =
  await import(new URL("../../../../orbit-testkit/old-stores/index.mjs", import.meta.url).href);

/** Names that the sources of dev.23 and Personal write and that no synthetic store holds. */
const inSourcesOnly: readonly (readonly [OldPlace["in"], string])[] = [
  ["vault", "Collaboration/team/folders/bob.json"], ["vault", "Collaboration/log/staging/x.json"], ["vault", "Collaboration/records/tasks.base"], ["vault", "Collaboration/state/index/bob.json"],
  ["vault", "Collaboration/state/accounts/bob/identity--x.json"], ["vault", "Collaboration/state/accounts/bob/workspace--x.json"], ["vault", ".orbit-collab/events/x.json"],
  ["vault", "Tools/obsidian/plugins/orbit-board.json"], ["vault", "Tools/obsidian/collaboration-plugins.json"], ["vault", "Tools/obsidian/team-plugins.json"], ["vault", "Tools/obsidian/allowed_signers"],
  ["plugins", "orbit-notify/delivery/x/cursors.json"], ["plugins", "orbit-notify/stats-cache/days-v1.json"], ["plugins", "orbit-notify/activity/x/log.jsonl"], ["plugins", "orbit-notify/activity/x/snapshot.json"],
  ["plugins", "orbit-notify/activity/x/stats/days.json"], ["plugins", "orbit-comments/snapshots/comment-locations.x.json"], ["plugins", "orbit-tweet-card/cache.json"], ["plugins", "orbit-personal/properties/last-run.json"], ["plugins", "orbit-split-explorer/pending-drop-x.jsonl"],
  ["plugins", "orbit-board/data.unreadable-1a2b.json"], ["plugins", "orbit-board/main.js"], ["plugins", "obsidian-git/data.json"],
  ["git", "kept/2026-09-15T10-00-00Z/Docs/a.md"], ["git", "held-aside/x"], ["git", "held-conflicts/x.json"], ["git", "pull.json"], ["git", "emptied.json"], ["git", "commit-token"], ["git", "index-lock"], ["git", "remote-tip"],
  ["git", "protection-last.json"], ["git", "access-last.json"], ["git", "diagnostics/2026-09-15.jsonl"],
  ["storage", "orbit-comments-unsent:bob"], ["storage", "orbit-comments-drafts:orbit-decisions"], ["storage", "orbit-projects:bob:orbit/handbook#12"], ["storage", "orbit-projects-outbox:bob:orbit/handbook#12"],
  ["storage", "orbit-projects:apiBase"], ["storage", "orbit-projects:device:bob"], ["storage", "orbit-projects-view:bob"], ["storage", "orbit-tweet-card-offline"], ["storage", "orbit-cards-offline"], ["storage", "obsidian-git:gitPath"],
  ["storage", "orbit-text-width"], ["storage", "orbit-identity-text-width"], ["storage", "orbit-board-view:bob"], ["storage", "orbit-sidebar-tabs"], ["storage", "orbit-comments-show-resolved"], ["storage", "orbit-personal-comments-show-resolved"],
  ["storage", "orbit-changes-seen"], ["storage", "orbit-guide"], ["storage", "orbit-guide-progress"], ["storage", "orbit-notify-device"], ["storage", "orbit-personal-history-device"], ["storage", "orbit-comments-anchor-follow"],
  ["storage", "orbit-decisions-homes"], ["storage", "orbit-notify-releases"], ["storage", "orbit-view-snapshot"], ["storage", "orbit-identity-access"], ["storage", "orbit-identity-protection"], ["storage", "orbit-sync-choice:x"],
  ["storage", "split-explorer-scope"], ["storage", "split-explorer-reveals"], ["storage", "split-explorer-unified"], ["storage", "split-explorer-off"],
];

/** Readers that are still to be built, each in its piece of library/core/design/transfer.md. Whoever declares one takes it off this list. */
const toBuild = new Set([
  "decision.old", "review.old", "board.old-views", "graph.old", "identity.old", "access.old", "guard.old", "message.old", "inbox.take-over",
  "activity.old", "activity.take-over", "metrics.old", "document.old", "lifecycle.old", "forge.old", "sync.old-conflicts", "split.take-over", "card.take-over", "property.take-over", "forge", "split",
  "transfer.start", "transfer.retry", "transfer.list-devices", "transfer.set-device",
]);

function namesOf(store: ReturnType<typeof kit.readStore>): [OldPlace["in"], string][] {
  const names: [OldPlace["in"], string][] = [];
  for (const [path, body] of store.files) {
    const plugin = /^\.obsidian\/plugins\/(.+)$/.exec(path), git = /^\.git\/orbit-sync\/(.+)$/.exec(path);
    if (plugin) names.push(["plugins", plugin[1]!]);
    else if (git) names.push(["git", git[1]!]);
    else if (/^Collaboration\/log\/(?:packs\/)?events\/(?!.+\.index\.json$)/.test(path)) {
      let body_: unknown;
      try { body_ = JSON.parse(body.toString("utf8")); } catch { continue; }
      for (const one of (body_ as { events?: unknown[] }).events ?? [body_]) if ((one as { entity?: unknown })?.entity) names.push(["event", String((one as { entity: string }).entity)]);
    } else if (/^(?:Collaboration|Orbit|Tools\/obsidian|\.[^/]+)(?:\/|$)|(?:任务与待办|已完成任务 \d{4} Q\d)\.md$|orbit-member-folder\.json$|清单\.json$/.test(path)) names.push(["vault", path]);
  }
  for (const key of Object.keys(store.localStorage)) names.push(["storage", key]);
  for (const key of Object.keys(store.secretStorage)) names.push(["secret", key]);
  return names;
}

const inStores = kit.listAvailableStores().flatMap(name => namesOf(kit.readStore(name)).map(([where, thing]) => ({ name, where, thing })));

test("agents can pause a transfer and settle a device remark without changing the old records", { tags: ["transfer.import-records", "transfer.quarantine-unreadable-note"] }, () => {
  deepStrictEqual([stop.agent, updateRemark.agent], ["may", "may"]);
  deepStrictEqual(updateRemark.writes.map(rule => [rule.place, rule.fields]), [["device", ["settled"]]]);
});

test("whatever an old build has kept is taken over by somebody or stays for a reason", { tags: ["transfer.import-records"] }, () => {
  const all = [...inStores, ...inSourcesOnly.map(([where, thing]) => ({ name: "sources", where, thing }))];
  deepStrictEqual([...new Set(all.filter(({ where, thing }) => !placesOf(where, thing).length).map(({ name, where, thing }) => `${name}: ${where} ${thing}`))], []);
  deepStrictEqual(oldPlaces.filter(place => !all.some(({ where, thing }) => placesOf(where, thing).includes(place))).map(place => place.id), [], "a line that fits nothing");
  deepStrictEqual(oldPlaces.map(place => place.id).filter((id, at, ids) => ids.indexOf(id) !== at), []);
});

test("each reader on the list is declared, or stands among those to build", { tags: ["transfer.import-records"] }, () => {
  const declared = new Set(modules.flatMap(({ of }) => [of.id, ...Object.values(of.operations ?? {}).map(one => one.id), ...(of.gives ?? []).map(one => one.id)]));
  const named = new Set(oldPlaces.flatMap(place => place.by ?? []));
  deepStrictEqual([...named].filter(id => !declared.has(id) && !toBuild.has(id)), []);
  deepStrictEqual([...toBuild].filter(id => !named.has(id) || declared.has(id)), [], "built, or no longer needed: take it off");
});
