const VALUES = ["待定", "完成", "进行中", "无", "周五", "待补充。", "下周确认"], FIELDS = ["状态", "备注", "负责人"];
const NAMES = ["张三", "李四", "王五", "赵六", "甲组", "乙组", "产品计划", "招聘安排", "预算审批", "上线检查", "用户访谈", "数据整理", "Alice", "Bob", "12-20", "12-21"];
const WORDS = ["先", "再", "整理", "报告", "联系", "供应商", "会议", "方案", "价格", "用户", "数据", "确认", "材料", "本周", "讨论", "结果"];

const line = (field, value) => field + "：" + value;
const STYLES = {
  heading: { label: name => "## " + name, row: line, gap: true, between: true },
  headingBullets: { label: name => "## " + name, row: (field, value) => "- " + line(field, value), gap: true },
  bullets: { label: name => name, row: (field, value) => "- " + line(field, value) },
  answers: { label: name => "问：" + name + "如何？", row: (_, value) => "答：" + value, single: true },
  closeAnswers: { label: name => "问：" + name + "如何？", row: (_, value) => "答：" + value, single: true, close: true },
  labels: { label: name => name + "：", row: (_, value) => value, gap: true, single: true },
  names: { label: name => name, row: (_, value) => value, single: true },
  nested: { label: name => "- " + name, row: (_, value) => "  - " + value, single: true, close: true },
  items: { row: (_, value, name) => "- " + line(name, value), single: true, close: true },
  table: { row: (_, value, name) => "| " + name + " | " + value + " |", single: true, close: true, head: ["| 事项 | 状态 |", "| --- | --- |"] },
};

const words = (rng, count) => Array.from({ length: count }, () => rng.pick(WORDS)).join("");
const value = rng => (rng.bool(0.75) ? rng.pick(VALUES) : words(rng, rng.int(2, 4)));

const CHANGES = {
  set: (rng, note) => { const row = rng.pick(rng.pick(note.entries).rows); if (row !== note.own) row.value = value(rng); },
  setOwn: (rng, note) => { note.own.value = value(rng); },
  append: (rng, note) => note.entries.push(note.anew()),
  prepend: (rng, note) => note.entries.unshift(note.anew()),
  insert: (rng, note) => note.entries.splice(rng.int(0, note.entries.length), 0, note.anew()),
  drop: (rng, note) => { const at = rng.int(0, note.entries.length - 1); if (note.entries.length > 2 && !note.entries[at].rows.includes(note.own)) note.entries.splice(at, 1); },
  rename: (rng, note) => { const entry = rng.pick(note.entries); entry.name = rng.bool() ? entry.name + words(rng, 1) : words(rng, 1) + entry.name; },
  swap: (rng, note) => { const [i, j] = [rng.int(0, note.entries.length - 1), rng.int(0, note.entries.length - 1)]; [note.entries[i], note.entries[j]] = [note.entries[j], note.entries[i]]; },
  move: (rng, note) => { const [entry] = note.entries.splice(rng.int(0, note.entries.length - 1), 1); note.entries.splice(rng.int(0, note.entries.length), 0, entry); },
  title: (rng, note) => { note.title = "# " + words(rng, rng.int(1, 3)); },
  tail: (rng, note) => { note.tail += words(rng, rng.int(1, 3)) + "。"; },
};

function render({ style, title, tail, entries }) {
  const lines = title ? [title, ""] : [], rows = new Map();
  if (style.head) lines.push(...style.head);
  entries.forEach((entry, n) => {
    if (n && !style.close) lines.push("");
    if (style.label) lines.push(style.label(entry.name), ...(style.gap ? [""] : []));
    entry.rows.forEach((row, i) => { if (i && style.between) lines.push(""); rows.set(row, lines.length); lines.push(style.row(row.field, row.value, entry.name)); });
  });
  if (tail) lines.push("", tail);
  const spot = row => { const n = rows.get(row), from = lines.slice(0, n).reduce((sum, text) => sum + text.length + 1, 0); return { from, to: from + lines[n].length, valueFrom: from + lines[n].lastIndexOf(row.value) }; };
  return { text: lines.join("\n") + "\n", rows, spot };
}

export function templateHistory(rng, versions) {
  const style = STYLES[rng.pick(Object.keys(STYLES))], names = rng.shuffle(NAMES), fields = style.single ? [""] : FIELDS.slice(0, rng.int(1, 3));
  const entryOf = given => ({ name: names.pop() || words(rng, 2), rows: fields.map(field => ({ field, value: given ?? value(rng) })) });
  const note = { style, title: rng.bool(0.6) ? "# " + words(rng, 2) : "", tail: rng.bool(0.4) ? words(rng, 3) + "。" : "", entries: Array.from({ length: rng.int(2, 5) }, () => entryOf(rng.bool(0.4) ? "待定" : null)), own: null, anew: () => entryOf(rng.bool(0.7) ? "待定" : null) };
  note.own = rng.pick(rng.pick(note.entries).rows);
  const before = render(note), start = before.spot(note.own), whole = rng.bool(0.4), lead = /^(?:\s*- )?/.exec(before.text.slice(start.from, start.to))[0].length;
  const passage = whole ? { from: start.from + lead, to: start.to } : { from: start.valueFrom, to: start.valueFrom + note.own.value.length }, later = [];
  for (let version = 0; version < versions; version++) {
    for (let step = rng.int(1, 2); step > 0; step--) CHANGES[rng.pick(Object.keys(CHANGES))](rng, note);
    later.push(render(note));
  }
  const last = later.at(-1), own = last.spot(note.own);
  return { before: before.text, passage, later: later.map(x => x.text), own, verdict: ({ from, to }) => (from === null ? "uncertain" : from >= own.from && to <= own.to ? "right" : "wrong") };
}
