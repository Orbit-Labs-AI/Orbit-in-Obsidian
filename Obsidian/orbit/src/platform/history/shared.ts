import type { SourceList, SourceState, VersionText } from "../../contracts/history.ts";

const MAX_BYTES = 1_048_576;

export function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

export function decodeBytes(bytes: Uint8Array): VersionText {
  if (bytes.byteLength > MAX_BYTES) return { is: "too-large" };
  if (bytes.includes(0)) return { is: "unreadable" };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { is: "unreadable" };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, "\n");
  if (text.length > MAX_BYTES) return { is: "too-large" };
  return { is: "text", text };
}

export function emptyList(state: SourceState, mark: string | null = null): SourceList {
  return { state, versions: [], next: null, mark };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

export function enabledPlugin(app: unknown, id: "sync" | "file-recovery"): Record<string, unknown> | undefined {
  const plugins = asRecord(asRecord(app)?.["internalPlugins"]);
  if (!plugins) return;
  if (typeof plugins["getEnabledPluginById"] === "function") {
    try {
      const instance = asRecord(plugins["getEnabledPluginById"](id));
      if (instance) return instance;
    } catch {
      return enabledInstance(plugins, id);
    }
  }
  return enabledInstance(plugins, id);
}

function enabledInstance(plugins: Record<string, unknown>, id: string) {
  const entry = asRecord(asRecord(plugins["plugins"])?.[id]);
  return entry?.["enabled"] === true ? asRecord(entry["instance"]) : undefined;
}
