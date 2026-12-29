import { personOfLogin } from "../../contracts/identity.ts";
import { limits, messages, oldMessageWriter, type Recipient } from "../../contracts/message.ts";
import { reportSources, type OldKind, type OldSource, type PersonalReports, type Reading } from "../../contracts/old-records.ts";
import type { Context, Key, Name, Values } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";
import { readOld, type AsideWhy, type OldFile, type OldMessage, type OldName } from "./old-format.ts";
import { deriveTitle } from "./words.ts";

const reason: Record<AsideWhy, Name> = {
  unreadable: { en: "The message file could not be read.", zh: "无法读取消息文件。" },
  "too-large": { en: "The old message file is too large to read safely.", zh: "旧消息文件过大，无法安全读取。" },
  garbled: { en: "An old message or address is incomplete.", zh: "旧消息或收件人记录不完整。" },
  "newer-version": { en: "This message uses a newer format.", zh: "这条消息使用了更新的格式。" },
  "does-not-fit": { en: "The address does not match the message. Nobody was notified.", zh: "收件人与消息不符，没有通知任何人。" },
  "two-texts": { en: "Two records for this message disagree.", zh: "这条消息有两份不一致的记录。" },
  alone: { en: "The message for this address was not found.", zh: "找不到这份收件人记录对应的消息。" },
};

const teamPath = /^(?:Agent\/)?Collaboration\/records\/(notices|notice-addresses)\//i;
const statePath = /^Orbit\/data\/state\/notify--([\da-f-]+)\.json$/;
const deviceId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;

function written({ login, agent }: OldName) {
  if (agent === null) return login;
  return login + " / " + (agent === "all" ? "*" : agent.program + " / " + agent.model);
}

function target({ login, agent }: OldName, personal: boolean): Recipient[] {
  if (personal) return [{ to: "person", person: "me" }];
  if (login === "*") return agent === null ? [{ to: "everyone" }] : [];
  const person = personOfLogin(login);
  if (agent === null) return [{ to: "person", person }];
  if (agent === "all" || agent.program.length > 76) return [];
  return [{ to: "agent", person, agent: "old:" + agent.program }];
}

type Stored = Map<string, { read: boolean; at: number; device: string }>;
function readMarks(path: string, text: string, marks: Stored) {
  const device = statePath.exec(path)?.[1];
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { return false; }
  if (!device || !deviceId.test(device) || !plain(data) || data["schema"] !== 1 || data["namespace"] !== "notify" ||
      data["device"] !== device || !plain(data["entries"])) return false;
  for (const [key, pair] of Object.entries(data["entries"])) {
    if (!/^r:[a-f0-9]{64}$/.test(key) || !Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[1]) || pair[1] <= 0) continue;
    const id = key.slice(2), old = marks.get(id);
    if (!old || old.at < pair[1] || old.at === pair[1] && old.device < device) marks.set(id, { read: pair[0] === 1, at: pair[1], device });
  }
  return true;
}

async function reading(source: OldSource, message: OldMessage, marks: Stored, receipt: unknown): Promise<Reading<typeof messages>> {
  const personal = source.edition === "personal";
  const { key, at, until, by, about, text, title, files } = message;
  const to = message.to.is === "known" ? message.to.names.flatMap(name => target(name, personal)) : [];
  const labels = message.to.is === "open" ? [...message.to.logins] : message.to.names.filter(name => name.agent !== null).map(written);
  const late = !personal && to.length > 0 && !!source.movedAt && Date.parse(at) > Date.parse(source.movedAt);
  const refs: Key[] = [], words: string[] = [];
  const add = (id: Key | null, raw: string) => {
    if (id && id.length <= 400 && refs.length < limits.about) refs.push(id);
    else words.push(raw);
  };
  for (const path of about.paths) {
    await source.ensure?.(path, at);
    add(source.file(path, at), path);
  }
  for (const task of about.tasks) add(`task:${task}`, task);
  for (const decision of about.decisions) add(`decision:${decision}`, decision);
  const delivery = receipt === "submitted" || receipt === "pending" || receipt === "failed" || receipt === "read" ? receipt : null;
  const read = personal ? marks.get(key.slice(8))?.read ?? (receipt === "read" || receipt === true) : !late;
  const values: Values<typeof messages> = {
    to, title: title || deriveTitle(undefined, text), said: { text, names: [] }, automatic: false, about: [...new Set(refs)],
    asWritten: {
      to: labels, sure: message.to.is === "known", late, with: message.with.map(written), about: words, read,
      ...(until && { until }), ...(delivery && { delivery }),
    },
  };
  return {
    key, private: personal || files.some(file => source.private(file)) || about.paths.some(path => source.private(path)),
    record: { from: source.edition + ":message", edition: source.edition, place: files[0]!, by, at, made: { by, at }, values },
  };
}

export function oldMessages(context: Pick<Context, "items">): OldKind<typeof messages> {
  return {
    feature: "message.old-messages", writer: oldMessageWriter,
    accepts: path => teamPath.test(path),
    inspects: path => statePath.test(path),
    async *read(source) {
      const files: OldFile[] = [], marks: Stored = new Map();
      const collect = (path: string, text: string | null) => {
        const kind = teamPath.exec(path)?.[1]?.toLowerCase();
        if (kind) files.push({ path, text, kind: kind === "notices" ? "notice" : "address" });
      };
      for await (const { path, text } of source.files(undefined, path => collect(path, null))) {
        if (source.edition === "team") collect(path, text);
        else if (statePath.test(path) && !readMarks(path, text, marks)) {
          yield { remark: { is: "garbled", path, says: reason.garbled, words: text }, unread: true, private: true };
        }
      }
      if (source.edition === "personal" && source.device) {
        let reports: Promise<PersonalReports> | undefined;
        const stop = context.items(reportSources, items => {
          reports = items.find(item => item.module === "notify" && item.id === "notify.personal-reports")?.load();
        });
        stop();
        if (!reports) {
          yield { remark: { is: "unreadable", path: "orbit-notify", says: reason.unreadable }, unread: true, private: true };
          return;
        }
        const readReports = await reports;
        for (const file of await readReports(source.device)) files.push({ kind: "reports", ...file });
      }
      const decoded = readOld(files);
      const raw = new Map(files.map(file => [file.path, file]));
      for (const { why, path, entry } of decoded.aside) {
        const text = raw.get(path)?.text;
        yield {
          remark: { is: why, says: reason[why], path, ...(text !== null && text !== undefined && { words: text }), ...(entry !== undefined && { field: "notices." + entry }) },
          private: true, unread: true,
        };
      }
      for (const message of decoded.messages) {
        await source.pause();
        yield await reading(source, message, marks, decoded.receipts.get(message.key.slice(8)));
      }
    },
  };
}
