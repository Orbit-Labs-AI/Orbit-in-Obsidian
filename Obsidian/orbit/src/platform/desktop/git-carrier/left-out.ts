import { pathPrivacy } from "../../../contracts/guard.ts";
import type { LeftOut } from "../../../contracts/sync.ts";

export const most = 50 * 1024 * 1024;

const same = (name: string) => name.normalize("NFC").toLowerCase();

export function neverMoves(path: string): LeftOut | null {
  const names = path.split("/");
  if (names.some(name => name.startsWith("."))) return "hidden";
  if (process.platform === "darwin" && path !== path.normalize("NFC")) return "name";
  return null;
}

export const isPrivate = (path: string): boolean => pathPrivacy(path, { folder: "", ignored: false }) === "private";

export const isNote = (path: string): boolean => /\.(?:md|canvas)$/i.test(path);

export const isOld = (path: string): boolean => same(path.split("/", 1)[0]!) === "collaboration";
