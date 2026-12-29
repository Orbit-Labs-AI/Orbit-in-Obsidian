import type { FormerDevice, KnownPerson } from "../../contracts/identity.ts";
import { anonymous, profilePrefix, Refusal, type Profile } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { readLine } from "../../kernel/store/act.ts";
import type { Storage } from "./disk.ts";
import type { Local } from "./local.ts";

export interface StoredPerson {
  readonly id: string;
  readonly prefix: string;
  readonly quarantined?: true;
  readonly name?: string;
  readonly lastDay: string;
  readonly device?: FormerDevice;
  readonly former?: readonly FormerDevice[];
  readonly groups: readonly string[];
  readonly author?: string;
}

export interface Roster {
  readonly present: string;
  readonly list: readonly StoredPerson[];
}

export interface DeviceRecord {
  readonly id: string;
  readonly key: string | null;
  readonly privateKey?: CryptoKey;
  readonly previous?: string;
  readonly former?: readonly FormerDevice[];
  readonly retired?: true;
}

export interface VaultPerson {
  readonly id: string;
  readonly name: string | null;
  readonly lastDay: string;
  readonly devices: readonly FormerDevice[];
  readonly groups: readonly string[];
}

export type PersonChange =
  | { readonly kind: "new" }
  | { readonly kind: "existing"; readonly id: string }
  | { readonly kind: "signIn"; readonly name: string; readonly called?: string }
  | { readonly kind: "adopt"; readonly person: VaultPerson; readonly peers: readonly VaultPerson[]; readonly mode: "solo" | "team" }
  | { readonly kind: "fresh"; readonly mode?: "solo" | "team"; readonly peers?: readonly VaultPerson[] };

const utf8 = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decodeBase64 = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), ch => ch.charCodeAt(0));

export const randomHex = (length: number) => hex(crypto.getRandomValues(new Uint8Array(Math.ceil(length / 2)))).slice(0, length);
export const isoDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

function parseJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set([...values].filter(Boolean))];
}

export function mergeFormer(...lists: readonly (readonly FormerDevice[] | undefined)[]): FormerDevice[] {
  const byKey = new Map<string, FormerDevice>();
  for (const list of lists) {
    if (!list) continue;
    for (const item of list) {
      if (!item.key || !item.id) continue;
      const existing = byKey.get(item.key);
      if (!existing) byKey.set(item.key, item);
      else byKey.set(item.key, {
        ...existing,
        ...(!existing.person && item.person ? { person: item.person } : {}),
        ...(existing.retired || item.retired ? { retired: true as const } : {}),
      });
    }
  }
  return [...byKey.values()];
}

function asDeviceRecord(value: unknown): DeviceRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const rec = value as Partial<DeviceRecord>;
  if (typeof rec.id !== "string") return undefined;
  return rec as DeviceRecord;
}

function retiredRecord(rec: DeviceRecord): DeviceRecord {
  return { id: rec.id, key: rec.key, retired: true };
}

function deviceRefOf(rec: DeviceRecord | undefined, person?: string, retired?: true): FormerDevice | undefined {
  if (!rec?.id || !rec.key) return undefined;
  return { id: rec.id, key: rec.key, ...(person && { person }), ...(retired && { retired }) };
}

function headGroups(raw: unknown): string[] {
  const head = parseJson(raw);
  const personal = head?.personal;
  if (!personal || typeof personal !== "object" || Array.isArray(personal)) return [];
  const groups = (personal as { groups?: unknown }).groups;
  return Array.isArray(groups) ? groups.filter((g): g is string => typeof g === "string") : [];
}

function isRoster(value: unknown): value is Roster {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Partial<Roster>;
  return typeof r.present === "string" && r.present.length > 0 && Array.isArray(r.list) && r.list.some(p => p && typeof p.id === "string" && p.id === r.present);
}

export async function generateDevice(options: { previous?: string | undefined; former?: readonly FormerDevice[] | undefined; allowUnsigned?: boolean | undefined } = {}): Promise<DeviceRecord> {
  const id = randomHex(32);
  const former = options.former?.length ? mergeFormer(options.former) : undefined;
  try {
    const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
    const key = base64(await crypto.subtle.exportKey("raw", pair.publicKey));
    return { id, key, privateKey: pair.privateKey, ...(options.previous && { previous: options.previous }), ...(former && { former }) };
  } catch (error) {
    if (!options.allowUnsigned || !(error instanceof DOMException && ["NotSupportedError", "DataCloneError"].includes(error.name))) throw error;
    return { id, key: null, ...(former && { former }) };
  }
}

export async function loadRoster(root: Local, now = Date.now()): Promise<{ readonly roster: Roster; readonly migrated: boolean } | null> {
  const saved = await root.read(["persons", "person", "device", "owner.json", "kernel/head.json"]);
  const stored = saved.get("persons");
  if (isRoster(stored)) return { roster: stored, migrated: false };
  const savedPerson = typeof saved.get("person") === "string" ? saved.get("person") as string : undefined;
  const savedDevice = asDeviceRecord(saved.get("device"));
  const ownerObj = parseJson(saved.get("owner.json"));
  const headObj = parseJson(saved.get("kernel/head.json"));
  if (!savedPerson && !savedDevice && !ownerObj && !headObj) return null;

  const ownerPerson = typeof ownerObj?.person === "string" ? ownerObj.person : undefined;
  const ownerAuthor = typeof ownerObj?.author === "string" ? ownerObj.author : undefined;
  const ownerGroups = Array.isArray(ownerObj?.groups) ? ownerObj.groups.filter((g): g is string => typeof g === "string") : [];
  const headPersonal = headObj?.personal && typeof headObj.personal === "object" ? headObj.personal as Record<string, unknown> : undefined;
  const headMore = headObj?.more && typeof headObj.more === "object" ? headObj.more as Record<string, unknown> : undefined;
  const headOwner = (typeof headObj?.owner === "string" ? headObj.owner : undefined)
    ?? (typeof headPersonal?.owner === "string" ? headPersonal.owner : undefined)
    ?? (typeof headMore?.soloPerson === "string" ? headMore.soloPerson : undefined);

  const present = savedPerson ?? ownerPerson ?? headOwner ?? randomHex(32);
  const rootId = ownerPerson ?? headOwner ?? present;
  const day = isoDay(now);
  const rootGroups = uniqueStrings([...ownerGroups, ...headGroups(saved.get("kernel/head.json"))]);
  const rootDev = deviceRefOf(savedDevice, rootId);
  const list: StoredPerson[] = [{
    id: rootId,
    prefix: "",
    ...(!anonymous(rootId) && !isOpaqueId(rootId) && { name: rootId }),
    lastDay: day,
    ...(rootDev && { device: rootDev }),
    groups: rootGroups,
    ...(ownerAuthor && { author: ownerAuthor }),
  }];

  if (present !== rootId) {
    const prefix = profilePrefix(present);
    const sub = await root.read([prefix + "device", prefix + "kernel/head.json"]);
    const subDev = deviceRefOf(asDeviceRecord(sub.get(prefix + "device")), present);
    list.push({
      id: present,
      prefix,
      ...(!anonymous(present) && !isOpaqueId(present) && { name: present }),
      lastDay: day,
      ...(subDev && { device: subDev }),
      groups: headGroups(sub.get(prefix + "kernel/head.json")),
    });
  }
  return { roster: { present, list }, migrated: true };
}

export function currentOf(roster: Roster): StoredPerson {
  const found = roster.list.find(p => p.id === roster.present);
  if (!found) throw new Error("Present person missing from roster");
  return found;
}

export function othersOf(roster: Roster): KnownPerson[] {
  return roster.list
    .filter(p => p.id !== roster.present && !p.quarantined)
    .sort((a, b) => (b.lastDay > a.lastDay ? 1 : b.lastDay < a.lastDay ? -1 : a.id < b.id ? -1 : 1))
    .map(p => ({ id: p.id, name: p.name ?? null, lastDay: p.lastDay }));
}

export async function profileFor(root: Local, roster: Roster): Promise<Profile> {
  const current = currentOf(roster);
  const headKeys = roster.list.map(p => p.prefix + "kernel/head.json");
  const heads = await root.read(headKeys);
  const ownIds = new Set<string>([current.id, ...(current.author ? [current.author] : [])]);
  const ownGroups = uniqueStrings([...current.groups, ...headGroups(heads.get(current.prefix + "kernel/head.json"))]);
  const otherPersons = new Set<string>();
  const otherGroups = new Set<string>();
  for (const entry of roster.list) {
    if (entry.id === current.id) continue;
    if (!ownIds.has(entry.id)) otherPersons.add(entry.id);
    if (entry.author && !ownIds.has(entry.author)) otherPersons.add(entry.author);
    for (const g of entry.groups) otherGroups.add(g);
    for (const g of headGroups(heads.get(entry.prefix + "kernel/head.json"))) otherGroups.add(g);
  }
  for (const g of ownGroups) otherGroups.delete(g);
  return {
    prefix: current.prefix,
    ...(current.author && { author: current.author }),
    ...(ownGroups.length > 0 && { groups: ownGroups }),
    ...(current.prefix !== "" && { other: true as const }),
    ...(otherPersons.size > 0 || otherGroups.size > 0 ? { others: { persons: [...otherPersons], groups: [...otherGroups] } } : {}),
  };
}

async function verifyCardSignature(key: string, line: string, signature: string): Promise<boolean> {
  if (!/^[\w-]{43}$/.test(key) || !/^[\w-]{86}$/.test(signature)) return false;
  try {
    const pub = await crypto.subtle.importKey("raw", decodeBase64(key), "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", pub, decodeBase64(signature), utf8.encode("orbit/identity/1\n" + line));
  } catch {
    return false;
  }
}

export async function discoverVaultPersons(files: Pick<Storage, "list" | "read">, includePrivate: boolean): Promise<VaultPerson[]> {
  const incomplete = () => new Refusal("incomplete", {
    en: "Orbit could not read the author history. Make the vault available on this device and reopen it.",
    zh: "Orbit 无法读取作者记录。请确保仓库文件已下载到这台设备，然后重新打开仓库。",
  });
  let skipped = false;
  const entries = await files.list("log", undefined, includePrivate ? "private/log" : undefined, { retry: () => { skipped = true; } });
  if (skipped) throw incomplete();
  const logFiles = entries.map(e => e.path).filter(p => p.endsWith(".jsonl") && !p.includes("/."));
  if (!logFiles.length) return [];

  interface Acc {
    id: string;
    lastDay: string;
    lastAt: string;
    called: { n: number; value: string } | null;
    devices: Map<string, FormerDevice>;
    groups: Set<string>;
  }
  const byPerson = new Map<string, Acc>();
  const ensure = (id: string): Acc => {
    let acc = byPerson.get(id);
    if (!acc) {
      acc = { id, lastDay: "", lastAt: "", called: null, devices: new Map(), groups: new Set() };
      byPerson.set(id, acc);
    }
    return acc;
  };
  const cardChecks: Promise<void>[] = [];

  for (let i = 0; i < logFiles.length; i += 16) {
    const batch = logFiles.slice(i, i + 16);
    const texts = await Promise.all(batch.map(path => files.read(path)));
    for (let k = 0; k < batch.length; k++) {
      const text = texts[k];
      if (!text) throw incomplete();
      let found = false;
      const isPrivate = batch[k]!.startsWith("private/");
      const pending: { person: string; device: string }[] = [];
      for (const rawLine of text.split("\n")) {
        if (!rawLine) continue;
        const parsed = readLine(rawLine);
        if (typeof parsed === "string") continue;
        if ("seal" in parsed) {
          const key = parsed.seal;
          if (/^[\w-]{43}$/.test(key)) {
            for (const act of pending.slice(-parsed.of)) {
              if (act.device) ensure(act.person).devices.set(key, { id: act.device, key, person: act.person });
            }
          }
          pending.length = 0;
          continue;
        }
        const personId = parsed.by.person;
        if (!personId.trim()) continue;
        found = true;
        pending.push({ person: personId, device: parsed.device });
        const acc = ensure(personId);
        if (parsed.at > acc.lastAt) {
          acc.lastAt = parsed.at;
          acc.lastDay = parsed.at.slice(0, 10);
        }
        if (isPrivate) {
          if (parsed.solo) acc.groups.add(parsed.solo);
          for (const group of parsed.link?.groups ?? []) acc.groups.add(group);
        }
        for (const { in: table, id: cardKey, set } of parsed.do) {
          if (table !== "identity.devices" || typeof set.line !== "string" || typeof set.signature !== "string") continue;
          const { line, signature } = set;
          cardChecks.push((async () => {
            if (!await verifyCardSignature(cardKey, line, signature)) return;
            const card = parseJson(line);
            if (!card || card.key !== cardKey || card.person !== personId) return;
            if (typeof card.device === "string" && card.device) acc.devices.set(cardKey, { id: card.device, key: cardKey, person: personId });
            const called = typeof card.called === "string" ? card.called.trim() : "";
            const n = typeof card.n === "number" ? card.n : 0;
            if (called && (!acc.called || n >= acc.called.n)) acc.called = { n, value: called };
          })());
        }
      }
      if (!found) throw incomplete();
    }
  }
  await Promise.all(cardChecks);
  return [...byPerson.values()]
    .map(acc => ({
      lastAt: acc.lastAt,
      person: {
        id: acc.id,
        name: acc.called?.value ?? (!anonymous(acc.id) && !isOpaqueId(acc.id) ? acc.id : null),
        lastDay: acc.lastDay || isoDay(),
        devices: [...acc.devices.values()],
        groups: [...acc.groups],
      } satisfies VaultPerson,
    }))
    .sort((a, b) => {
      if (b.person.lastDay !== a.person.lastDay) return b.person.lastDay > a.person.lastDay ? 1 : -1;
      const aNamed = a.person.name ? 1 : 0, bNamed = b.person.name ? 1 : 0;
      if (bNamed !== aNamed) return bNamed - aNamed;
      if (b.lastAt !== a.lastAt) return b.lastAt > a.lastAt ? 1 : -1;
      return a.person.id < b.person.id ? -1 : 1;
    })
    .map(entry => entry.person);
}

export async function recoveryCandidates(root: Local, roster: Roster, discovered: readonly VaultPerson[]): Promise<VaultPerson[]> {
  const heads = await root.read(roster.list.map(p => p.prefix + "kernel/head.json"));
  const remaining = new Map(discovered.map(p => [p.id, p]));
  const candidates: VaultPerson[] = [];
  for (const person of roster.list) {
    const current = remaining.get(person.id);
    const prior = person.author ? remaining.get(person.author) : undefined;
    remaining.delete(person.id);
    if (person.author) remaining.delete(person.author);
    if (person.quarantined) continue;
    candidates.push({
      id: person.id,
      name: person.name ?? current?.name ?? null,
      lastDay: person.lastDay,
      devices: mergeFormer(person.device ? [person.device] : [], person.former, current?.devices, prior?.devices),
      groups: uniqueStrings([...person.groups, ...headGroups(heads.get(person.prefix + "kernel/head.json")),
        ...(current?.groups ?? []), ...(prior?.groups ?? [])]),
    });
  }
  return [...candidates, ...remaining.values()];
}

function uniquePrefix(id: string, used: ReadonlySet<string>): string {
  const base = profilePrefix(id);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = profilePrefix(`${id}-${i}`);
    if (!used.has(candidate)) return candidate;
  }
}

function withPeers(list: StoredPerson[], peers?: readonly VaultPerson[]): StoredPerson[] {
  if (!peers?.length) return list;
  const used = new Set(list.map(person => person.prefix));
  const entries = new Map(list.map(person => [person.id, person]));
  for (const peer of peers) {
    const saved = entries.get(peer.id);
    const prefix = saved?.prefix ?? uniquePrefix(peer.id, used);
    used.add(prefix);
    const former = mergeFormer(saved?.former, peer.devices);
    entries.set(peer.id, {
      id: peer.id, prefix, lastDay: peer.lastDay, ...(peer.name && { name: peer.name }),
      ...(peer.devices[0] && { device: peer.devices[0] }), ...saved,
      groups: uniqueStrings([...(saved?.groups ?? []), ...peer.groups]),
      ...(former.length && { former }),
    });
  }
  return [...entries.values()];
}

function ownerJson(entry: StoredPerson): string {
  return JSON.stringify({
    prefix: "",
    person: entry.id,
    ...(entry.author && { author: entry.author }),
    ...(entry.groups.length > 0 && { groups: entry.groups }),
  });
}

export async function touchPresent(root: Local, roster: Roster, device: DeviceRecord, now = Date.now(), name?: string): Promise<Roster> {
  const day = isoDay(now);
  const current = currentOf(roster);
  const devRef = deviceRefOf(device, current.id);
  const cleanName = name?.trim() || undefined;
  const nextName = cleanName ?? current.name;
  const sameDevice = current.device?.id === devRef?.id && current.device?.key === devRef?.key;
  if (current.lastDay === day && current.name === nextName && sameDevice) return roster;
  const prior = current.device && devRef && current.device.key !== devRef.key ? [{ ...current.device, retired: true as const }] : [];
  const former = mergeFormer(current.former, prior);
  const updated: StoredPerson = {
    ...current,
    lastDay: day,
    ...(nextName && { name: nextName }),
    ...(devRef && { device: devRef }),
    ...(former.length > 0 && { former }),
  };
  const next: Roster = {
    present: roster.present,
    list: roster.list.map(p => (p.id === current.id ? updated : p)),
  };
  await root.write(new Map<string, unknown>([["persons", next], ["person", next.present]]));
  return next;
}

export async function changePerson(
  root: Local,
  target: PersonChange,
  options: { readonly now?: number | undefined; readonly outgoingName?: string | undefined } = {},
): Promise<{ readonly roster: Roster; readonly device: DeviceRecord }> {
  const now = options.now ?? Date.now();
  const day = isoDay(now);
  const loaded = await loadRoster(root, now);
  const put = new Map<string, unknown>();

  const peers = (target.kind === "adopt" || target.kind === "fresh") && target.mode !== "team" ? target.peers : undefined;
  if (!loaded) {
    if (target.kind === "existing") throw new Error("Unknown person on this device");
    const chosen = target.kind === "adopt" ? target.person : undefined;
    const solo = target.kind === "adopt" && target.mode === "solo" ? chosen : undefined;
    const id = target.kind === "signIn" ? target.name.trim() : solo?.id ?? randomHex(32);
    if (!id) throw new Error("Empty person name");
    const name = target.kind === "signIn"
      ? target.called?.trim() || (!anonymous(id) && !isOpaqueId(id) ? id : undefined)
      : chosen?.name;
    const former = chosen?.devices.map(d => ({ ...d, person: d.person ?? chosen!.id }));
    const dev = await generateDevice({ former, allowUnsigned: true });
    const device = deviceRefOf(dev, id);
    const own: StoredPerson = {
      id, prefix: "", lastDay: day, groups: solo?.groups ?? [],
      ...(name && { name }), ...(device && { device }), ...(dev.former && { former: dev.former }),
    };
    const roster: Roster = { present: id, list: withPeers([own], peers) };
    put.set("persons", roster);
    put.set("person", id);
    put.set("device", dev);
    put.set("owner.json", ownerJson(own));
    await root.write(put);
    return { roster, device: dev };
  }

  const { roster } = loaded;
  const readKeys = roster.list.flatMap(p => [p.prefix + "device", p.prefix + "kernel/head.json"]);
  const areaData = await root.read(readKeys);

  const list = withPeers(roster.list.map((entry): StoredPerson => {
    const groups = uniqueStrings([...entry.groups, ...headGroups(areaData.get(entry.prefix + "kernel/head.json"))]);
    const rec = asDeviceRecord(areaData.get(entry.prefix + "device"));
    const devRef = deviceRefOf(rec, entry.id) ?? entry.device;
    return { ...entry, groups, ...(devRef && { device: devRef }) };
  }), peers);

  const currentIdx = list.findIndex(p => p.id === roster.present);
  const current = list[currentIdx]!;
  const oldRec = asDeviceRecord(areaData.get(current.prefix + "device"));
  const outgoingName = options.outgoingName?.trim() || current.name;

  const retireCurrent = (): StoredPerson => {
    const devRef = deviceRefOf(oldRec, current.id, true);
    if (oldRec) put.set(current.prefix + "device", retiredRecord(oldRec));
    const former = mergeFormer(current.former, devRef ? [devRef] : []);
    return {
      ...current,
      ...(outgoingName && { name: outgoingName }),
      lastDay: day,
      ...(devRef && { device: devRef }),
      ...(former.length > 0 && { former }),
    };
  };

  if (target.kind === "new" || target.kind === "fresh" || (target.kind === "adopt" && target.mode === "team")) {
    const words = target.kind === "adopt" ? target.person : undefined;
    const damagedTeam = target.kind !== "new" && target.mode === "team";
    const retired = retireCurrent();
    const existingIds = new Set(list.map(p => p.id));
    let id = randomHex(32);
    while (existingIds.has(id)) id = randomHex(32);
    const usedPrefixes = new Set(list.map(p => p.prefix));
    const prefix = uniquePrefix(id, usedPrefixes);
    const dev = await generateDevice({ allowUnsigned: !oldRec?.key, former: words?.devices });
    const devRef = deviceRefOf(dev, id);
    const added: StoredPerson = {
      id, prefix, lastDay: day, groups: [], ...(words?.name && { name: words.name }),
      ...(devRef && { device: devRef }), ...(dev.former && { former: dev.former }),
    };
    const nextList = list.map((p, i): StoredPerson => {
      const entry = i === currentIdx ? retired : p;
      return damagedTeam ? { ...entry, quarantined: true as const } : entry;
    });
    nextList.push(added);
    const nextRoster: Roster = { present: id, list: nextList };
    put.set(prefix + "device", dev);
    put.set("persons", nextRoster);
    put.set("person", id);
    await root.write(put);
    return { roster: nextRoster, device: dev };
  }

  const switchToExisting = async (destIdx: number, called?: string) => {
    const dest = list[destIdx]!;
    if (dest.quarantined) throw new Error("Unknown person on this device");
    const destRec = asDeviceRecord(areaData.get(dest.prefix + "device"));
    const destOldRef = deviceRefOf(destRec, dest.id, true);
    const destSavedRef = dest.device ? { ...dest.device, retired: true as const } : undefined;
    const former = mergeFormer(dest.former, destSavedRef ? [destSavedRef] : [], destOldRef ? [destOldRef] : []);
    const dev = await generateDevice({ former, allowUnsigned: !oldRec?.key && !destRec?.key });
    const newRef = deviceRefOf(dev, dest.id);
    const nextName = called?.trim() || dest.name;

    if (destIdx === currentIdx) {
      const updated: StoredPerson = {
        ...dest,
        ...(nextName && { name: nextName }),
        lastDay: day,
        ...(newRef && { device: newRef }),
        ...(former.length > 0 && { former }),
      };
      const nextList = list.map((p, i) => (i === destIdx ? updated : p));
      const nextRoster: Roster = { present: dest.id, list: nextList };
      put.set(dest.prefix + "device", dev);
      put.set("persons", nextRoster);
      put.set("person", dest.id);
      if (dest.prefix === "") put.set("owner.json", ownerJson(updated));
      await root.write(put);
      return { roster: nextRoster, device: dev };
    }

    const retired = retireCurrent();
    const updated: StoredPerson = {
      ...dest,
      ...(nextName && { name: nextName }),
      lastDay: day,
      ...(newRef && { device: newRef }),
      ...(former.length > 0 && { former }),
    };
    const nextList = list.map((p, i) => (i === currentIdx ? retired : i === destIdx ? updated : p));
    const nextRoster: Roster = { present: dest.id, list: nextList };
    put.set(dest.prefix + "device", dev);
    put.set("persons", nextRoster);
    put.set("person", dest.id);
    if (dest.prefix === "") put.set("owner.json", ownerJson(updated));
    await root.write(put);
    return { roster: nextRoster, device: dev };
  };

  if (target.kind === "existing" || target.kind === "adopt") {
    const id = target.kind === "existing" ? target.id : target.person.id;
    const destIdx = list.findIndex(p => p.id === id);
    if (destIdx < 0) throw new Error("Unknown person on this device");
    return switchToExisting(destIdx);
  }

  const name = target.name.trim();
  if (!name) throw new Error("Empty person name");
  const existingIdx = list.findIndex(p => p.id === name);
  if (existingIdx >= 0) return switchToExisting(existingIdx, target.called);

  if (anonymous(current.id)) {
    const oldRef = deviceRefOf(oldRec, current.id, true);
    const curSavedRef = current.device ? { ...current.device, retired: true as const } : undefined;
    const former = mergeFormer(current.former, curSavedRef ? [curSavedRef] : [], oldRef ? [oldRef] : []);
    const dev = await generateDevice({ former, allowUnsigned: !oldRec?.key });
    const newRef = deviceRefOf(dev, name);
    const display = target.called?.trim() || outgoingName || (!anonymous(name) && !isOpaqueId(name) ? name : undefined);
    const claimed: StoredPerson = {
      ...current,
      id: name,
      ...(display && { name: display }),
      author: current.author ?? current.id,
      lastDay: day,
      ...(newRef && { device: newRef }),
      ...(former.length > 0 && { former }),
    };
    const nextList = list.map((p, i) => (i === currentIdx ? claimed : p));
    const nextRoster: Roster = { present: name, list: nextList };
    put.set(current.prefix + "device", dev);
    put.set("persons", nextRoster);
    put.set("person", name);
    if (current.prefix === "") put.set("owner.json", ownerJson(claimed));
    await root.write(put);
    return { roster: nextRoster, device: dev };
  }

  const retired = retireCurrent();
  const usedPrefixes = new Set(list.map(p => p.prefix));
  const prefix = uniquePrefix(name, usedPrefixes);
  const dev = await generateDevice({ allowUnsigned: !oldRec?.key });
  const devRef = deviceRefOf(dev, name);
  const display = target.called?.trim() || (!anonymous(name) && !isOpaqueId(name) ? name : undefined);
  const added: StoredPerson = {
    id: name,
    prefix,
    ...(display && { name: display }),
    lastDay: day,
    ...(devRef && { device: devRef }),
    groups: [],
  };
  const nextList = list.map((p, i) => (i === currentIdx ? retired : p));
  nextList.push(added);
  const nextRoster: Roster = { present: name, list: nextList };
  put.set(prefix + "device", dev);
  put.set("persons", nextRoster);
  put.set("person", name);
  await root.write(put);
  return { roster: nextRoster, device: dev };
}
