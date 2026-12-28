import { IconButton, TextField, component, h, mount, openDialog, s, state, treeTable, type Ground, type Host, type Life } from "../../src/ui/index.ts";

/** What must not compile. tsc fails when one of these lines is right after all: then its mark is not needed. */
export function wrongUses(ground: Ground, life: Life, host: Host, place: Element) {
  const onPress = () => {}, label = ["删除", "Delete"] as const, title = state("");

  h(IconButton, { icon: "x", label, onPress });
  // @ts-expect-error words in one language only
  h(IconButton, { icon: "x", label: "Delete", onPress });
  // @ts-expect-error an icon without words says nothing to a screen reader
  h(IconButton, { icon: "x", onPress });
  // @ts-expect-error a tone that does not exist
  h(IconButton, { icon: "x", label, onPress, tone: "warning" });
  // @ts-expect-error a property that does not exist
  h(IconButton, { icon: "x", label, onPress, color: "red" });
  // @ts-expect-error switched off without a reason
  h(IconButton, { icon: "x", label, onPress, blocked: true });
  // @ts-expect-error a tag instead of a component
  h("button", { onClick: onPress });
  // @ts-expect-error something inside of a component that takes nothing
  h(IconButton, { icon: "x", label, onPress }, "more");
  // @ts-expect-error an icon button with empty labels has no accessible name
  h(IconButton, { icon: "x", label: ["", ""], onPress });
  // @ts-expect-error whitespace-only label in either language
  h(IconButton, { icon: "x", label: ["删除", "   "], onPress });
  // @ts-expect-error disabled button with an empty reason
  h(IconButton, { icon: "x", label, blocked: ["", ""], onPress });
  // @ts-expect-error empty icon name
  h(IconButton, { icon: "", label, onPress });
  // @ts-expect-error raw single-language text cannot be mounted in a module slot
  mount(host, place, () => "Title is public");

  h(TextField, { label, value: title });
  // @ts-expect-error a value that could never be written back
  h(TextField, { label, value: title.value });

  type Row = { readonly id: string; readonly name: string };
  const table = { label, empty: label, place: "p", rows: [] as Row[], id: (row: Row) => row.id, parent: () => null };
  treeTable<Row>({ ...table, columns: [{ id: "name", name: label, width: 100, draw: row => row.name }] });
  // @ts-expect-error a column that draws what the row does not have
  treeTable<Row>({ ...table, columns: [{ id: "name", name: label, width: 100, draw: row => row.title }] });
  // @ts-expect-error empty column name
  treeTable({ ...table, columns: [{ id: "name", name: ["", ""], width: 100, draw: row => row.name }] });
  // @ts-expect-error empty table label
  treeTable({ ...table, label: ["", ""], columns: [{ id: "name", name: label, width: 100, draw: row => row.name }] });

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
  // @ts-expect-error a property that may be missing is used as if it were there
  component({ ...more, id: "wrong", props: { size: s.optional(s.number()) }, words }, () => ({ size }) => size.toFixed());
}
