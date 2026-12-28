import {
  isStillCellObject,
  type Still,
  type StillCell,
  type StillRun,
  type StillTableData,
  type StillText,
} from "../../shared/still.ts";

export interface StillVisit {
  readonly id?: (id: string) => string;
  readonly block?: (block: Still) => void;
  readonly run?: (run: StillRun) => void;
}

export function walkStill(blocks: readonly Still[], visit: StillVisit): Still[] {
  const id = visit.id ?? ((value: string) => value);
  const named = (value: { readonly id?: string }) => (value.id === undefined ? {} : { id: id(value.id) });

  const run = (value: StillRun): StillRun => {
    visit.run?.(value);
    switch (value.is) {
      case "footnote":
        return { ...value, id: id(value.id) };
      case "link":
        return { ...value, ...(value.internal ? { to: id(value.to) } : {}), runs: value.runs.map(run) };
      case "text":
      case "math":
      case "picture":
      case "break":
        return value;
      default:
        return value satisfies never;
    }
  };

  const content = (value: StillText): StillText => {
    if (typeof value !== "string") return value.map(run);
    if (value) visit.run?.({ is: "text", text: value });
    return value;
  };

  const cell = (value: StillCell): StillCell =>
    isStillCellObject(value) ? { ...value, content: content(value.content) } : content(value);

  const table = (value: StillTableData) => ({
    head: value.head.map(cell),
    rows: value.rows.map(row => row.map(cell)),
    ...(value.caption === undefined ? {} : { caption: content(value.caption) }),
  });

  const walk = (list: readonly Still[]): Still[] => list.map(block);

  const block = (value: Still): Still => {
    visit.block?.(value);
    switch (value.is) {
      case "title":
      case "numbers":
      case "code":
      case "math":
      case "state":
      case "rule":
      case "page-break":
        return { ...value, ...named(value) };
      case "heading":
      case "paragraph":
        return { ...value, ...named(value), content: content(value.content) };
      case "table":
        return { ...value, ...named(value), ...table(value) };
      case "picture":
        return {
          ...value,
          ...named(value),
          ...(value.caption === undefined ? {} : { caption: content(value.caption) }),
          ...(value.table === undefined ? {} : { table: { ...value.table, ...table(value.table) } }),
        };
      case "list":
        return {
          ...value,
          ...named(value),
          items: value.items.map(item => ({
            ...item,
            ...named(item),
            content: content(item.content),
            ...(item.blocks === undefined ? {} : { blocks: walk(item.blocks) }),
          })),
        };
      case "quote":
        return {
          ...value,
          ...named(value),
          blocks: walk(value.blocks),
          ...(value.attribution === undefined ? {} : { attribution: content(value.attribution) }),
        };
      case "callout":
        return {
          ...value,
          ...named(value),
          ...(value.title === undefined ? {} : { title: content(value.title) }),
          blocks: walk(value.blocks),
        };
      case "group":
        return { ...value, ...named(value), blocks: walk(value.blocks) };
      default:
        return value satisfies never;
    }
  };

  return walk(blocks);
}
