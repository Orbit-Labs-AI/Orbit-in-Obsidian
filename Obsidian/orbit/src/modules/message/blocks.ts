import type { Filter } from "../../contracts/board.ts";
import type { Here, KindCode, ListPart, ListRow, Said, Shown, Values } from "../../contracts/component.ts";
import { openItem } from "../../contracts/detail.ts";
import { listMessages, messageFields, type Line } from "../../contracts/message.ts";
import type { Of } from "../../kernel/index.ts";
import { both, dayOnPaper, dayWords, say } from "../../shared/block/say.ts";
import { choices, names, text as textValue, whole } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";

type MessageList = Of<typeof listMessages.output>;

const STATUS_OPTIONS = [
  { id: "unread", words: words("Unread", "未读"), also: ["new"] },
  { id: "days", words: words("Read", "已读"), also: ["read", "archived", "已归档"] },
  { id: "sent", words: words("Sent", "已发送") },
] as const;

const commonLines = {
  status: { words: words("Status", "状态"), also: ["state"], takes: choices(STATUS_OPTIONS) },
  note: { words: words("Note", "笔记"), also: ["page", "about"], takes: names("note", words("a note", "笔记")) },
  author: { words: words("Sender", "发送者"), also: ["from", "by", "来自"], takes: names("person", words("a person or agent", "成员或 Agent")) },
  search: { words: words("Search", "搜索"), also: ["words", "关键词"], takes: textValue(200) },
  limit: { words: words("Limit", "数量"), also: ["max", "最多"], takes: whole(1, 50), look: true as const },
};

function filterParts(filter: Filter | undefined): { readonly invert: boolean; readonly values: readonly (string | null)[] } | null {
  if (!filter) return null;
  if (Array.isArray(filter)) return { invert: false, values: filter };
  if ("not" in filter && Array.isArray(filter.not)) return { invert: true, values: filter.not };
  return null;
}

function matchesStatus(line: Line, here: Here, id: string): boolean {
  if (id === "unread") return !line.read;
  if (id === "days") return line.read;
  if (id === "sent") return !line.automatic && line.from !== null && line.from.person === here.me && line.from.agent === null;
  return false;
}

function matchesPersonToken(person: string, agent: string | null, token: string, here: Here): boolean {
  if (token === "me") return person === here.me && agent === null;
  if (token === "my agents") return person === here.me && agent !== null;
  if (agent !== null && token === `${person}/${agent}`) return true;
  if (agent === null && token === person) return true;
  if (agent !== null && token === agent) return true;
  return person === token;
}

function matchesAuthor(line: Line, filter: Filter | undefined, here: Here): boolean {
  const parsed = filterParts(filter);
  if (!parsed) return true;
  const hit = parsed.values.some(token => {
    if (token === null) return line.automatic || line.from === null;
    if (line.automatic || line.from === null) return false;
    return matchesPersonToken(line.from.person, line.from.agent, token, here);
  });
  return parsed.invert ? !hit : hit;
}

function matchesRecipients(line: Line, filter: Filter | undefined, here: Here): boolean {
  const parsed = filterParts(filter);
  if (!parsed) return true;
  const hit = parsed.values.some(token => {
    if (token === null) return line.to.length === 0;
    return line.to.some(one => {
      if (one.to === "everyone") return token === "everyone" || token === "*";
      if (one.to === "person") return matchesPersonToken(one.person, null, token, here);
      if (one.to === "agent") return matchesPersonToken(one.person, one.agent, token, here);
      return token === "my agents" ? one.person === here.me : one.person === token;
    });
  });
  return parsed.invert ? !hit : hit;
}

function matchesStatusFilter(line: Line, filter: Filter | undefined, here: Here): boolean {
  const parsed = filterParts(filter);
  if (!parsed) return true;
  const hit = parsed.values.some(token => token !== null && matchesStatus(line, here, token));
  return parsed.invert ? !hit : hit;
}

function senderFact(line: Line, here: Here): string {
  if (line.automatic) return "Orbit";
  if (!line.from) return say(here, "Orbit", "Orbit");
  if (line.from.agent) {
    const key = `${line.from.person}/${line.from.agent}`;
    const called = here.nameOf(key);
    return called !== key ? called : line.from.agent;
  }
  return line.from.person === here.me ? say(here, "Me", "我") : here.nameOf(line.from.person);
}

function dayFact(iso: string, here: Here): Said {
  const day = iso.slice(0, 10);
  return both(dayWords(day, here, true), dayOnPaper(day, here));
}

function resolvedNoteTarget(filter: Filter | undefined, here: Here): string | undefined {
  const parsed = filterParts(filter);
  if (!parsed || parsed.invert) return undefined;
  const concrete = parsed.values.filter((v): v is string => typeof v === "string");
  if (concrete.length !== 1) return undefined;
  const only = concrete[0]!;
  if (only === "this note") return here.note ?? undefined;
  return only;
}

export const messagesKindCode: KindCode<Values, MessageList> = {
  lines: {
    ...commonLines,
    to: { words: words("Recipient", "收件人"), also: ["for", "发给"], takes: names("person", words("a person or agent", "成员或 Agent")) },
  },
  linesAlone: {
    ...commonLines,
  },
  wants(values, here) {
    const statusFilter = filterParts(values["status"] as Filter | undefined);
    const singleStatus = statusFilter && !statusFilter.invert && statusFilter.values.length === 1 ? statusFilter.values[0] : undefined;
    const search = typeof values["search"] === "string" ? values["search"] : undefined;
    const note = resolvedNoteTarget(values["note"] as Filter | undefined, here);
    const limit = typeof values["limit"] === "number" ? values["limit"] : 20;
    const needsLocalFilter = Boolean(values["author"] || (here.workspace === "team" && values["to"]) || (statusFilter && singleStatus !== "unread" && singleStatus !== "sent"));
    return {
      ask: {
        read: listMessages,
        with: {
          ...(singleStatus === "unread" ? { unread: true } : {}),
          ...(singleStatus === "sent" ? { of: "from-me" } : {}),
          ...(search ? { words: search } : {}),
          ...(note ? { note } : {}),
          most: needsLocalFilter ? Math.min(100, Math.max(limit * 4, 50)) : limit,
        },
      },
    };
  },
  shows(values, { answer }, here, title): Shown {
    const statusFilter = values["status"] as Filter | undefined;
    const authorFilter = values["author"] as Filter | undefined;
    const toFilter = here.workspace === "team" ? (values["to"] as Filter | undefined) : undefined;
    const limit = typeof values["limit"] === "number" ? values["limit"] : 20;

    const filtered = answer.messages
      .filter(line => matchesStatusFilter(line, statusFilter, here))
      .filter(line => matchesAuthor(line, authorFilter, here))
      .filter(line => matchesRecipients(line, toFilter, here))
      .slice(0, limit);

    const rows: ListRow[] = filtered.map(line => {
      const facts: ListRow["facts"][number][] = [{ text: senderFact(line, here) }];
      if (line.at) facts.push({ text: dayFact(line.at, here) });
      return {
        id: line.message,
        text: line.title,
        level: 0,
        state: line.read ? "done" : "open",
        status: line.read ? say(here, "Read", "已读") : say(here, "Unread", "未读"),
        facts,
        ...(!here.archived ? { open: { does: openItem.id, with: { item: line.message } } } : {}),
      };
    });

    const listPart: ListPart = {
      part: "list",
      head: messageFields.title[here.language],
      facts: [],
      statusSaid: false,
      groups: [{ name: null, count: rows.length, rows }],
    };

    const countText = say(here, `${rows.length} ${rows.length === 1 ? "message" : "messages"}`, `共 ${rows.length} 条消息`);
    const privacyNote = say(here, "Everybody sees only his own messages here.", "每个人在这里只看到自己的消息。");

    return {
      title,
      says: countText,
      parts: rows.length ? [listPart] : [],
      ...(rows.length ? {} : { empty: say(here, "No message fits.", "没有符合的消息。") }),
      notes: [privacyNote],
      alive: true,
    };
  },
};
