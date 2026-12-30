import { choiceOf, TRIGGER, type Ask, type Offer } from "../../../src/contracts/mention.ts";
import type { Gesture } from "../../../src/kernel/index.ts";
import { askPerson } from "../../../src/modules/mention/question.ts";
import type { Screens } from "../../../src/ui/host.ts";
import { presses } from "../../../src/ui/shell/press.ts";
import { listOf, type AgentRow } from "../../../src/modules/mention/list.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { Offers } from "../../../src/modules/mention/offers.ts";
import { stripOf } from "../../../src/modules/mention/strip.ts";
import { asWritten, h, mount, Picker, state, type PickerOption } from "../../../src/ui/index.ts";
import { pageHost } from "../../ui/gallery/host.ts";

const agents: AgentRow[] = Array.from({ length: 12 }, (_, i) => ({
  is: "agent", agent: { to: "agent", person: "ada", agent: `helper${i}` }, name: `Helper${i}`, can: true,
}));
const names = new Names(agents.map(({ agent, name }) => ({ address: agent, names: [name] })), false);
const { host } = pageHost("en");
const list = listOf({ host, notes: null, agents: () => agents, names: () => names, fileOf: path => ({ to: "file", path }) });
const place = (className: string, parent = document.body) => parent.appendChild(Object.assign(document.createElement("div"), { className }));

export function keyboard() {
  document.body.classList.add("is-mobile");
  document.body.style.setProperty("--keyboard-height", "336px");
  const input = document.body.appendChild(document.createElement("input"));
  input.oninput = async () => {
    if (input.value !== "@") return;
    const box = place("suggestion-container"), rows = place("suggestion", box);
    box.style.top = "453px";
    const controller = new AbortController();
    const asking = { query: "", note: "", where: "short" as const, sends: true, inside: [], signal: controller.signal };
    for (const row of await list.find(asking)) {
      const item = place("suggestion-item", rows);
      item.style.display = "flex";
      list.show(row, item);
      item.onclick = () => {
        const choice = choiceOf(list.value!(row)!)!;
        if (choice.ask && choice.target.to === "agent") input.dataset.recipient = choice.target.agent;
        input.value = list.text(row, asking)!;
        controller.abort();
        box.remove();
      };
    }
  };
  input.focus();
}

export function people() {
  const name = "Long".repeat(10);
  const options: PickerOption[] = [
    { id: "agent", label: asWritten(name), person: { name, kind: "agent", behalf: "Ada", status: "ready" } },
    { id: "away", label: asWritten("Bea"), person: { name: "Bea", kind: "person", away: asWritten("Away ".repeat(20)) } },
    { id: "note", label: asWritten("Cat"), person: { name: "Cat", kind: "person" }, note: asWritten("Note ".repeat(20)) },
    { id: "refused", label: asWritten("Dee"), person: { name: "Dee", kind: "person" }, refused: asWritten("Not available") },
  ];
  const value = state("");
  mount(host, place("people"), () => h(Picker, { label: asWritten("People"), kind: "people", inline: true, options, value }));
}

export function review() {
  const field = document.body.appendChild(document.createElement("textarea"));
  field.value = "Please check the figures.";
  const ui = { here: host.home, pressed: presses(() => ({} as Gesture)) } as Screens;
  field.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    document.body.dataset.approved = "no";
    const remote = { key: "key", device: "desk", on: "Studio", payer: "Alice", name: "AlphainO", mine: false };
    void askPerson(ui, {
      publish: "message", requestId: "question", content: field.value, asks: [],
      terms: [{ agent: "alphaino", person: "Alice", remote, device: "desk", pays: "Alice", stays: "workspace", starts: "after-his-yes", change: "reply", tools: [] }],
    }, new AbortController().signal, () => asWritten("Alice’s AlphainO")).then(press => { if (press) document.body.dataset.approved = "yes"; });
  };
  field.focus();
}

export function composers() {
  const offer: Offer = { device: null, model: "small", thinking: null, account: "work", destination: "first.example", pays: "Ada", stays: "device", starts: "at-once", change: "" };
  const seen: Ask[] = [];
  const offers = new Offers({ me: () => "ada", now: () => 0, report: error => { throw error; }, offer: async ({ ask }) => {
    seen.push(ask);
    return { offer, seal: "s" };
  } });
  const strip = stripOf({
    host, agents: state(agents), names: () => names, offers, setUp() {},
    models: state([{ model: "small", name: "Small", provider: "sample", providerName: "Sample", levels: ["high"], blocked: null }]),
    payers: state([{ provider: "sample", account: "work", label: "Work" }]),
  });
  const picks = agents.slice(0, 2).map((row, i) => ({
    id: row.name, trigger: TRIGGER, text: `@${row.name}`, value: list.value!(row)!, from: i * 9, to: i * 9 + 8,
  }));
  for (const name of ["one", "two"]) {
    const box = place(name);
    strip.strip(picks, place("strip", box), (id, value) => { box.dataset.change = `${id}:${choiceOf(value)!.ask}`; },
      { text: picks.map(p => p.text).join(" "), picks, lapsed: [] });
  }
  return () => {
    const next = { ...offer, destination: "next.example" };
    const terms = offers.now();
    return [offers.isShown(seen[0]!, offer, terms), offers.isShown(seen[0]!, next, terms)];
  };
}
