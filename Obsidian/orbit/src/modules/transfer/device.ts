import { personOfLogin } from "../../contracts/identity.ts";
import { draftOf } from "../../contracts/comment.ts";
import { DRAFTS_KEPT, draftKeyToId, draftPreview, editorModule, setDraft, type DraftKey } from "../../contracts/editor.ts";
import { oldDevice, oldVersion, rememberDrafts, retry, things, type Taken } from "../../contracts/transfer.ts";
import { digest, Refusal, type Context, type Eye, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";
import { placesOf } from "./places.ts";

const unreadable = { zh: "无法核实旧草稿，原文留在本机。", en: "This old draft could not be verified. The original stays on this device." };
const occupied = { zh: "已有草稿或已手动删除，未覆盖。", en: "A draft already exists or was deleted. Nothing was replaced." };
const account = { zh: "无法核实旧账号，请先检查本机身份。", en: "Confirm the earlier account on this device first." };
const savedFor = (person: string) => "drafts:" + digest(person);
const section = (report: Taken) => ({ taker: retry.id, name: retry.name, taken: report.taken, left: report.left });

export function localStatus(eye: Eye) {
  const report = eye.get(things, savedFor(eye.by.person));
  return report && !eye.by.agent ? [section(report)] : [];
}

export function deviceDrafts(context: Context) {
  async function look(_: unknown, eye: Eye) {
    if (eye.by.agent || eye.by.person !== context.me) throw new Refusal("person-only", account);
    const store = await context.use(oldVersion).records(eye.signal);
    if (!store) throw new Refusal("nothing-old", oldVersion.missing);
    const device = store.host.device ?? context.use(oldDevice), team = context.workspace.kind === "team";
    if (team ? !device.login || personOfLogin(device.login) !== context.me || device.edition === "personal" : device.edition !== "personal") {
      throw new Refusal("wrong-account", account);
    }
    const foreign = (value: unknown) => plain(value) &&
      [value.actor, value.account].some(person => person !== undefined && person !== (team ? device.login : "me"));
    const left: Taken["left"][number][] = [], candidates: { what: string; key: string; input: Of<typeof setDraft.input> }[] = [];
    const kept = new Set<string>();
    const nameLeft = (where: "storage" | "plugins" | "vault", path: string) => {
      for (const place of placesOf(where, path)) {
        if (place.by !== retry.id) continue;
        const label = where === "vault" ? context.say(place.name) : path.replace(/:$/, "");
        if (kept.has(label)) continue;
        kept.add(label);
        left.push({ what: label, why: {
          zh: "此项仍保存在旧版，未导入或发送。请在旧版中核对。", en: "Kept in the old version, not imported or sent. Check it there.",
        } });
      }
    };
    for (const item of await device.inventory?.() ?? []) nameLeft(item.where, item.name);
    for await (const path of store.host.paths()) {
      eye.signal.throwIfAborted();
      if (path.startsWith("Collaboration/state/accounts/") && !path.startsWith("Collaboration/state/accounts/" + device.login + "/")) continue;
      nameLeft("vault", path);
    }
    const keep = (what: string, parts: DraftKey, value: unknown) => {
      const body = plain(value) ? value : undefined;
      const text = body ? body.text : value;
      if (foreign(body)) return;
      if (typeof text !== "string" || text.length > 200_000 || parts.some(part => part.length > 500)) {
        left.push({ what, why: unreadable });
        return;
      }
      if (!text.trim()) return;
      const draft = draftKeyToId(parts), key = "draft:" + digest(JSON.stringify([context.me, draft]));
      const at = body?.at;
      candidates.push({ what, key, input: { draft, module: parts[0], parts: [...parts], preview: draftPreview(text), text,
        ...(typeof at === "number" && Number.isSafeInteger(at) && at > 0 && at <= context.now() + 86_400_000 && { at: new Date(at).toISOString() }) } });
    };
    for (const name of ["orbit-comments-drafts", "orbit-decisions-drafts", "orbit-ui-draft:"]) {
      const storage = team && !name.endsWith(":") ? name + ":" + device.login : name;
      let entries: ReturnType<typeof device.entries>;
      try { entries = device.entries(storage); } catch { left.push({ what: name, why: unreadable }); continue; }
      for (const [key, value] of Object.entries(entries)) {
        if (name === "orbit-ui-draft:") {
          if (!plain(value)) { left.push({ what: name, why: unreadable }); continue; }
          if (team && value.actor !== device.login) continue;
          keep(name, ["transfer", context.me, key], value);
          continue;
        }
        if (key !== storage || foreign(value)) continue;
        if (!plain(value) || value.version !== 1 || !plain(value.compose) || !plain(value.replies)) { left.push({ what: name, why: unreadable }); continue; }
        for (const [target, draft] of Object.entries(value.compose)) keep(name, draftOf(context.me, { on: target }), draft);
        for (const [target, draft] of Object.entries(value.replies)) keep(name, draftOf(context.me, { reply: target }), draft);
      }
    }
    return { candidates, left };
  }
  return {
    retry: { async run(input: unknown, caller: Eye & Speaker) {
      const { candidates, left } = await look(input, caller);
      const keys = new Set<string>();
      try {
        for (const { key, input: draft, what } of candidates) {
          if (context.get(things, key)) continue;
          if (keys.has(key)) { left.push({ what, why: occupied }); continue; }
          if (keys.size >= DRAFTS_KEPT || !context.isOn(editorModule)) {
            left.push({ what, why: keys.size >= DRAFTS_KEPT ? setDraft.refuses.full : unreadable });
            continue;
          }
          try {
            await caller.call(setDraft, { ...draft, onlyNew: true });
            keys.add(key);
          } catch (error) {
            if (!(error instanceof Refusal) || !["full", "exists"].includes(error.code)) throw error;
            left.push({ what, why: error.says });
          }
        }
      } finally {
        if (!context.signal.aborted) await context.own.call(rememberDrafts, { keys: [...keys], report: { taken: keys.size, left: left.slice(0, 500) } });
      }
      return { things: [section({ taken: keys.size, left: left.slice(0, 500) })] };
    } },
    rememberDrafts(tx: Tx, { keys, report }: Of<typeof rememberDrafts.input>) {
      const key = savedFor(context.me);
      for (const receipt of keys) if (!tx.get(things, receipt)) tx.create(things, { at: tx.now, taken: 1, left: [] }, { key: receipt });
      if (tx.get(things, key)) tx.change(things, key, { at: tx.now, ...report });
      else tx.create(things, { at: tx.now, ...report }, { key });
    },
  };
}
