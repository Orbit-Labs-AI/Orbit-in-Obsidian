import { draftChanged, fields, type ComposerHandle, type ComposerOptions, type PickedItem } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads, type Member } from "../../contracts/identity.ts";
import {
  addressKey, asking, recipients as mentionRecipients,
  type AgentRef, type Asker, type AskingField, type Recipient as MentionRecipient, type Wish,
} from "../../contracts/mention.ts";
import {
  createMessage, draftOf, drafts, limits, messageOf, messageRefusals, messages, setDraft,
  type CoSender, type Message, type Recipient,
} from "../../contracts/message.ts";
import { surroundings } from "../../contracts/services.ts";
import { digest, Refusal, type Context, type Draw, type Json, type Name } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import {
  ActionRow, Advanced, Button, fill, h, mount, Native, people, Picker, popover, screens, sentence, state, TextField, toast,
  type Language, type Life, type State, type Words,
} from "../../ui/index.ts";
import {
  dedupeRecipients, defaultRecipients, describeSavedRecipient, discoverSoloRecipients, discoverTeamRecipients, recipientKey, teamParticipants,
  type RecipientChoice, type TeamChoice,
} from "./recipients.ts";
import { nameOfWords, pair, recipientWords, words, type NamingContext } from "./words.ts";

export interface ComposeDeps {
  readonly context: Context;
  readonly identity: () => IdentityReads | undefined;
  readonly members?: () => readonly Member[] | undefined;
}

export interface TravelState {
  readonly is: "only-here" | "on-its-way" | "elsewhere" | "held";
  readonly says: Name;
}

export interface SendOutcome {
  readonly tone: "ink" | "warn";
  readonly text: Words;
}

export interface ShortcutKeyEvent {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
}

function messageDraft(me: string, to?: readonly Recipient[]) {
  return to?.length ? [...draftOf(me), digest(JSON.stringify(to))] as const : draftOf(me);
}

export function draftRecordKey(me: string, to?: readonly Recipient[]): string {
  return JSON.stringify(messageDraft(me, to));
}

export function outcomeOf(was: "posted" | "already", travel: TravelState | undefined, hasCarrier: boolean): SendOutcome {
  if (!hasCarrier || !travel || travel.says.en === "No sync service is connected") {
    return { tone: "ink", text: was === "already" ? words.alreadyPlain : words.postedPlain };
  }
  if (travel.is === "held") {
    return {
      tone: "warn",
      text: fill(was === "already" ? words.alreadyHeld : words.postedHeld, { why: pair(travel.says) }),
    };
  }
  if (travel.is === "elsewhere") {
    return { tone: "ink", text: was === "already" ? words.alreadyArrived : words.postedArrived };
  }
  if (travel.is === "on-its-way") {
    return { tone: "ink", text: was === "already" ? words.alreadyOnItsWay : words.postedOnItsWay };
  }
  return { tone: "ink", text: was === "already" ? words.alreadyOnlyHere : words.postedOnlyHere };
}

export function isSendShortcut(event: ShortcutKeyEvent, isMac: boolean): boolean {
  if (event.isComposing || event.key !== "Enter" || event.altKey || event.shiftKey) return false;
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

export function scrollToReveal(bottom: number, visibleBottom: number, gap = 8): number {
  return Math.max(0, Math.ceil(bottom - visibleBottom + gap));
}

export function parseDaysInput(
  raw: string,
): { readonly ok: true; readonly days: number | null } | { readonly ok: false; readonly error: Words } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, days: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: words.daysInvalid };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1 || value > limits.days) {
    return { ok: false, error: words.daysInvalid };
  }
  return { ok: true, days: value };
}

function targetOf(value: string): Json | null {
  try {
    const parsed = JSON.parse(value) as { readonly target?: { readonly to?: Json } };
    return parsed.target && typeof parsed.target.to === "string" ? (parsed.target as Json) : null;
  } catch {
    return null;
  }
}

export function namesOfPicks(picks: readonly PickedItem[]): readonly { readonly from: number; readonly to: number; readonly target: Json }[] {
  return picks.flatMap(({ from, to, value }) => {
    const target = targetOf(value);
    return target ? [{ from, to, target }] : [];
  });
}

function isMacWindow(win: Window | null | undefined): boolean {
  const nav = win?.navigator as (Navigator & { readonly userAgentData?: { readonly platform?: string } }) | undefined;
  const platform = nav?.userAgentData?.platform ?? nav?.platform ?? nav?.userAgent ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

function normalizeSoloRecipient(one: Recipient, me: string): Recipient {
  if (one.to === "agent") return { to: "agent", person: me, agent: one.agent };
  if (one.to === "person") return { to: "person", person: me };
  return one;
}

function expandInitialRecipient(one: Recipient, idReads: IdentityReads | undefined, me: string, alone: boolean): readonly Recipient[] {
  if (one.to !== "agents-of") return [alone ? normalizeSoloRecipient(one, me) : one];
  const mineIds = idReads ? new Set(idReads.mine()) : undefined;
  const isMine = alone || one.person === me || Boolean(mineIds?.has(one.person));
  const out: Recipient[] = [];
  if (isMine) {
    for (const local of idReads?.localAgents() ?? []) {
      const id = local.id.trim();
      if (id) out.push({ to: "agent", person: alone ? me : one.person, agent: id });
    }
    for (const remote of idReads?.places() ?? []) {
      const id = remote.agent.trim();
      if (remote.mine && id) out.push({ to: "agent", person: alone ? me : remote.person, agent: id });
    }
  } else {
    for (const remote of idReads?.places() ?? []) {
      const id = remote.agent.trim();
      if (remote.person === one.person && id) out.push({ to: "agent", person: remote.person, agent: id });
    }
  }
  return dedupeRecipients(out, alone);
}

const STUB_STAMP = { act: "", n: 0, device: null, at: "" } as const;

function teamAction<T extends CoSender>(
  kind: "reply" | "invite",
  options: readonly TeamChoice<T>[],
  selected: State<readonly T[]>,
  labelOf: (one: T) => Words,
  language: Language,
) {
  const reply = kind === "reply";
  const title = reply ? words.askReply : words.invite;
  const nameOf = (one: T) => labelOf(one)[language === "zh" ? 0 : 1];
  const chosen = selected.value;
  const names = chosen.map(labelOf);
  const who: Words = [names.map(one => one[0]).join("、"), names.map(one => one[1]).join(", ")];
  return h(Button, {
    icon: reply ? "reply" : "user-plus",
    label: chosen.length ? fill(reply ? words.askedNames : words.invitedNames, { who }) : title,
    onPress: popover({
      title,
      draw: close => people<T>({
        label: nameOfWords(title),
        about: nameOfWords(reply ? words.askHint : words.inviteHint),
        takes: "several",
        most: reply ? limits.to : limits.coSenders,
        nobody: nameOfWords(reply ? words.noReplyNeeded : words.noInvites),
        people: () => options.map(({ recipient }) => ({
          value: recipient,
          name: nameOf(recipient),
          face: { kind: recipient.to },
        })),
        chosen: () => selected.peek(),
        nameOf,
        onApply: ({ add, remove }) => { selected.value = [...selected.peek().filter(one => !remove.includes(one)), ...add]; },
      }, "team", close),
    }),
  });
}

export const composeDialog = ({ context, identity: fallbackIdentity, members }: ComposeDeps): Draw => {
  let draftQueue = Promise.resolve(true);
  return async (screen, stay) => {
    await draftQueue;
    if (screen.signal.aborted || stay.signal.aborted) return;
    const dialog = mount(screen, stay, surface => {
      const { life, ground } = surface;
      const { el } = screen;
      const alone = stay.workspace.kind === "solo";
      const inputTo = (screen.input as { readonly to?: readonly Recipient[] } | undefined)?.to;
      const draftKey = draftRecordKey(stay.me, inputTo);
      const rawDraft = stay.get(drafts, draftKey);
      const savedDraft = rawDraft && (rawDraft.to.length > 0 || rawDraft.title.length > 0 || rawDraft.days != null)
        ? rawDraft
        : undefined;
      const identityNow = state<IdentityReads | undefined>(fallbackIdentity());
      const identityTick = state(0);
      const askerNow = state<Asker | undefined>(undefined);
      if (typeof stay.items === "function") {
        life.own(stay.items(identityReads, items => {
          const item = items[0];
          if (!item) { identityNow.value = fallbackIdentity(); return; }
          if (item.code) { identityNow.value = item.code; return; }
          void item.load().then(code => { if (!life.ended) identityNow.value = code; }, () => {});
        }));
        life.own(stay.items(asking, items => {
          const item = items[0];
          if (!item) { askerNow.value = undefined; return; }
          if (item.code) { askerNow.value = item.code; return; }
          void item.load().then(code => { if (!life.ended) askerNow.value = code; }, () => {});
        }));
      }
      if (typeof stay.on === "function") {
        stay.on(identityChanged, () => { identityTick.value += 1; });
      }

      const liveMessages = surface.live<Message>(messages, { where: (row: Message) => !row.$.private });

      const savedById = new Map<string, Recipient>();
      const rememberRecipients = (list: readonly Recipient[]) => {
        for (const one of list) {
          for (const expanded of expandInitialRecipient(one, identityNow.peek(), stay.me, alone)) {
            savedById.set(recipientKey(expanded, alone), expanded);
          }
        }
      };

      const initialSeed = savedDraft ? savedDraft.to : (inputTo ?? []);
      rememberRecipients(initialSeed);

      const latestChoices = new Map<string, RecipientChoice>();
      const readerLabel = (one: Recipient, naming: NamingContext): Words =>
        (!alone && one.to === "person" ? latestChoices.get(recipientKey(one, false))?.option.label : undefined)
        ?? recipientWords(one, STUB_STAMP, naming);
      const computeChoices = (idReads: IdentityReads | undefined, rows: readonly Message[]): readonly RecipientChoice[] => {
        const discover = alone ? discoverSoloRecipients : discoverTeamRecipients;
        const choices = discover({
          me: stay.me,
          identity: idReads,
          members: members?.(),
          history: rows,
          nameOf: key => stay.nameOf(key),
          language: ground.host.language.peek(),
        });
        latestChoices.clear();
        for (const one of choices) {
          latestChoices.set(one.id, one);
          savedById.set(one.id, one.recipient);
        }
        return choices;
      };

      const startChoices = computeChoices(identityNow.peek(), liveMessages.peek());
      const expandAll = (list: readonly Recipient[]) => dedupeRecipients(
        list.flatMap(one => expandInitialRecipient(one, identityNow.peek(), stay.me, alone)),
        alone,
      );
      const startTo = savedDraft
        ? expandAll(savedDraft.to)
        : inputTo?.length
          ? expandAll(inputTo)
          : defaultRecipients(startChoices);

      const selectedIds = state<string[]>(startTo.map(r => recipientKey(r, alone)));
      const asked = state<readonly Extract<CoSender, { to: "person" }>[]>([]);
      const invited = state<readonly CoSender[]>([]);
      const teamInputs = () => ({
        ...(asked.peek().length && { askReply: asked.peek().map(one => one.person) }),
        ...(invited.peek().length && { with: invited.peek() }),
      });
      const title = state(savedDraft?.title ?? "");
      const titleOpen = state(Boolean(savedDraft?.title));
      const daysText = state(savedDraft?.days != null ? String(savedDraft.days) : String(limits.usualDays));
      const textPicks = state<readonly PickedItem[]>([]);
      const bodyTick = state(0);
      const excludedWake = state<ReadonlySet<string>>(new Set());
      const recipientWishes = state<ReadonlyMap<string, Wish>>(new Map());

      let touched = savedDraft !== undefined || Boolean(inputTo?.length);
      let sent = false;
      let composer: ComposerHandle | undefined;
      const currentRecipients = () => dedupeRecipients(selectedIds.peek().flatMap(id => {
        const one = savedById.get(id);
        return one ? [one] : [];
      }), alone);

      const textCalledAgents = (): readonly MentionRecipient[] => {
        const picks = textPicks.peek();
        const body = composer?.field.text ?? "";
        if (!picks.length || !body) return [];
        return mentionRecipients(picks, parse(body), null, []).to;
      };

      const callableRecipientAgents = (): readonly MentionRecipient[] => {
        const idReads = identityNow.peek();
        const textKeys = new Set(textCalledAgents().map(({ agent }) => addressKey({ to: "agent", ...agent })));
        const excluded = excludedWake.peek();
        const wishes = recipientWishes.peek();
        const out: MentionRecipient[] = [];
        for (const rec of currentRecipients()) {
          if (rec.to !== "agent") continue;
          const key = addressKey({ to: "agent", person: rec.person, agent: rec.agent });
          if (excluded.has(key) || textKeys.has(key)) continue;
          const isLocal = (alone || rec.person === stay.me || Boolean(idReads?.mine().includes(rec.person)))
            && Boolean(idReads?.localAgents().some(a => a.id === rec.agent));
          const choicePlace = latestChoices.get(recipientKey(rec, alone))?.place
            ?? idReads?.places().find(p => (alone ? p.mine : p.person === rec.person) && p.agent === rec.agent);
          if (!isLocal && !choicePlace) continue;
          const saved = wishes.get(key);
          const wish: Wish = isLocal
            ? { model: saved?.model ?? null, thinking: saved?.thinking ?? null }
            : { model: saved?.model ?? null, thinking: saved?.thinking ?? null, at: { device: choicePlace!.device, key: choicePlace!.key } };
          out.push({ agent: { person: rec.person, agent: rec.agent }, wish });
        }
        return out;
      };

      const choicesNow = () => {
        const raw = daysText.peek();
        const parsed = parseDaysInput(raw);
        const days = parsed.ok && parsed.days !== null && String(parsed.days) === raw ? parsed.days : raw;
        return { to: currentRecipients(), title: title.peek(), days };
      };
      let baseline = JSON.stringify(choicesNow());
      let lastQueued = savedDraft ? baseline : "";
      const enqueueDraft = (values?: ReturnType<typeof choicesNow>) => {
        draftQueue = draftQueue.then(async () => {
          if (context.signal.aborted) return false;
          try {
            await context.own.call(setDraft, values ? { draft: draftKey, values } : { draft: draftKey });
            return true;
          } catch (error) {
            if (context.signal.aborted) return false;
            lastQueued = "";
            const why = error instanceof Refusal ? pair(error.says) : String(error);
            toast(context.use(screens).here, { key: "message.draft", tone: "warn", text: fill(words.draftFailed, { why }) });
            return false;
          }
        });
        return draftQueue;
      };
      const syncDraft = (writing = false) => {
        if (sent) return;
        const values = choicesNow();
        const now = JSON.stringify(values);
        if (!touched && !writing && now === baseline) return;
        touched = true;
        if (now === lastQueued) return;
        lastQueued = now;
        void enqueueDraft(values);
      };
      life.effect(() => {
        const ids = selectedIds.value;
        void title.value;
        void daysText.value;
        const present = new Set(ids.flatMap(id => {
          const rec = savedById.get(id);
          return rec?.to === "agent" ? [addressKey({ to: "agent", person: rec.person, agent: rec.agent })] : [];
        }));
        const prev = excludedWake.peek();
        if (prev.size > 0 && [...prev].some(k => !present.has(k))) {
          excludedWake.value = new Set([...prev].filter(k => present.has(k)));
        }
        syncDraft();
      });
      stay.on(draftChanged, change => {
        if (change.draft === draftKey && change.kind === "saved") syncDraft(true);
      });
      stay.leaving(async () => {
        syncDraft(Boolean(composer && !composer.field.empty));
        await draftQueue;
      });

      const mountTitle = (element: HTMLElement, own: Life) => {
        const field = context.use(fields)(own).field(element, {
          shape: "line",
          label: stay.say(nameOfWords(words.titleField)),
          hint: stay.say(nameOfWords(words.titlePlaceholder)),
          text: title.peek(),
          onInput: () => { title.value = field.text; },
          onSubmit: () => { composer?.field.focus("end"); },
        });
        if (!title.peek()) own.frame(() => field.focus("end"));
      };

      let noteEl: HTMLParagraphElement | null = null;
      let askSlotEl: HTMLDivElement | null = null;
      let stopAskLines: (() => void) | undefined;
      let lastAskSig = "";
      let lastAsker: Asker | undefined;

      const onChangeWish = (agent: AgentRef, wish: Wish) => {
        const next = new Map(recipientWishes.peek());
        next.set(addressKey({ to: "agent", ...agent }), wish);
        recipientWishes.value = next;
      };
      const onLeaveOut = (agent: AgentRef) => {
        const next = new Set(excludedWake.peek());
        next.add(addressKey({ to: "agent", ...agent }));
        excludedWake.value = next;
      };

      const updatePreSend = () => {
        const lang = ground.host.language.peek();
        const idReads = identityNow.peek();
        const textCalled = textCalledAgents();
        const recipientCalled = callableRecipientAgents();
        const recipients = currentRecipients();
        const allReaders = dedupeRecipients([
          ...recipients, ...asked.peek(), ...invited.peek(),
          ...textCalled.map(({ agent }) => ({ to: "agent" as const, person: agent.person, agent: agent.agent })),
        ], alone);
        if (noteEl) {
          const naming: NamingContext = {
            me: stay.me,
            workspace: stay.workspace.kind,
            device: context.device,
            identity: idReads,
            nameOf: key => stay.nameOf(key),
          };
          const idx = lang === "zh" ? 0 : 1;
          const starts = textCalled.length + recipientCalled.length > 0;
          if (!allReaders.length) {
            noteEl.textContent = words.noRecipientsSummary[idx];
          } else if (allReaders.length === recipients.length) {
            const muted = !starts && recipients.some(one => one.to === "agent");
            noteEl.textContent = muted
              ? fill(["{readers}{state}。", "{readers} {state}."], { readers: words.readsRecipients, state: words.noWake })[idx]
              : words.readsRecipients[idx];
          } else {
            const sep = lang === "zh" ? "、" : ", ";
            const readersText = allReaders.map(one => readerLabel(one, naming)[idx]).join(sep);
            const template = starts ? words.readsLine : words.readsOnly;
            noteEl.textContent = template[idx].replace("{readers}", readersText);
          }
        }
        if (askSlotEl) {
          const asker = askerNow.peek();
          const sig = JSON.stringify(recipientCalled);
          if (sig !== lastAskSig || asker !== lastAsker) {
            stopAskLines?.();
            stopAskLines = undefined;
            lastAskSig = sig;
            lastAsker = asker;
            if (asker?.box.lines && recipientCalled.length) {
              stopAskLines = asker.box.lines(recipientCalled, askSlotEl, onChangeWish, onLeaveOut);
            } else {
              askSlotEl.replaceChildren();
            }
          }
        }
      };

      life.effect(() => {
        void ground.host.language.value;
        void selectedIds.value;
        void asked.value;
        void invited.value;
        void textPicks.value;
        void bodyTick.value;
        void excludedWake.value;
        void recipientWishes.value;
        void identityNow.value;
        void identityTick.value;
        void askerNow.value;
        updatePreSend();
      });

      const mountComposer = (element: HTMLElement, own: Life) => {
        const lang = ground.host.language.peek();
        const bodyHint = alone ? words.bodyHint : words.teamBodyHint;
        let pendingMeta: { readonly readers: readonly Recipient[]; readonly trimmedTitle: string; readonly sendDays: number | undefined; readonly team: ReturnType<typeof teamInputs> } | undefined;

        const writeMessage = async (
          said: { readonly words: string; readonly names: readonly { readonly from: number; readonly to: number; readonly target: Json }[] },
          sendingKey: string,
        ) => {
          const meta = pendingMeta;
          const to = meta?.readers ?? currentRecipients();
          const trimmedTitle = meta?.trimmedTitle ?? title.peek().trim();
          const sendDays = meta?.sendDays;
          const call = stay.call(
            createMessage,
            {
              to,
              ...(trimmedTitle ? { title: trimmedTitle } : {}),
              text: said.words,
              ...(said.names.length ? { names: said.names } : {}),
              ...(sendDays !== undefined ? { days: sendDays } : {}),
              ...meta?.team,
              sending: sendingKey,
            },
            { key: sendingKey },
          );
          stay.leaving(async () => {
            await Promise.allSettled([call]);
          });
          const { out, act } = await call;
          sent = true;
          const hasCarrier = context.has(surroundings) ? context.use(surroundings).carrier !== null : false;
          const travel = act && hasCarrier ? await context.travel(act) : undefined;
          const outcome = outcomeOf(out.was, travel, hasCarrier);
          const targetGround = context.has(screens) ? context.use(screens).here : ground;
          toast(targetGround, {
            key: "message.sent",
            tone: outcome.tone,
            text: outcome.text,
          });
          return out.message;
        };

        const askingField: AskingField = {
          source: sendingKey => messageOf(sendingKey, { person: stay.me }, alone),
          busy: () => composer?.state === "sending" || composer?.state === "asking",
          about: () => [],
          otherwise: () => null,
          also: () => callableRecipientAgents(),
          write: (said, sendingKey) => writeMessage(said, sendingKey),
        };

        let delegated: ComposerOptions["send"] | undefined;
        let boxLife: Life | undefined;
        own.effect(() => {
          const asker = askerNow.value;
          boxLife?.end();
          boxLife = undefined;
          delegated = undefined;
          if (!asker) return;
          boxLife = own.child();
          delegated = asker.box.send(el, boxLife, askingField);
        });

        const handle = context.use(fields)(own).composer(element, {
          draft: messageDraft(stay.me, inputTo),
          shape: "long",
          enter: "line",
          asksAgents: true,
          label: lang === "zh" ? words.bodyField[0] : words.bodyField[1],
          hint: lang === "zh" ? bodyHint[0] : bodyHint[1],
          sendLabel: lang === "zh" ? words.send[0] : words.send[1],
          onPicks: picks => { textPicks.value = picks; },
          send: async (text, sending) => {
            const calledInText = mentionRecipients(sending.picks, parse(text), null, sending.lapsed).to;
            const readers = dedupeRecipients([
              ...currentRecipients(),
              ...calledInText.map(({ agent }) => ({ to: "agent" as const, person: agent.person, agent: agent.agent })),
            ], alone);
            if (!readers.length) {
              return { failed: stay.say(messageRefusals.nobody) };
            }
            const parsedDays = parseDaysInput(daysText.peek());
            if (!parsedDays.ok) {
              return { failed: stay.say(nameOfWords(parsedDays.error)) };
            }
            const trimmedTitle = title.peek().trim();
            if (trimmedTitle.length > limits.title) {
              return { failed: stay.say(nameOfWords(words.titleTooLong), { max: limits.title }) };
            }
            const team = teamInputs();
            syncDraft(true);
            if (!await draftQueue) return { failed: stay.say(nameOfWords(words.draftRequired)) };
            const sendDays = parsedDays.days !== null && parsedDays.days !== limits.usualDays ? parsedDays.days : undefined;
            pendingMeta = { readers, trimmedTitle, sendDays, team };
            try {
              if (delegated) return await delegated(text, sending);
              const made = await writeMessage({ words: text, names: namesOfPicks(sending.picks) }, sending.key);
              return { done: true, made };
            } catch (error) {
              const reason = error instanceof Refusal ? stay.say(error.says) : String(error);
              return { failed: reason };
            } finally {
              pendingMeta = undefined;
            }
          },
        });

        composer = handle;
        own.own(() => {
          stopAskLines?.();
          stopAskLines = undefined;
          lastAskSig = "";
          lastAsker = undefined;
          composer = undefined;
          noteEl = null;
          askSlotEl = null;
        });

        const composerRoot = element.querySelector<HTMLElement>(".orbit-composer");
        const frame = composerRoot?.querySelector<HTMLElement>(".orbit-composer-frame");
        const foot = composerRoot?.querySelector<HTMLElement>(".orbit-composer-foot");
        if (composerRoot && foot) {
          const doc = element.ownerDocument;
          const under = doc.createElement("div");
          under.className = "orbit-composer-under";
          const p = doc.createElement("p");
          p.className = "orbit";
          noteEl = p;
          const askSlot = doc.createElement("div");
          askSlot.dataset["slot"] = "ask";
          askSlotEl = askSlot;
          under.append(p, askSlot);
          if (frame) frame.after(under);
          else composerRoot.append(under);
          own.on(composerRoot, "input", () => { bodyTick.value += 1; });
          updatePreSend();
          const scroller = element.closest<HTMLElement>(".orbit-dialog-body");
          if (scroller) {
            const showFoot = () => {
              const active = element.ownerDocument.activeElement;
              if (!element.ownerDocument.defaultView || !active || !composerRoot.contains(active) || scroller.scrollHeight <= scroller.clientHeight + 1) return;
              const shift = scrollToReveal(foot.getBoundingClientRect().bottom, scroller.getBoundingClientRect().bottom);
              if (shift > 0) scroller.scrollTop += shift;
            };
            const sizes = own.sizes(showFoot);
            for (const watched of [scroller, under, foot]) sizes.add(watched);
            own.on(composerRoot, "focusin", showFoot);
          }
        }

        const afterSend = () => { void enqueueDraft().then(() => screen.close()); };
        own.on(element as EventTarget, "orbit-sent", afterSend);

        const win = element.ownerDocument.defaultView;
        if (selectedIds.peek().length > 0 && (win?.innerWidth ?? 1100) >= 600) {
          own.frame(() => { handle.field.focus("end"); });
        }
      };

      life.on(el, "keydown", event => {
        if (event.defaultPrevented) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest(".orbit-composer")) return;
        if (!isSendShortcut(event, isMacWindow(el.ownerDocument.defaultView))) return;
        event.preventDefault();
        event.stopPropagation();
        void composer?.send();
      });

      const resetDays = () => {
        daysText.value = String(limits.usualDays);
      };

      return () => {
        void identityTick.value;
        const language = ground.host.language.value;
        const idReads = identityNow.value;
        const rows = liveMessages.value;
        const choices = computeChoices(idReads, rows);

        if (!touched && selectedIds.peek().length === 0) {
          const defaults = defaultRecipients(choices);
          if (defaults.length) {
            selectedIds.value = defaults.map(r => recipientKey(r, alone));
            baseline = JSON.stringify(choicesNow());
          }
        }

        const hasAgents = choices.some(one => one.recipient.to === "agent");
        const options = choices.map(one => one.option);
        const participants = alone ? null : teamParticipants(choices, stay.me, idReads);
        const addTitle = !titleOpen.value && h(Button, {
          label: words.addTitle,
          icon: "heading",
          onPress: () => { titleOpen.value = true; },
        });
        const naming: NamingContext = {
          me: stay.me,
          workspace: stay.workspace.kind,
          device: context.device,
          identity: idReads,
          nameOf: key => stay.nameOf(key),
        };
        const parsedDays = parseDaysInput(daysText.value);
        const daysChanged = !parsedDays.ok || (parsedDays.days !== null && parsedDays.days !== limits.usualDays) ? 1 : 0;

        return [
          h(Picker, {
            label: words.toField,
            options,
            selected: selectedIds,
            multiple: true,
            kind: "people",
            workspace: alone ? "personal" : "team",
            place: "dialog",
            searchable: true,
            placeholder: words.toPlaceholder,
            note: alone && !hasAgents ? words.toNoAgentsNote : undefined,
            nameOf: id => describeSavedRecipient(id, savedById, naming),
          }),
          titleOpen.value && h(Native, { key: "title", mount: mountTitle }),
          participants ? h(ActionRow, { label: words.write },
            addTitle,
            teamAction("reply", participants.people, asked, one => readerLabel(one, naming), language),
            teamAction("invite", participants.senders, invited, one => readerLabel(one, naming), language),
          ) : addTitle,
          h(Native, { key: "composer", mount: mountComposer }),
          h(
            Advanced,
            {
              holds: words.daysAdvancedHolds,
              changed: daysChanged,
              onReset: resetDays,
              place: "message.compose.days",
            },
            h(TextField, {
              label: words.daysField,
              value: daysText,
              problem: parsedDays.ok ? undefined : parsedDays.error,
              placeholder: [String(limits.usualDays), String(limits.usualDays)],
            }),
            sentence(words.daysNote, {}, "side"),
          ),
        ];
      };
    });
    dialog.element.classList.add("orbit-dialog-text");
  };
};
