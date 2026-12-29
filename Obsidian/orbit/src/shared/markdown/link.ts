import type { FileKey, Place } from "./place.ts"

const BLOCK = "obsidian://orbit?block="
const encodePart = (sign: string) => (sign === "(" || sign === ")" || sign === "'" ? `%${sign.charCodeAt(0).toString(16).toUpperCase()}` : encodeURIComponent(sign))
/** Only what a Markdown link or an address can't hold is escaped, so that the link stays short and readable. */
export const linkTo = (place: Place): string => BLOCK + place.replace(/[^\w:/.~*!^@-]/g, encodePart)

/** Our own link, or one that Obsidian writes: [[Note#^id]]; a heading is found by its words. Broken addresses return null. */
export function fromLink(link: string, file: (path: string) => FileKey | null): { readonly place: Place; readonly heading?: string } | null {
  if (link.startsWith(BLOCK)) {
    let place: string
    try { place = decodeURIComponent(link.slice(BLOCK.length).split("&")[0]!) } catch { return null }
    return /^file:\w+(?:\/.+)?$/.test(place) ? { place: place as Place } : null
  }
  const found = /^\[\[([^#|\]]+)(?:#(?:\^([\w-]+)|([^|\]]+)))?(?:\|[^\]]*)?\]\]$/.exec(link), key = found && file(found[1]!.trim())
  if (!key) return null
  return { place: (found[2] ? `${key}/^${found[2]}` : key) as string as Place, ...(found[3] && { heading: found[3].trim() }) }
}
