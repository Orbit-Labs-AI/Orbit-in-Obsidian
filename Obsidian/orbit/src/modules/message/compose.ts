import { draftChanged, fields, type ComposerHandle, type PickedItem } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import {
  createMessage, draftOf, drafts, limits, messageRefusals, messages, setDraft,
  type Message, type Recipient,
} from "../../contracts/message.ts";
import { surroundings } from "../../contracts/services.ts";
import { Refusal, type Context, type Draw, type Json, type Name } from "../../kernel/index.ts";
import {
  ActionRow, Advanced, Button, fill, h, mount, Native, Picker, screens, sentence, state, TextField, toast,
  type Life, type Words,
} from "../../ui/index.ts";
import {
  dedupeRecipients, defaultRecipients, describeSavedRecipient, discoverSoloRecipients, discoverTeamRecipients, recipientKey,
  type RecipientChoice,
} from "./recipients.ts";
import { nameOfWords, pair, words, type NamingContext } from "./words.ts";

export interface ComposeDeps {
  readonly context: Context;
  readonly identity: () => IdentityReads | undefined;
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

export function draftRecordKey(me: string): string {
  return JSON.stringify(draftOf(me));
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
  if (one.to === "agents-of") return { to: "agents-of", person: me };
  if (one.to === "person") return { to: "person", person: me };
  return one;
}

export const composeDialog = ({ context, identity: fallbackIdentity }: ComposeDeps): Draw => {
  let draftQueue = Promise.resolve(true);
  return async (screen, stay) => {
    await draftQueue;
    if (screen.signal.aborted || stay.signal.aborted) return;
    const dialog = mount(screen, stay, surface => {
      const { life, ground } = surface;
      const { el } = screen;
      const alone = stay.workspace.kind === "solo";
      const draftKey = draftRecordKey(stay.me);
      const rawDraft = stay.get(drafts, draftKey);
      const savedDraft = rawDraft && (rawDraft.to.length > 0 || rawDraft.title.length > 0 || rawDraft.days != null)
        ? rawDraft
        : undefined;
      const inputTo = (screen.input as { readonly to?: readonly Recipient[] } | undefined)?.to;

      const identityNow = state<IdentityReads | undefined>(fallbackIdentity());
      const identityTick = state(0);
      if (typeof stay.items === "function") {
        life.own(stay.items(identityReads, items => {
          const item = items[0];
          if (!item) { identityNow.value = fallbackIdentity(); return; }
          if (item.code) { identityNow.value = item.code; return; }
          void item.load().then(code => { if (!life.ended) identityNow.value = code; }, () => {});
        }));
      }
      if (typeof stay.on === "function") {
        stay.on(identityChanged, () => { identityTick.value += 1; });
      }

      const liveMessages = surface.live<Message>(messages, { where: (row: Message) => !row.$.private });

      const savedById = new Map<string, Recipient>();
      const rememberRecipients = (list: readonly Recipient[]) => {
        for (const one of list) {
          const normalized = alone ? normalizeSoloRecipient(one, stay.me) : one;
          savedById.set(recipientKey(normalized, alone), normalized);
        }
      };

      const initialSeed = savedDraft ? savedDraft.to : (inputTo ?? []);
      rememberRecipients(initialSeed);

      const computeChoices = (idReads: IdentityReads | undefined, rows: readonly Message[]): readonly RecipientChoice[] => {
        const discover = alone ? discoverSoloRecipients : discoverTeamRecipients;
        const choices = discover({
          me: stay.me,
          identity: idReads,
          history: rows,
          nameOf: key => stay.nameOf(key),
          language: ground.host.language.peek(),
        });
        for (const one of choices) savedById.set(one.id, one.recipient);
        return choices;
      };

      const startChoices = computeChoices(identityNow.peek(), liveMessages.peek());
      const normalizeForSpace = (r: Recipient) => alone ? normalizeSoloRecipient(r, stay.me) : r;
      const startTo = savedDraft
        ? dedupeRecipients(savedDraft.to.map(normalizeForSpace), alone)
        : inputTo?.length
          ? dedupeRecipients(inputTo.map(normalizeForSpace), alone)
          : defaultRecipients(startChoices);

      const selectedIds = state<string[]>(startTo.map(r => recipientKey(r, alone)));
      const title = state(savedDraft?.title ?? "");
      const titleOpen = state(Boolean(savedDraft?.title));
      const daysText = state(savedDraft?.days != null ? String(savedDraft.days) : String(limits.usualDays));

      let touched = savedDraft !== undefined || Boolean(inputTo?.length);
      let sent = false;
      let composer: ComposerHandle | undefined;
      const currentRecipients = () => dedupeRecipients(selectedIds.peek().flatMap(id => {
        const one = savedById.get(id);
        return one ? [one] : [];
      }), alone);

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
          try {
            await context.own.call(setDraft, values ? { draft: draftKey, values } : { draft: draftKey });
            return true;
          } catch (error) {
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
        void selectedIds.value;
        void title.value;
        void daysText.value;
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
      const updateReadOnlyNote = () => {
        if (!noteEl) return;
        const lang = ground.host.language.peek();
        noteEl.textContent = lang === "zh" ? words.composeReadOnly[0] : words.composeReadOnly[1];
      };
      life.effect(() => {
        void ground.host.language.value;
        updateReadOnlyNote();
      });

      const mountComposer = (element: HTMLElement, own: Life) => {
        const lang = ground.host.language.peek();
        const handle = context.use(fields)(own).composer(element, {
          draft: draftOf(stay.me),
          shape: "long",
          enter: "line",
          label: lang === "zh" ? words.bodyField[0] : words.bodyField[1],
          hint: lang === "zh" ? words.bodyHint[0] : words.bodyHint[1],
          sendLabel: lang === "zh" ? words.send[0] : words.send[1],
          withoutAsking: true,
          send: async (text, sending) => {
            const to = currentRecipients();
            if (!to.length) {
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
            syncDraft(true);
            if (!await draftQueue) return { failed: stay.say(nameOfWords(words.draftRequired)) };
            const names = namesOfPicks(sending.picks);
            const sendDays = parsedDays.days !== null && parsedDays.days !== limits.usualDays ? parsedDays.days : undefined;

            const call = stay.call(
              createMessage,
              {
                to,
                ...(trimmedTitle ? { title: trimmedTitle } : {}),
                text,
                ...(names.length ? { names } : {}),
                ...(sendDays !== undefined ? { days: sendDays } : {}),
                sending: sending.key,
              },
              { key: sending.key },
            );
            stay.leaving(async () => {
              await Promise.allSettled([call]);
            });

            try {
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
              return { done: true, made: out.message };
            } catch (error) {
              const reason = error instanceof Refusal ? stay.say(error.says) : String(error);
              return { failed: reason };
            }
          },
        });

        composer = handle;
        own.own(() => { composer = undefined; noteEl = null; });

        const composerRoot = element.querySelector<HTMLElement>(".orbit-composer");
        const foot = composerRoot?.querySelector<HTMLElement>(".orbit-composer-foot");
        if (composerRoot && foot) {
          const doc = element.ownerDocument;
          const p = doc.createElement("p");
          p.className = "orbit";
          p.style.margin = "8px 0 0";
          p.style.fontSize = "var(--orbit-side)";
          p.style.color = "var(--orbit-soft)";
          p.style.lineHeight = "1.45";
          noteEl = p;
          updateReadOnlyNote();
          const askSlot = doc.createElement("div");
          askSlot.dataset["slot"] = "ask";
          askSlot.setAttribute("aria-hidden", "true");
          composerRoot.insertBefore(p, foot);
          composerRoot.insertBefore(askSlot, foot);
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
      }, { capture: true });


      const resetDays = () => {
        daysText.value = String(limits.usualDays);
      };

      return () => {
        void identityTick.value;
        void ground.host.language.value;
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
          titleOpen.value
            ? h(Native, { key: "title", mount: mountTitle })
            : h(ActionRow, { label: words.titleField },
              h(Button, {
                label: words.addTitle,
                icon: "heading",
                onPress: () => { titleOpen.value = true; },
              }),
            ),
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
