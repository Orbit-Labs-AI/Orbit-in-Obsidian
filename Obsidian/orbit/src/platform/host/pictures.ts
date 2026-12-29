import type { LastPicture, LastPictures } from "../../contracts/ui.ts";
import type { Local } from "./local.ts";

const PREFIX = "picture/";

function validPicture(expectedOf: string, raw: unknown): LastPicture | null {
  if (typeof raw !== "object" || raw === null) return null;
  const pic = raw as Record<string, unknown>;
  if (pic["of"] !== expectedOf) return null;
  if (typeof pic["at"] !== "number" || !Number.isFinite(pic["at"])) return null;
  if (typeof pic["width"] !== "number" || !Number.isFinite(pic["width"]) || pic["width"] < 0) return null;
  if (typeof pic["markup"] !== "string") return null;
  const under = pic["under"];
  if (typeof under !== "object" || under === null) return null;
  const ctx = under as Record<string, unknown>;
  if (typeof ctx["build"] !== "string" || typeof ctx["workspace"] !== "string") return null;
  if (ctx["language"] !== "zh" && ctx["language"] !== "en") return null;
  return {
    of: expectedOf,
    at: pic["at"],
    width: pic["width"],
    markup: pic["markup"],
    under: { build: ctx["build"], workspace: ctx["workspace"], language: ctx["language"] },
  };
}

export function createLastPictures(local: Local): LastPictures {
  return {
    async read(of) {
      try {
        const found = await local.read([PREFIX + of]);
        return validPicture(of, found.get(PREFIX + of));
      } catch {
        return null;
      }
    },
    async write(picture) {
      try {
        await local.write(new Map([[PREFIX + picture.of, picture]]));
      } catch {}
    },
    async forget(of) {
      try {
        await local.write(new Map(), [PREFIX + of]);
      } catch {}
    },
    async keepOnly(of) {
      try {
        const keep = new Set(of);
        const keys = await local.keys(PREFIX);
        const drop = keys.filter(key => !keep.has(key.slice(PREFIX.length)));
        if (drop.length) await local.write(new Map(), drop);
      } catch {}
    },
  };
}
