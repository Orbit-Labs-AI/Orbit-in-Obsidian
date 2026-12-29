import { Button, EditableWord, EmptyState, FailedState, InteractiveBlock, list, LoadingState, Schedule, table, TextField, Thread, Toolbar, UnfoldingAction, columns, component, confirm, h, mount, openDialog, s, sentence, state, treeTable, type Ground, type Host, type Life } from "../../src/ui/index.ts";

/** What must not compile. tsc fails when one of these lines is right after all: then its mark is not needed. */
export function wrongUses(ground: Ground, life: Life, host: Host, place: Element) {
  const onPress = () => {}, label = ["删除", "Delete"] as const, title = state("");

  h(UnfoldingAction, { icon: "x", label, onPress });
  // @ts-expect-error words in one language only
  h(UnfoldingAction, { icon: "x", label: "Delete", onPress });
  // @ts-expect-error an icon without words says nothing to a screen reader
  h(UnfoldingAction, { icon: "x", onPress });
  // @ts-expect-error a tone that does not exist
  h(UnfoldingAction, { icon: "x", label, onPress, tone: "warning" });
  // @ts-expect-error a property that does not exist
  h(UnfoldingAction, { icon: "x", label, onPress, color: "red" });
  // @ts-expect-error switched off without a reason
  h(UnfoldingAction, { icon: "x", label, onPress, blocked: true });
  // @ts-expect-error a tag instead of a component
  h("button", { onClick: onPress });
  // @ts-expect-error something inside of a component that takes nothing
  h(UnfoldingAction, { icon: "x", label, onPress }, "more");
  // @ts-expect-error an icon button with empty labels has no accessible name
  h(UnfoldingAction, { icon: "x", label: ["", ""], onPress });
  // @ts-expect-error whitespace-only label in either language
  h(UnfoldingAction, { icon: "x", label: ["删除", "   "], onPress });
  // @ts-expect-error disabled button with an empty reason
  h(UnfoldingAction, { icon: "x", label, blocked: ["", ""], onPress });
  // @ts-expect-error empty icon name
  h(UnfoldingAction, { icon: "", label, onPress });
  // @ts-expect-error raw single-language text cannot be mounted in a module slot
  mount(host, place, () => "Title is public");

  h(Button, { label, onPress, tone: "main" });
  // @ts-expect-error a button that is only an icon
  h(Button, { icon: "x", onPress });
  // @ts-expect-error switched off without a reason
  h(Button, { label, onPress, blocked: true });
  // @ts-expect-error an action of a toolbar without words
  h(Toolbar, { label, actions: [{ id: "a", icon: "x", onPress }] });

  const name = h(EditableWord, { name: label, value: label, change: { turn: onPress } });
  // @ts-expect-error a word that nobody can name
  h(EditableWord, { value: label, change: { turn: onPress } });
  // @ts-expect-error locked without a reason
  h(EditableWord, { name: label, value: label, change: { turn: onPress }, locked: true });
  sentence(["{who}负责，{due}截止。", "{who} is the assignee, due {due}."], { who: name, due: label });
  // @ts-expect-error a place without a value
  sentence(["{who}负责，{due}截止。", "{who} is the assignee, due {due}."], { who: name });
  // @ts-expect-error a place that only one language has
  sentence(["{who}负责，{due}截止。", "{who} is the assignee."], { who: name, due: label });

  h(TextField, { label, value: title });
  // @ts-expect-error a value that could never be written back
  h(TextField, { label, value: title.value });

  type Row = { readonly id: string; readonly name: string };
  const entries = { label, empty: label, place: "p", rows: [] as Row[], id: (row: Row) => row.id, parent: () => null };
  treeTable<Row>({ ...entries, columns: [{ id: "name", name: label, width: 100, draw: row => row.name }] });
  // @ts-expect-error a column that draws what the row does not have
  treeTable<Row>({ ...entries, columns: [{ id: "name", name: label, width: 100, draw: row => row.title }] });
  // @ts-expect-error empty column name
  treeTable({ ...entries, columns: [{ id: "name", name: ["", ""], width: 100, draw: row => row.name }] });
  // @ts-expect-error empty table label
  treeTable({ ...entries, label: ["", ""], columns: [{ id: "name", name: label, width: 100, draw: row => row.name }] });

  const facts = [{ id: "due", name: label, width: 100, draw: (row: Row) => row.id }], listed = { ...entries, name: (row: Row) => row.name };
  list({ ...listed, facts });
  table({ ...listed, facts });
  list({ ...listed, facts: [{ id: "due", name: label, width: 100, draw: (row: Row) => row.id }] });
  table({ ...listed, facts: [{ id: "due", name: label, width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact with empty words
  list({ ...listed, facts: [{ id: "due", name: ["", ""], width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact with empty words
  table({ ...listed, facts: [{ id: "due", name: ["", ""], width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact whose words are blank in one language
  list({ ...listed, facts: [{ id: "due", name: ["截止日期", " "], width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact whose words are blank in one language
  table({ ...listed, facts: [{ id: "due", name: ["截止日期", " "], width: 100, draw: (row: Row) => row.id }] });

  const board = { ...listed, lanes: [{ id: "todo", name: label }], lane: () => "todo" };
  columns({ ...board, facts });
  columns({ ...board, facts: [{ id: "due", name: label, width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact with empty words
  columns({ ...board, facts: [{ id: "due", name: ["", ""], width: 100, draw: (row: Row) => row.id }] });
  // @ts-expect-error a fact whose words are blank in one language
  columns({ ...board, facts: [{ id: "due", name: ["截止日期", " "], width: 100, draw: (row: Row) => row.id }] });

  openDialog(ground, life, { key: "task:1", title: label, start: { name: "" }, draw: form => h(TextField, { label, value: form.fields.name }) });
  // @ts-expect-error raw single-language text inside a dialog slot
  openDialog(ground, life, { key: "task:1", title: label, start: { name: "" }, draw: form => ["Title is public", h(TextField, { label, value: form.fields.name })] });
  // @ts-expect-error a field that the draft does not know, so it would not be kept
  openDialog(ground, life, { key: "task:1", title: label, start: { name: "" }, draw: form => h(TextField, { label, value: form.fields.title }) });

  // @ts-expect-error a date does not survive being kept; its text does
  openDialog(ground, life, { key: "task:1", title: label, start: { due: new Date() }, draw: () => null });

  const words = { hello: ["你好", "Hello"] } as const, more = { name: label, purpose: label, role: "group", keys: [], states: {} };
  component({ ...more, id: "right", props: { size: s.preset(s.number(), 1) }, words }, ui => ({ size }) => ui.say("hello") + size.toFixed());
  // @ts-expect-error words that were not declared
  component({ ...more, id: "wrong", props: {}, words }, ui => () => ui.say("goodbye"));
  h(EmptyState, { reason: label, primary: { label, onPress } });
  // @ts-expect-error an empty state without a reason in both languages
  h(EmptyState, { reason: "Nothing here" });
  h(FailedState, { cause: label, retry: { label, onPress } });
  // @ts-expect-error a failed state without a cause
  h(FailedState, { retry: { label, onPress } });
  h(LoadingState, { kind: "line", progress: 0.5 });
  // @ts-expect-error an unknown loading kind
  h(LoadingState, { kind: "spinner" });
  h(Thread, { label, entries: [{ id: "e1", author: { name: "A", kind: "person" }, at: "2026-12-29T00:00:00Z", body: { key: "k", draw: () => {} } }], composer: { mount: () => {} } });
  // @ts-expect-error an entry body is a place drawn by a function, not a string
  h(Thread, { label, entries: [{ id: "e1", author: { name: "A", kind: "person" }, at: "2026-12-29T00:00:00Z", body: "raw text" }] });
  // @ts-expect-error a thread with an unknown status
  h(Thread, { label, entries: [], status: "closed" });
  h(InteractiveBlock, { kind: "approval", title: label });
  // @ts-expect-error interactive block with an unknown kind
  h(InteractiveBlock, { kind: "iframe", title: label });
  h(Schedule, { label, place: "cal", items: [] });
  // @ts-expect-error schedule label must be bilingual Words
  h(Schedule, { label: "Calendar", place: "cal", items: [] });
  // @ts-expect-error schedule mode must be month, week, or timeline
  h(Schedule, { label, place: "cal", items: [], initialMode: "year" });

  confirm({ title: label, says: label, act: { label, onPress } });
  // @ts-expect-error a question that names nothing
  confirm({ title: ["", ""], says: label, act: { label, onPress } });
  // @ts-expect-error consequences that are blank in one language
  confirm({ title: label, says: ["删除后无法找回。", " "], act: { label, onPress } });
  // @ts-expect-error an act without a verb
  confirm(() => ({ title: label, says: label, act: { label: ["", ""] as const, onPress } }));
  // @ts-expect-error a property that the question does not know
  confirm({ title: label, says: label, act: { label, onPress }, extra: 1 });

  // @ts-expect-error a property that may be missing is used as if it were there
  component({ ...more, id: "wrong", props: { size: s.optional(s.number()) }, words }, () => ({ size }) => size.toFixed());
}
