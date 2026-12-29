export const foldPath = (value: string) => value.normalize("NFC").toLowerCase();

export function closedBy(folders: readonly string[]) {
  const excluded = new Set(folders.map(folder => foldPath(folder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))).filter(Boolean));
  return (path: string) => {
    let prefix = "";
    for (const part of foldPath(path).split(/[\\/]/)) {
      if (!part || part[0] === ".") return true;
      prefix = prefix ? prefix + "/" + part : part;
      if (excluded.has(prefix)) return true;
    }
    return false;
  };
}
