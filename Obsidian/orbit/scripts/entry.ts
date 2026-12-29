import { existsSync, realpathSync } from "node:fs";

export function isEntryPoint(meta: { readonly main?: boolean; readonly filename: string }, entry = process.argv[1]): boolean {
  return meta.main ?? (!!entry && existsSync(entry) && realpathSync(entry) === realpathSync(meta.filename));
}
