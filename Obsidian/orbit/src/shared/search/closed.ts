export const foldPath = (value: string) => value.normalize("NFC").toLowerCase();

export function folderNames(folders: readonly string[]) {
  return new Set(folders.map(folder => foldPath(folder).split(/[\\/]/).filter(part => part && part !== ".").join("/")).filter(Boolean));
}

export function closedBy(folders: readonly string[]) {
  const excluded = folderNames(folders);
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
