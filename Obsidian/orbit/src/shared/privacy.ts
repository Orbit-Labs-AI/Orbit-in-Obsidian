import type { FileKey, FileRegister } from "../contracts/document.ts";

export async function readSharedFile(
  vault: { get(path: string): { readonly path: string; readonly folder: boolean } | undefined; read(path: string): Promise<string> },
  path: string,
  isPrivate: (path: string) => boolean,
): Promise<string | null> {
  if (isPrivate(path)) return null;
  const info = vault.get(path);
  if (!info || info.folder || isPrivate(info.path)) return null;
  const text = await vault.read(info.path);
  return isPrivate(info.path) ? null : text;
}

export type TargetPrivacy = ReturnType<FileRegister["privacy"]>;

export interface TargetWorkspace {
  readonly kind: "solo" | "team";
}

export function scopeOfKey(scope: TargetPrivacy, row: { readonly gone: boolean; readonly $: { readonly private: boolean } } | undefined): TargetPrivacy {
  return row && !row.gone && row.$.private === (scope === "private") ? scope : "unknown";
}

export function classifyTarget(
  workspace: TargetWorkspace | undefined,
  register: Pick<FileRegister, "about" | "privacy"> | undefined,
  target: string,
  record?: (target: string) => { readonly $: { readonly private: boolean } } | undefined,
  eye?: Parameters<FileRegister["about"]>[1],
): TargetPrivacy {
  if (!workspace) return "unknown";
  if (target.startsWith("file:")) {
    if (!register || !eye) return "unknown";
    const info = register.about(target as FileKey, eye);
    return info.is === "here" && info.path ? register.privacy(info.path, eye) : "unknown";
  }
  const colon = target.indexOf(":");
  if (colon <= 0 || colon === target.length - 1) return "unknown";
  const row = record?.(target);
  if (!row) return "unknown";
  return row.$.private ? "private" : "shared";
}
