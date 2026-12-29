/** What people call a file of the vault, as Obsidian writes it: a note without its ending, anything else with it. */
export function noteNameOf(path: string): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  return file.toLowerCase().endsWith(".md") ? file.slice(0, -3) : file;
}
