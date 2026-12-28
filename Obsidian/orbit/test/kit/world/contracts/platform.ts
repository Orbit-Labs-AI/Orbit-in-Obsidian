import { service } from "../../../../src/kernel/index.ts";

export interface Net { text(url: string, signal: AbortSignal): Promise<string> }
export const net = service<Net>("net");

export interface Notes {
  read(path: string): Promise<string | undefined>;
  review(path: string, current: string, proposed: string): Promise<boolean>;
  replace(path: string, seen: string | undefined, text: string): Promise<boolean>;
  watch(path: string, look: () => void, signal: AbortSignal): void;
}
export const notes = service<Notes>("notes");
