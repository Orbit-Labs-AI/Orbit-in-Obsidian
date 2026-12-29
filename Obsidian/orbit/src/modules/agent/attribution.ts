import type { Happened, HappenedSource } from "../../contracts/activity.ts";
import { BUILT_IN, creditActivity, describeAttribution, requests } from "../../contracts/agent.ts";
import { answers, type KeptAnswer } from "../../contracts/answer.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import { digest, type Context, type Eye, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";

const ASSISTED_BY = /^Assisted-by:[ \t]*([^\r\n]+)$/im;
const AGENT_PAGE = /(?:^|\/)(?:agents|orbit\/agents)\/([^/]+)(?:\/|$)/i;
const CLEAN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export interface ParsedTrailer {
  readonly agent: string;
  readonly model: string | null;
}

function cleanToken(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const cleaned = value.normalize("NFC").replace(CLEAN, "").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

export function parseAssistedBy(text: string | null | undefined): ParsedTrailer | null {
  if (!text) return null;
  const match = ASSISTED_BY.exec(text);
  if (!match?.[1]) return null;
  const raw = match[1].trim();
  if (!raw) return null;
  const sep = raw.includes(":") ? ":" : raw.includes("/") ? "/" : null;
  if (!sep) {
    const agent = cleanToken(raw, 80);
    return agent ? { agent, model: null } : null;
  }
  const index = raw.indexOf(sep);
  const agent = cleanToken(raw.slice(0, index), 80);
  const model = cleanToken(raw.slice(index + 1), 200);
  if (!agent) return null;
  return { agent, model };
}

export function agentFromPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const normalized = path.replace(/\\/g, "/").trim();
  const match = AGENT_PAGE.exec(normalized);
  return cleanToken(match?.[1], 80);
}

function agentDisplay(agent: string): string {
  return agent === BUILT_IN ? "AlphainO" : agent;
}

function formatWithModel(zh: string, en: string, model: string | null): { readonly zh: string; readonly en: string } {
  if (!model) return { zh, en };
  return { zh: `${zh}（${model}）`, en: `${en} (${model})` };
}

export function agentCounted(context: Context): CountedSource {
  return {
    read(look) {
      const found: Counted[] = [];
      const answerByRequest = new Map<string, KeptAnswer>();
      for (const row of look.all(answers)) answerByRequest.set(row.request, row);
      for (const row of look.all(requests)) {
        const owner = row.$.made.by?.person ?? context.me;
        if (context.workspace.kind === "solo" && owner !== context.me) continue;
        const answer = answerByRequest.get(row.request);
        const agentId = answer?.agent.id ?? BUILT_IN;
        const model = answer?.agent.model ?? row.terms?.model ?? undefined;
        const by = { person: owner, agent: { id: agentId, ...(model ? { model } : {}) } };
        const started = did("agent.assisted-requests", { ...row.$.made, by }, row.$);
        if (started) found.push(started);
        if (row.state === "answered") {
          const finished = did("agent.assisted-answers", { ...row.$.last, by }, row.$);
          if (finished) found.push(finished);
        }
      }
      return found;
    },
  };
}

export function agentHappened(context: Context): HappenedSource {
  return {
    read(look, { before, record, until, visit, most }) {
      const lines: Happened[] = [];
      const answerByRequest = new Map<string, KeptAnswer>();
      for (const row of look.all(answers)) answerByRequest.set(row.request, row);
      for (const row of look.all(requests)) {
        if (row.$.private && look.by.agent) continue;
        if (record && record !== row.request && !row.on.includes(record) && row.answer !== record) continue;
        const owner = row.$.made.by?.person ?? context.me;
        if (context.workspace.kind === "solo" && owner !== context.me) continue;
        const at = row.$.last.at ?? row.$.made.at;
        if (!at || (until && at < until)) continue;
        const line = `agent:${digest(JSON.stringify([row.request, row.state, at]))}`;
        if (before && (at > before.at || (at === before.at && line >= before.line))) continue;
        const answer = answerByRequest.get(row.request);
        const agentId = answer?.agent.id ?? BUILT_IN;
        const model = answer?.agent.model ?? row.terms?.model ?? null;
        const who = formatWithModel(agentDisplay(agentId), agentDisplay(agentId), model);
        const says = row.state === "answered"
          ? { zh: `${who.zh} 完成了回答`, en: `${who.en} answered` }
          : row.state === "stopped"
            ? { zh: `${who.zh} 的请求已停止`, en: `${who.en} request stopped` }
            : row.state === "failed"
              ? { zh: `${who.zh} 未完成请求`, en: `${who.en} did not finish` }
              : { zh: `${who.zh} 正在处理请求`, en: `${who.en} is working` };
        const event = row.state === "answered"
          ? "agent.answered"
          : row.state === "stopped"
            ? "agent.stopped"
            : row.state === "failed"
              ? "agent.failed"
              : "agent.working";
        lines.push({
          line,
          at,
          by: { person: owner, agent: agentId },
          from: owner === context.me ? "here" : "others",
          event,
          says,
          item: row.answer ?? row.on[0] ?? row.request,
          part: null,
          place: null,
          path: null,
          title: who.en,
          under: null,
          times: 1,
          first: row.$.made.at ?? null,
          concerns: owner === context.me,
          fresh: Boolean(visit && at > visit.at),
          private: Boolean(row.$.private),
        });
      }
      lines.sort((a, b) => (a.at === b.at ? (a.line > b.line ? -1 : 1) : a.at > b.at ? -1 : 1));
      return { lines: lines.slice(0, most), end: lines.length <= most, since: null };
    },
  };
}

export function creditActivityHandler(context: Context) {
  return (input: Of<typeof creditActivity.input>, eye: Eye): Of<typeof creditActivity.output> => {
    const solo = context.workspace.kind === "solo";
    const allowedPerson = (raw: string | null | undefined): string | null => {
      const cleaned = cleanToken(raw, 80);
      if (!cleaned) return null;
      return solo && cleaned !== context.me ? null : cleaned;
    };

    if (input.request) {
      const row = eye.get(requests, input.request);
      if (row) {
        const owner = allowedPerson(row.$.made.by?.person ?? context.me);
        const answer = eye.get(answers, input.request);
        const agent = cleanToken(answer?.agent.id ?? BUILT_IN, 80) ?? BUILT_IN;
        const model = cleanToken(answer?.agent.model ?? row.terms?.model, 200);
        const who = formatWithModel(agentDisplay(agent), agentDisplay(agent), model);
        return {
          source: "agent",
          assisted: true,
          person: owner,
          agent,
          model,
          reason: "request",
          says: { zh: `由 ${who.zh} 协助完成`, en: `Assisted by ${who.en}` },
        };
      }
    }

    const parsedTrailer = parseAssistedBy(input.text);
    const pageAgent = agentFromPath(input.path);
    const givenAgent = cleanToken(input.agent, 80);
    const givenModel = cleanToken(input.model, 200);
    const person = allowedPerson(input.person ?? (solo ? context.me : null));

    if (parsedTrailer) {
      const model = givenModel ?? parsedTrailer.model;
      const who = formatWithModel(agentDisplay(parsedTrailer.agent), agentDisplay(parsedTrailer.agent), model);
      return {
        source: "agent",
        assisted: true,
        person,
        agent: parsedTrailer.agent,
        model,
        reason: "trailer",
        says: { zh: `由 ${who.zh} 协助修改`, en: `Assisted by ${who.en}` },
      };
    }

    if (pageAgent) {
      const who = formatWithModel(agentDisplay(pageAgent), agentDisplay(pageAgent), givenModel);
      return {
        source: "agent",
        assisted: true,
        person,
        agent: pageAgent,
        model: givenModel,
        reason: "agent-page",
        says: { zh: `在 ${who.zh} 笔记中记录的修改`, en: `Change in ${who.en} notes` },
      };
    }

    if (givenAgent) {
      const who = formatWithModel(agentDisplay(givenAgent), agentDisplay(givenAgent), givenModel);
      return {
        source: "agent",
        assisted: true,
        person,
        agent: givenAgent,
        model: givenModel,
        reason: "stamp",
        says: { zh: `由 ${who.zh} 协助修改`, en: `Assisted by ${who.en}` },
      };
    }

    if (input.fromOutside) {
      return {
        source: "outside",
        assisted: false,
        person: null,
        agent: null,
        model: null,
        reason: "outside",
        says: { zh: "来自 Orbit 之外的修改", en: "Changed from outside Orbit" },
      };
    }

    return {
      source: "own",
      assisted: false,
      person,
      agent: null,
      model: null,
      reason: "person",
      says: { zh: solo ? "本人手动修改" : "成员手动修改", en: solo ? "Written by you" : "Written by a member" },
    };
  };
}

export function describeAttributionHandler(context: Context, getIdentity: () => Promise<IdentityReads | undefined> | IdentityReads | undefined) {
  return async (input: Of<typeof describeAttribution.input>, eye: Eye): Promise<Of<typeof describeAttribution.output>> => {
    const identity = await getIdentity();
    const solo = context.workspace.kind === "solo";
    const parsedTrailer = parseAssistedBy(input.trailer);
    const agentId = cleanToken(input.agent, 80) ?? parsedTrailer?.agent ?? null;
    const model = cleanToken(input.model, 200) ?? parsedTrailer?.model ?? null;
    const rawPerson = cleanToken(input.person, 80);
    const visiblePerson = solo && rawPerson && rawPerson !== context.me ? null : rawPerson;

    const named = nameAuthor(
      {
        person: visiblePerson ?? context.me,
        ...(agentId ? { agent: { id: agentId, ...(model ? { model } : {}) } } : {}),
      },
      {
        me: context.me,
        workspace: context.workspace.kind,
        device: context.device,
        identity,
        nameOf: id => eye.nameOf(id as never),
      },
    );

    const baseWords = visiblePerson || !solo
      ? authorLabel(named)
      : agentId
        ? named.name
        : (["我", "Me"] as const);
    const personWords = named.kind === "agent"
      ? (named.behalf ?? (visiblePerson === context.me ? (["我", "Me"] as const) : null))
      : visiblePerson
        ? named.name
        : null;
    const agentText = agentId ? named.name[1] : null;
    const personText = solo
      ? (visiblePerson === context.me ? personWords?.[1] ?? "Me" : null)
      : (personWords?.[1] ?? null);

    const label = agentId
      ? formatWithModel(baseWords[0], baseWords[1], model)
      : { zh: baseWords[0], en: baseWords[1] };

    const kindZh = input.kind === "comment" ? "评论" : input.kind === "message" ? "消息" : "修改";
    const kindEn = input.kind === "comment" ? "comment" : input.kind === "message" ? "message" : "edit";

    const tags: { kind: "agent" | "model" | "person"; text: string }[] = [];
    if (agentId && model) tags.push({ kind: "model", text: `@${agentId}/${model}` });
    if (agentId) tags.push({ kind: "agent", text: `@${agentText ?? agentDisplay(agentId)}` });
    if (personText) tags.push({ kind: "person", text: `@${personText}` });

    const summary = agentId
      ? {
          zh: personWords
            ? `由 ${label.zh} 代表 ${personWords[0]} 完成的${kindZh}`
            : `由 ${label.zh} 完成的${kindZh}`,
          en: personWords
            ? `${kindEn[0]!.toUpperCase()}${kindEn.slice(1)} by ${label.en} for ${personWords[1]}`
            : `${kindEn[0]!.toUpperCase()}${kindEn.slice(1)} by ${label.en}`,
        }
      : {
          zh: `由 ${label.zh} 完成的${kindZh}`,
          en: `${kindEn[0]!.toUpperCase()}${kindEn.slice(1)} by ${label.en}`,
        };

    return {
      assisted: Boolean(agentId),
      person: personText,
      agent: agentText,
      model: agentId ? model : null,
      label,
      summary,
      tags,
    };
  };
}
