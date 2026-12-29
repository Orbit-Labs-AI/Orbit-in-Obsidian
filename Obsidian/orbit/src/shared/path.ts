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
