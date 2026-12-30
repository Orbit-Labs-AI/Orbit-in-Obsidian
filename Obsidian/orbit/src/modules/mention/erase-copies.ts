import { mentionLinks, type MentionLink } from "../../contracts/mention-links.ts";
import { scrubMentionLinks } from "../../contracts/mention.ts";
import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

function targetKeys(targets: readonly EraseRecordTarget[]): Set<string> {
  const keys = new Set<string>();
  for (const target of targets) if (target.id) keys.add(target.id);
  return keys;
}

function matches(row: MentionLink, keys: ReadonlySet<string>): boolean {
  return (!!row.task && keys.has(row.task)) || (!!row.anchor && keys.has(row.anchor));
}

export function createMentionEraseCopy(context: Context): EraseCopyScrubber {
  const rowsFor = (keys: ReadonlySet<string>) => [...context.all(mentionLinks)].filter(row => row.person === context.me && matches(row, keys));
  return {
    count(targets) {
      const keys = targetKeys(targets);
      return keys.size ? rowsFor(keys).length : 0;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const keys = targetKeys(targets);
      if (!keys.size) return { scrubbed: 0 };
      let scrubbed = 0;
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const rows = rowsFor(keys);
        if (!rows.length) return { scrubbed };
        try {
          const done = await context.work.run({ lane: "now" }, caller => caller.call(
            scrubMentionLinks,
            { links: rows.map(row => row.link) },
            { expect: rows.map(row => row.$.revision) },
          ));
          scrubbed += done.out.scrubbed;
          return { scrubbed };
        } catch (error) {
          if (!(error instanceof Refusal) || (error.code !== "changed" && error.code !== "stale") || tries === 2) throw error;
        }
      }
      return { scrubbed };
    },
  };
}
