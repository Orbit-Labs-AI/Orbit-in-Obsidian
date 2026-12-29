export const defaultBase = "https://api.github.com";

export function normalizeBase(value: string): string | undefined {
  value = value.trim();
  if (value.length > 200 || !/^https:\/\/[^\s\\/?#@]+(?:\/[a-z0-9._~-]*)*$/i.test(value) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/.test(value) || value.includes("%") || !URL.canParse(value)) return;
  const url = new URL(value);
  const normalized = url.origin + url.pathname.replace(/\/+$/, "");
  if (normalized.length <= 200 && !url.username && !url.password) return normalized;
}

export const hostOf = (base: string) => base === defaultBase ? "github.com" : new URL(base).host;
export const graphOf = (base: string) => base.replace(/\/api\/v3$/i, "/api") + "/graphql";
