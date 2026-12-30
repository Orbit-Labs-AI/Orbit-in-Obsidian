import type { NoteEditStep, NoteMark, NoteMarkClick, NoteMarkHost, NoteSpan } from "../../contracts/editor.ts";
import { askBoxDialog, mentionModule, sameAddress, type Address, type MentionReads, type Target } from "../../contracts/mention.ts";
import { openIdentity } from "../../contracts/identity.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { asWritten, Button, h, popover, type Live, type Screens } from "../../ui/index.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { linked, namesIn, nowhere, read, touched, type Names, type Read } from "./names.ts";
import { words } from "./words.ts";

const skip = "button, code, pre, a, textarea, input, script, style, svg, math, mjx-container, .mjx-container, .math, .frontmatter, .metadata-container, .orbit-mention-name";
const isAddress = (one: Target): one is Address => one.to === "agent" || one.to === "person" || one.to === "group" || one.to === "everyone";

function display(names: Names, target: Address, everyone: string): string | null {
  if (target.to === "everyone") return names.team ? everyone : null;
  const name = (who: Address) => names.known.find(one => sameAddress(one.address, who))?.names.find(value => !isOpaqueId(value));
  const label = name(target);
  if (!label || !names.byId(target)) return null;
  if (target.to !== "agent" || !names.team) return label;
  const owner = name({ to: "person", person: target.person });
  return owner && !label.startsWith(owner + "/") ? owner + "/" + label : label;
}

export function openCard(ui: Screens, names: Names, target: Address, event: Event, signal: AbortSignal): void {
  const ground = ui.here, here = ground.win.peek(), at = event.target as Element | null;
  const label = display(names, target, ui.host.language.peek() === "zh" ? "所有人" : "Everyone");
  if (!label || signal.aborted) return;
  popover({
    title: asWritten(label),
    draw: close => {
      if (target.to === "agent" && mentionModule.gives.some(({ id }: { id: string }) => id === askBoxDialog.id) && ui.note.peek()) {
        const { person, agent } = target;
        return h(Button, { label: words.ask, tone: "main", onPress: () => {
          close();
          return ui.open(askBoxDialog, { agent: { person, agent } });
        } });
      }
      if ("person" in target && target.person === names.here?.person) {
        return h(Button, { label: [openIdentity.name.zh, openIdentity.name.en], onPress: () => {
          close();
          return ui.stay(signal).call(openIdentity, {});
        } });
      }
      return null;
    },
  })({ at: at?.closest?.(".orbit-mention-name") ?? here.document.body, ground, life: ground.view, event });
}

export function buttons(roster: Live<Names>, open: MentionReads["open"], everyone = () => "Everyone") {
  return {
    watch(host: NoteMarkHost) {
      let tree: MarkdownTree | null = null, marks: NoteMark[] = [];
      const markOf = ({ from, to, target }: Read, names: Names): NoteMark | null => {
        if (!isAddress(target)) return null;
        const title = display(names, target, everyone());
        return title ? { id: String(from), from, to, title, data: target, className: "orbit-mention-name", tone: "muted", attrs: { role: "button" } } : null;
      };
      const marksIn = (found: readonly Read[], names: Names): NoteMark[] => found.map(one => markOf(one, names)).filter((one): one is NoteMark => one !== null);
      const publish = (next: NoteMark[]): void => { marks = next; host.set(marks, host.version); };
      const full = (): void => {
        const text = host.slice(0, host.length), names = roster.peek();
        tree = parse(text);
        publish(marksIn(/@|obsidian:\/\/orbit\?/.test(text) ? read(tree, names, nowhere).names : [], names));
      };
      const refresh = (): void => {
        if (!tree || tree.text.length !== host.length) return full();
        const names = roster.peek();
        publish(marksIn(read(tree, names, nowhere).names, names));
      };
      const mapMark = (mark: NoteMark, step: NoteEditStep, ranges?: readonly NoteSpan[]): NoteMark | null => {
        const from = step.mapPos(mark.from, 1), to = step.mapPos(mark.to, -1);
        if (from >= to || ranges?.some(range => range.from < to && range.to > from)) return null;
        return { ...mark, id: String(from), from, to };
      };
      const paint = (changed?: readonly NoteSpan[], step?: NoteEditStep): void => {
        if (!tree || !changed || !step || step.origin === "disk" || changed.length > 20 || changed.some(span => span.to - span.from > 4096)) return full();
        const changes: Change[] = [];
        for (const span of changed) {
          const from = step.invertedDesc.mapPos(span.from, -1), to = step.invertedDesc.mapPos(span.to, 1);
          if (from < 0 || to < from) return full();
          changes.push({ from, to, insert: host.slice(span.from, span.to) });
        }
        let next: MarkdownTree;
        try { next = reparse(tree, changes); } catch { return full(); }
        tree = next;
        const ranges = touched(tree, changed), names = roster.peek();
        const mapped = marks.map(mark => mapMark(mark, step, ranges)).filter((mark): mark is NoteMark => mark !== null);
        const fresh = ranges.length ? marksIn(read(tree, names, nowhere, undefined, ranges).names, names) : [];
        publish([...mapped, ...fresh].sort((a, b) => a.from - b.from));
      };
      const off = roster.subscribe(refresh), end = host.onChange((changed, step) => paint(changed, step));
      return () => { off(); end(); };
    },
    onClick({ mark, event }: Pick<NoteMarkClick, "mark" | "event">) {
      event.preventDefault();
      open(mark.data as Address, event);
    },
    rendered(root: HTMLElement, reading = false) {
      if (root.closest(skip)) return;
      const names = roster.peek(), doc = root.ownerDocument;
      const make = (target: Target, original: string) => {
        if (!isAddress(target)) return null;
        const title = display(names, target, everyone());
        if (!title) return null;
        const button = doc.createElement(reading ? "span" : "button");
        button.className = "orbit-mention-name";
        button.textContent = reading ? original : "@" + title;
        button.title = title;
        if (reading) {
          button.setAttribute("role", "button");
          button.tabIndex = 0;
          button.onkeydown = event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); button.click(); }
          };
        } else button.setAttribute("type", "button");
        button.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          open(target, event);
        };
        return button;
      };
      function visit(parent: Element) {
        for (const node of Array.from(parent.childNodes)) {
          if (node.nodeType === 1) {
            const el = node as Element;
            if (el.tagName === "A") {
              const target = linked(el.getAttribute("href") ?? "", names, nowhere);
              const button = target && typeof target !== "string" && make(target, el.textContent ?? "");
              if (button) parent.replaceChild(button, el);
            } else if (!el.matches(skip)) visit(el);
            continue;
          }
          const text = node.nodeValue;
          if (node.nodeType !== 3 || !text?.includes("@")) continue;
          let end = 0;
          for (const one of namesIn(text, [], names).names) {
            const button = make(one.target, text.slice(one.from, one.to));
            if (!button) continue;
            if (one.from > end) parent.insertBefore(doc.createTextNode(text.slice(end, one.from)), node);
            parent.insertBefore(button, node);
            end = one.to;
          }
          if (end) node.nodeValue = text.slice(end);
        }
      }
      visit(root);
    },
  };
}
