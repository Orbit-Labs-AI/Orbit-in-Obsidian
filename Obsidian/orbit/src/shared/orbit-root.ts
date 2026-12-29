export const orbitRoot = "Orbit-Ob", legacyOrbitRoot = "Orbit";
export const orbitFolder = orbitRoot + "/", legacyOrbitFolder = legacyOrbitRoot + "/";
export const logRoot = orbitFolder + "log", logFolder = logRoot + "/";
export const privateFolder = orbitFolder + "private/", legacyPrivateFolder = legacyOrbitFolder + "private/";
export const privateFolders = [privateFolder, legacyPrivateFolder] as const;
export const readmePath = orbitFolder + "README.md", taskPage = orbitFolder + "Tasks.md";

const roots = [orbitRoot, legacyOrbitRoot].map(name => name.toLowerCase());
const privatePaths = privateFolders.map(folder => folder.toLowerCase());

export function isOrbitRoot(name: string): boolean {
  return roots.includes(name.toLowerCase());
}

export function isPrivateVaultPath(path: string): boolean {
  const clean = path.replaceAll("\\", "/").toLowerCase() + "/";
  return privatePaths.some(folder => clean.startsWith(folder));
}

export function mentionsPrivateFolder(text: string): boolean {
  const clean = text.replaceAll("\\", "/").toLowerCase();
  return privatePaths.some(folder => clean.includes(folder));
}
