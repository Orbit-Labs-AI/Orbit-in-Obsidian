import type { Act, Seal } from "./act.ts";
import type { Words } from "./schema.ts";

export interface Disk {
  readonly keeps?: "app" | "power";
  list(folder: string): Promise<string[]>;
  logs?(): Promise<string[]>;
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string): Promise<void>;
  writeWhole?(path: string, text: string): Promise<void>;
  flush(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  watch(look: (path?: string) => void, signal: AbortSignal): void;
}

export interface Clock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  woke(run: () => void, signal: AbortSignal): void;
  frame(): Promise<void>;
  idle(): Promise<void>;
}

export interface Keys {
  readonly id: string;
  sign(text: string): Promise<string>;
  check(text: string, seal: Seal & { readonly sig: string }, act: Act): Promise<boolean>;
}

export interface Carrier {
  readonly kind?: "git" | "obsidian-sync" | "folder" | "none";
  readonly most: number;
  carries(path: string, bytes: number): { yes: true } | { yes: false; why: string; says: Words };
  arrived(piece: { path: string; bytes: number; sum: string }): "yes" | "not-yet" | "never";
  nudge(): void;
}

export interface Host {
  readonly person?: { readonly id: string; readonly name: string };
  readonly device?: { readonly id: string; renew?(why: "copied"): Promise<void> };
  readonly disk: Disk;
  readonly local: Disk;
  readonly clock: Clock;
  random(length: number): string;
  hash(text: string): Promise<string>;
  readonly keys?: Keys;
  readonly carrier?: Carrier;
  readonly privacy?: {
    readonly git?: () => Promise<"excluded" | "tracked" | "history" | "missing">;
    readonly includeInBackup?: boolean;
    readonly sharedSync?: boolean;
    readonly tell?: (message: Words) => void;
  };
}

let nextPart = 0;

export async function writeWhole(disk: Disk, path: string, text: string): Promise<void> {
  if (disk.writeWhole) return disk.writeWhole(path, text);
  const cut = path.lastIndexOf("/") + 1, folder = path.slice(0, Math.max(0, cut - 1)), part = `${path.slice(0, cut)}.${path.slice(cut)}.${++nextPart}.part`;
  await disk.write(part, text);
  await disk.flush(part);
  await disk.rename(part, path);
  await disk.flush(folder);
}
