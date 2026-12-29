export const SYNC_METHODS = ["obsidian-sync", "git", "both", "none"] as const;
export type DeviceSyncMethod = (typeof SYNC_METHODS)[number];

export interface DeviceSyncChoice {
  readonly method: DeviceSyncMethod;
  readonly branch?: string;
  readonly gitBinary?: string;
  readonly fetchSeconds?: number;
  readonly letObsidianGit?: boolean;
  readonly obsidianGit?: Readonly<Record<string, unknown>>;
}

export interface DeviceSyncDisk {
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string): Promise<void>;
  writeWhole?(path: string, text: string): Promise<void>;
  flush(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

export class DeviceSyncChoiceError extends Error {
  readonly damaged: boolean;
  constructor(message: string, damaged: boolean, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "DeviceSyncChoiceError";
    this.damaged = damaged;
  }
}

export const DEVICE_SYNC_CHOICE_FILE = "device-sync-choice.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  return "{" + Object.keys(value as Record<string, unknown>).sort()
    .filter(key => (value as Record<string, unknown>)[key] !== undefined)
    .map(key => JSON.stringify(key) + ":" + stableJson((value as Record<string, unknown>)[key])).join(",") + "}";
}

function checksum(text: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function validateChoice(raw: unknown): DeviceSyncChoice {
  if (!isRecord(raw)) throw new DeviceSyncChoiceError("Orbit could not read the device sync choice and left it unchanged.", true);
  if (typeof raw.method !== "string" || !(SYNC_METHODS as readonly string[]).includes(raw.method)) {
    throw new DeviceSyncChoiceError("Orbit could not read the device sync choice and left it unchanged.", true);
  }
  if ("branch" in raw && raw.branch !== undefined && typeof raw.branch !== "string") {
    throw new DeviceSyncChoiceError("Invalid branch in device sync choice.", true);
  }
  if ("gitBinary" in raw && raw.gitBinary !== undefined && typeof raw.gitBinary !== "string") {
    throw new DeviceSyncChoiceError("Invalid gitBinary in device sync choice.", true);
  }
  if ("fetchSeconds" in raw && raw.fetchSeconds !== undefined && (typeof raw.fetchSeconds !== "number" || !Number.isFinite(raw.fetchSeconds) || raw.fetchSeconds < 0)) {
    throw new DeviceSyncChoiceError("Invalid fetchSeconds in device sync choice.", true);
  }
  if ("letObsidianGit" in raw && raw.letObsidianGit !== undefined && typeof raw.letObsidianGit !== "boolean") {
    throw new DeviceSyncChoiceError("Invalid letObsidianGit in device sync choice.", true);
  }
  if ("obsidianGit" in raw && raw.obsidianGit !== undefined && raw.obsidianGit !== null && !isRecord(raw.obsidianGit)) {
    throw new DeviceSyncChoiceError("Invalid obsidianGit in device sync choice.", true);
  }
  const choice: DeviceSyncChoice = {
    method: raw.method as DeviceSyncMethod,
    ...(typeof raw.branch === "string" ? { branch: raw.branch } : {}),
    ...(typeof raw.gitBinary === "string" ? { gitBinary: raw.gitBinary } : {}),
    ...(typeof raw.fetchSeconds === "number" ? { fetchSeconds: raw.fetchSeconds } : {}),
    ...(typeof raw.letObsidianGit === "boolean" ? { letObsidianGit: raw.letObsidianGit } : {}),
    ...(isRecord(raw.obsidianGit) ? { obsidianGit: JSON.parse(JSON.stringify(raw.obsidianGit)) as Record<string, unknown> } : {}),
  };
  return choice;
}

async function writeAtomic(disk: DeviceSyncDisk, path: string, text: string): Promise<void> {
  if (disk.writeWhole) {
    await disk.writeWhole(path, text);
    return;
  }
  const cut = path.lastIndexOf("/") + 1;
  const folder = path.slice(0, Math.max(0, cut - 1));
  const part = `${path.slice(0, cut)}.${path.slice(cut)}.${Math.random().toString(36).slice(2)}.part`;
  await disk.write(part, text);
  await disk.flush(part);
  await disk.rename(part, path);
  await disk.flush(folder);
}

export function migrateLegacySyncChoice(
  legacy: unknown,
  hasObsidianSync: boolean,
): DeviceSyncChoice | null {
  if (!isRecord(legacy)) return null;
  const enabled = typeof legacy.enabled === "boolean" ? legacy.enabled : undefined;
  const method: DeviceSyncMethod = enabled === true
    ? (hasObsidianSync ? "both" : "git")
    : enabled === false
      ? (hasObsidianSync ? "obsidian-sync" : "none")
      : hasObsidianSync ? "obsidian-sync" : "none";
  return validateChoice({
    method,
    ...(typeof legacy.branch === "string" ? { branch: legacy.branch } : {}),
    ...(typeof legacy.gitBinary === "string" ? { gitBinary: legacy.gitBinary } : {}),
    ...(typeof legacy.fetchSeconds === "number" && Number.isFinite(legacy.fetchSeconds) ? { fetchSeconds: legacy.fetchSeconds } : {}),
    ...(typeof legacy.letObsidianGit === "boolean" ? { letObsidianGit: legacy.letObsidianGit } : {}),
    ...(isRecord(legacy.obsidianGit) ? { obsidianGit: legacy.obsidianGit } : {}),
  });
}

export class DeviceSyncChoiceStore {
  readonly #disk: DeviceSyncDisk;
  readonly #file: string;
  readonly #now: () => number;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(disk: DeviceSyncDisk, options: { readonly file?: string; readonly now?: () => number } = {}) {
    this.#disk = disk;
    this.#file = options.file ?? DEVICE_SYNC_CHOICE_FILE;
    this.#now = options.now ?? (() => Date.now());
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.catch(() => undefined).then(work);
    this.#queue = next;
    return next;
  }

  async #readRaw(): Promise<{ readonly choice: DeviceSyncChoice | null; readonly raw: string | undefined }> {
    let raw: string | undefined;
    try {
      raw = await this.#disk.read(this.#file);
    } catch (error) {
      throw new DeviceSyncChoiceError("Orbit could not read the device sync choice and left it unchanged.", false, error);
    }
    if (raw === undefined) return { choice: null, raw: undefined };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new DeviceSyncChoiceError("Orbit could not read the device sync choice and left it unchanged.", true, error);
    }
    if (!isRecord(parsed)) {
      throw new DeviceSyncChoiceError("Orbit could not read the device sync choice and left it unchanged.", true);
    }
    if ("sum" in parsed && "choice" in parsed) {
      if (typeof parsed.sum !== "string" || checksum(stableJson(parsed.choice)) !== parsed.sum) {
        throw new DeviceSyncChoiceError("Orbit detected a damaged device sync choice file and left it unchanged.", true);
      }
      return { choice: validateChoice(parsed.choice), raw };
    }
    return { choice: validateChoice(parsed), raw };
  }

  async #save(choice: DeviceSyncChoice): Promise<DeviceSyncChoice> {
    const valid = validateChoice(choice);
    const sum = checksum(stableJson(valid));
    const text = JSON.stringify({ v: 1, sum, choice: valid }, null, 2) + "\n";
    await writeAtomic(this.#disk, this.#file, text);
    return valid;
  }

  read(): Promise<DeviceSyncChoice | null> {
    return this.#serial(async () => (await this.#readRaw()).choice);
  }

  write(patch: Partial<DeviceSyncChoice>, initial: DeviceSyncChoice = { method: "obsidian-sync" }): Promise<DeviceSyncChoice> {
    return this.#serial(async () => {
      const { choice } = await this.#readRaw();
      return this.#save({ ...(choice ?? initial), ...patch });
    });
  }

  decide(choice: Partial<DeviceSyncChoice>, initial: DeviceSyncChoice = { method: "obsidian-sync" }): Promise<{ readonly value: DeviceSyncChoice; readonly aside: string }> {
    return this.#serial(async () => {
      let former: DeviceSyncChoice | null = null;
      let aside = "";
      try {
        former = (await this.#readRaw()).choice;
      } catch (error) {
        if (!(error instanceof DeviceSyncChoiceError) || !error.damaged) throw error;
        const damagedRaw = await this.#disk.read(this.#file);
        aside = `${this.#file}.aside.${Math.floor(this.#now())}`;
        if (damagedRaw !== undefined) await writeAtomic(this.#disk, aside, damagedRaw);
      }
      const value = await this.#save({ ...(former ?? initial), ...choice });
      return { value, aside };
    });
  }
}
