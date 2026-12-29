import { GITHUB_LOGIN, identityReads, personOfLogin } from "../../contracts/identity.ts";
import { watchPoint } from "../../shared/points.ts";
import {
  formatRefusals, orbitDevices, personalDevices, transferHost,
  type DeviceInfo, type DeviceSummary,
} from "../../contracts/transfer.ts";
import { Refusal, type Context, type Eye, type Tx } from "../../kernel/index.ts";
import { UUID } from "../../shared/old.ts";
import { earlier, month, readsStore } from "../../shared/old-devices.ts";

export function deviceReports(context: Context) {
  const solo = context.workspace.kind === "solo";
  const collection = solo ? personalDevices : orbitDevices;
  const files = () => {
    const source = context.use(transferHost).versions;
    if (!source) throw new Refusal("off", transferHost.missing);
    return source;
  };
  const identity = watchPoint(context, identityReads);
  const owner = (person: string, ids: readonly string[], old: ReadonlyMap<string, DeviceInfo>) => {
    if (solo) return "";
    const name = person.replace(/^gh-/, "");
    if (ids.some(id => old.has(name + "--" + id + ".json"))) return name;
    const matched = new Set<string>();
    for (const row of old.values()) {
      if (!ids.includes(row.device)) continue;
      for (const label of [row.person, personOfLogin(row.person)]) {
        const byline = identity.now?.byline({ by: { person: label }, device: null, old: { from: "team" } });
        if (byline?.person === person) matched.add(row.person);
      }
    }
    return matched.size === 1 ? [...matched][0]! : name;
  };
  const returned = async (_: unknown, eye: Eye) => {
    const prior = eye.get(collection, context.device);
    if (solo || !prior?.old.length || !prior.$.last.at) return null;
    const now = context.now(), { old } = await earlier(files(), now, new Set(), new Set(), GITHUB_LOGIN);
    await identity.ready;
    const person = owner(context.me, prior.old, old);
    const previous = Date.parse(prior.$.last.at);
    for (const id of prior.old) {
      const seen = old.get(person + "--" + id + ".json")?.seen;
      if (seen && Date.parse(seen) > previous && Date.parse(seen) <= now) return prior.$.revision;
    }
    return null;
  };
  const announce = (tx: Tx, _: unknown, back: Awaited<ReturnType<typeof returned>>) => {
    const source = files(), device = context.device, prior = tx.get(collection, device);
    if (prior && (prior.$.made.device !== device || prior.$.made.by?.person !== context.me || prior.$.open.length)) {
      throw new Refusal("not-ready", formatRefusals["not-ready"]);
    }
    const raw = source.local(solo ? "orbit-personal-device" : "orbit-identity-device");
    const old = [...prior?.old ?? []];
    if (raw) {
      const match = /^"([0-9a-f-]+)"$/.exec(raw);
      if (match && UUID.test(match[1]!) && !old.includes(match[1]!)) old.push(match[1]!);
    }
    const build = source.build, decisionFormat = 2;
    if (!prior) tx.create(collection, { build, decisionFormat, came: new Date(context.now()).toISOString(), old }, { key: device });
    else if (prior.build !== build || prior.decisionFormat !== decisionFormat || prior.old.length !== old.length || back === prior.$.revision) {
      tx.expect(prior.$.revision);
      tx.change(collection, device, { build, decisionFormat, old, ...(back === prior.$.revision && { returned: tx.now }) });
    }
  };
  const summary = async (eye: Eye): Promise<DeviceSummary> => {
    const now = context.now(), problems = new Set<string>(), members = new Set<string>();
    const { team, old } = solo ? { team: null, old: new Map<string, DeviceInfo>() } : await earlier(files(), now, members, problems, GITHUB_LOGIN);
    await identity.ready;
    const devices: DeviceInfo[] = [];
    for (const row of eye.all(collection)) {
      const { made, last, open } = row.$;
      if (!made.by || !last.by || made.by.person !== last.by.person || made.device !== row.device || last.device !== row.device || open.length) {
        problems.add(row.device);
        continue;
      }
      const person = owner(made.by.person, row.old, old), here = row.device === context.device;
      if (solo && (!here || made.by.person !== context.me)) continue;
      const seen = last.at ?? row.came ?? null;
      let wentBack = false;
      for (const previous of row.old) {
        const name = person + "--" + previous + ".json", was = old.get(name);
        if (!was) continue;
        if (seen && Date.parse(was.seen!) <= Date.parse(seen)) old.delete(name);
        else wentBack = true;
      }
      if (!wentBack) devices.push({ device: row.device, person, here, seen, old: row.old, is: "moved",
        build: row.build, decisionFormat: row.decisionFormat, readsStore: readsStore(row.build),
        recent: here || !seen || now - Date.parse(seen) <= month });
    }
    devices.push(...old.values());
    devices.sort((a, b) => a.person.localeCompare(b.person) || a.device.localeCompare(b.device));
    for (const d of devices) members.add(d.person);
    const names = [...members].sort(), missing = (supports: (one: DeviceInfo) => boolean) => {
      const ready = new Set(devices.filter(supports).map(d => d.person));
      return names.filter(person => !ready.has(person));
    };
    if (team) team.decisionWaiting = missing(d => d.decisionFormat >= 2);
    const blocked = new Set(devices.filter(d => d.recent && !d.readsStore).map(d => d.person));
    const storeWaiting = [...new Set([...missing(d => d.readsStore), ...blocked])].sort();
    return { team, devices, problems: [...problems].sort(), storeWaiting, waiting: missing(d => d.is === "moved") };
  };
  return {
    setDevice: { look: returned, do: announce },
    listDevices: (_: unknown, eye: Eye) => summary(eye),
    async checkFormat({ format }: { format: "decision" | "store" }, eye: Eye) {
      const state = await summary(eye);
      if (format === "decision" && !state.team) throw new Refusal("solo", formatRefusals.solo);
      const waiting = format === "decision" ? state.team!.decisionWaiting : state.storeWaiting;
      if (!state.devices.length || state.problems.length || waiting.length) throw new Refusal("not-ready", formatRefusals["not-ready"]);
      return { ready: true };
    },
  };
}
