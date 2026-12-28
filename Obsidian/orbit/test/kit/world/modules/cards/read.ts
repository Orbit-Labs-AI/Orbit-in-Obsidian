const decode = (text: string): string => text.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", "\"").replaceAll("&#39;", "'");

export function read(page: string, url: string): { title: string; site?: string; about?: string; image?: string } {
  const meta = new Map<string, string>();
  for (const [tag] of page.matchAll(/<meta\b[^>]{0,4000}>/gi)) {
    const name = /\b(?:property|name)=["']([^"']{1,100})["']/i.exec(tag)?.[1], content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (name && content) meta.set(name.toLowerCase(), decode(content[1] ?? content[2] ?? ""));
  }
  const pick = (max: number, ...names: string[]): string | undefined => names.map(name => meta.get(name)?.trim()).find(Boolean)?.slice(0, max);
  const site = pick(200, "og:site_name"), about = pick(2000, "og:description", "description"), image = pick(2000, "og:image");
  const title = pick(500, "og:title") ?? decode(/<title[^>]*>([^<]*)/i.exec(page)?.[1] ?? "").trim().slice(0, 500);
  return { title: title || new URL(url).hostname, ...(site ? { site } : {}), ...(about ? { about } : {}), ...(image ? { image } : {}) };
}
