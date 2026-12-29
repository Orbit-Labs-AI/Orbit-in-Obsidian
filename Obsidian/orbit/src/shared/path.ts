export function vaultPathInput(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

export function normalizeVaultPath(path: string): string {
  const input = vaultPathInput(path);
  return input.includes("//") ? input.replace(/\/{2,}/g, "/") : input;
}

export function withoutMarkdownExtension(path: string): string {
  return path.replace(/\.md$/i, "");
}

export function noteTitle(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return withoutMarkdownExtension(path.slice(slash + 1));
}

const IGNORED_NAME_MARKS = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu;
const WINDOWS_FORBIDDEN_NAME = /[\\/:*?"<>|\p{Cc}]/gu;
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\s*\.|$)/i;

export function portableFileName(name: string, fallback = "export", maxLength = 160): string {
  const clean = (raw: string) => raw
    .normalize("NFC")
    .replace(IGNORED_NAME_MARKS, "")
    .replace(WINDOWS_FORBIDDEN_NAME, "_")
    .replace(/^[.\s]+|[.\s]+$/gu, "");
  const safeFallback = clean(fallback) || "export";
  let result = clean(String(name ?? ""));
  if (!result) result = safeFallback;
  if (result.length > maxLength) {
    result = result.slice(0, maxLength).replace(/^[.\s]+|[.\s]+$/gu, "") || safeFallback;
  }
  if (WINDOWS_RESERVED_STEM.test(result)) {
    result = ("_" + result).slice(0, maxLength).replace(/[.\s]+$/gu, "") || safeFallback;
  }
  return result;
}

export function foldVaultPathKey(path: string): string {
  return normalizeVaultPath(path)
    .split("/")
    .map(part => part.normalize("NFC").replace(IGNORED_NAME_MARKS, "").toLowerCase().replace(/[. ]+$/u, ""))
    .join("/");
}
