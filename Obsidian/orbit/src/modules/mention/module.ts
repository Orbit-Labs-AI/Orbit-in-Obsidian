import { mentionLinks } from "../../contracts/mention-links.ts";
import { canonical, isWhole, mentionModule, openMention, scrubMentionLinks, showPlace, putAway, refusals, requestKey, sendings, unlinkMention, type Asker, type MentionReads, type RequestKey, type Sending } from "../../contracts/mention.ts";
import type { NotePanelsCode, TriggerCode } from "../../contracts/editor.ts";
import { implement, Refusal, type Draw, type Key, type Of } from "../../kernel/index.ts";
import { state, type Live } from "../../ui/index.ts";
import { NoteInbox } from "./inbox.ts";
import { drawConversion } from "./convert/dialog.ts";
import { conversion } from "./convert/index.ts";
import { createMentionEraseCopy } from "./erase-copies.ts";
import { mentionPart } from "./convert/part.ts";
import type { FieldBox } from "./box.ts";
import { buttons } from "./buttons.ts";
import { Names, nowhere } from "./names.ts";
import { openAskBoxOp } from "./note-box.ts";
import { mentionFieldOps } from "./ops.ts";
import type { Places } from "./places/index.ts";
import { reader } from "./reads.ts";
import { resend } from "./resend.ts";
import type { Team } from "./team.ts";
import { skills, type SourceBook } from "./sources.ts";
import { Asking, type Around, type Review } from "./ask.ts";
import { gone, keptBy, sendingOf, sourceOf, standing } from "./sendings.ts";
import { unclearLintCode } from "./unclear.ts";

const refuse = (code: keyof typeof refusals): never => { throw new Refusal(code, refusals[code]); };

const shut: TriggerCode = { find: () => [], show: () => undefined, text: () => undefined };
const noPanels: NotePanelsCode = { watch: () => () => undefined };
const emptyDraw: Draw = () => undefined;

export interface Front extends Review {
  readonly list: TriggerCode<any>;
  readonly card: MentionReads["open"];
  readonly askBox?: Draw;
  everyone(): string;
  openName(target: Of<typeof openMention.input>["target"]): Promise<boolean>;
  readonly panels: NotePanelsCode;
  by(asker: Asker): void;
  box(asker: Asker): FieldBox;
  readonly line: Asker["line"];
}

export const createMentionModule = (
  around: Around,
  front?: Front,
  names: Live<Names> = state(new Names([], false)),
  places?: Places,
  team?: Team,
  sources?: SourceBook,
) => implement(mentionModule, context => {
  const only = new Asking(around, keptBy(work => context.work.run({ lane: "now" }, work), context));
  const paying: Front["paying"] = front?.paying ?? ((_key, _press, work) => work());
  const asAsker = (review?: Review): Asker => Object.freeze<Asker>({
    get box() {
      if (!box) throw new Refusal("off", { zh: "这里没有输入框", en: "There is no field here" });
      return box;
    },
    terms: () => only.terms(),
    line: (asks, place) => front?.line(asks, place) ?? (() => undefined),
    send: from => paying(from.key, from.press, () => only.send(from, review)).finally(() => box?.look()),
    again: (key, terms, signal, press) => paying(key, press, () => only.again(key, terms, signal, review)).finally(() => box?.look()),
    discard: key => only.discard(key).finally(() => box?.look()),
    unfinished: () => only.unfinished(),
  });
  const asker = asAsker(), box = front?.box(asker);
  front?.by(asker);
  const reads = reader(() => names.peek(), front?.card, places?.look(context));
  const inbox = new NoteInbox(context, team, names);
  const lint = unclearLintCode(() => names.peek(), eye => places ? places.look(eye) : nowhere, tell => names.subscribe(() => tell(null)));
  const fieldOps = mentionFieldOps(context, asAsker(front), around);
  return {
    gives: {
      "mention.convert-dialog": drawConversion(context),
      "mention.erase-copies": createMentionEraseCopy(context),
      "mention.on-message": {
        rows(item, stay, show) {
          const update = () => {
            show([...stay.all(sendings)].filter(row => sourceOf(sendingOf(row)) === item).map(row => ({ key: row.key, title: "" })));
          };
          const stop = stay.live(sendings, {}, update);
          update();
          return stop;
        },
        draw(screen, stay) {
          if (!screen.el || !box) return;
          const { item } = screen.input as { readonly item: Key };
          const stop = box.under(item, screen.el);
          const over = AbortSignal.any([screen.signal, stay.signal]);
          if (over.aborted) { stop(); return; }
          over.onabort = () => { over.onabort = null; stop(); };
        },
      },
      "mention.on-task": mentionPart,
      "mention.asker": asker, "mention.at": front?.list ?? shut, "mention.waiting": front?.panels ?? noPanels,
      "mention.reader": reads,
      "mention.inbox": inbox, "mention.buttons": buttons(names, reads.open, front?.everyone),
      "mention.skills": skills(context),
      "mention.ask-box": front?.askBox ?? emptyDraw, "mention.unclear": lint,
    },
    operations: {
      ...conversion(context, places),
      ...fieldOps,
      scrubMentionLinks(tx, { links }) {
        if (tx.by.agent || tx.by.person !== context.me) throw new Refusal("not-allowed", scrubMentionLinks.refuses["not-allowed"]);
        let scrubbed = 0;
        for (const link of links) {
          const row = tx.get(mentionLinks, link);
          if (!row || row.person !== tx.by.person || !row.task && !row.anchor && !row.words) continue;
          tx.do(unlinkMention, { link });
          scrubbed += 1;
        }
        return { scrubbed };
      },
      async listTargets(input, eye) {
        return sources ? sources.listTargets(input, eye) : { entries: [] };
      },
      openAskBox: openAskBoxOp(context),
      async listPlaces(input, eye) {
        return places ? places.list(input, eye) : { places: [], scanned: 0 };
      },
      async showPlace({ block }, eye) {
        if (!await places?.show(block, eye)) throw new Refusal("missing", showPlace.refuses.missing);
      },
      rememberCall: inbox.remember,
      resendMentions: resend(context, team, reads),
      async openMention({ target }) {
        if (!await front?.openName(target)) throw new Refusal("missing", openMention.refuses.missing);
      },
      putAwayRequest(tx, { request, at }) {
        if (!tx.get(putAway, request)) tx.create(putAway, { at }, { key: request });
      },
      showRequest(tx, { request }) {
        tx.delete(putAway, request);
      },
      storeSending(tx, { key, asks, source, at, until }) {
        const [first] = asks;
        if (!first || new Set(asks.map(({ request }) => request)).size !== asks.length || !asks.every(ask => ask.asker === first.asker && ask.request === requestKey(key, ask.to) && isWhole(ask))) return refuse("invalid");
        if (first.asker !== around.me()) return refuse("other-person");
        const next: Sending = { key, asks: asks as Sending["asks"], source, at, until }, there = tx.get(sendings, key);
        if (there) { if (canonical(sendingOf(there)) !== canonical(next)) refuse("stored"); return; }
        const already = gone(next, around);
        if (already) refuse(already);
        tx.create(sendings, { asks, source, at, until }, { key });
      },
      settleSending(tx, { key }) {
        const there = tx.get(sendings, key);
        if (!there) return;
        if (there.asks[0]?.asker !== around.me()) refuse("other-person");
        const is = standing(sendingOf(there), around);
        if (is !== "finished" && is !== "draft") refuse("open");
        tx.delete(sendings, key);
      },
    },
  };
});
