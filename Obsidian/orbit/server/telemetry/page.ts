import { createHash } from "node:crypto";
import { addDays, addMonths, daysBetween } from "../../src/shared/day.ts";
import type { Why } from "../../src/shared/usage.ts";
import type { ErrorRow, OperationRow, Report, VersionRow } from "./report.ts";
import type { Counts } from "./server.ts";
import type { Trouble } from "./store.ts";
import type { Tally } from "./sums.ts";
import { languages, words, type Language } from "./words.ts";

export { languages, type Language };

class Html { readonly text: string; constructor(text: string) { this.text = text; } }
type Part = Html | string | number | false | undefined | readonly Part[];
const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const written = (part: Part): string =>
  part instanceof Html ? part.text : typeof part === "object" ? part.map(written).join("") : part === false || part === undefined ? "" : String(part).replace(/[&<>"']/g, sign => escapes[sign]!);
/** Everything that is put in is escaped, except for what this function itself made. */
function html(parts: TemplateStringsArray, ...values: readonly Part[]): Html { return new Html(String.raw({ raw: parts }, ...values.map(written))); }

/** The newest version is gold and the older ones slate, so an update is seen as gold that fills the days. */
const css = `
:root { color-scheme: light dark; --ground: #f1f3f3; --sheet: #fff; --ink: #17181b; --soft: #4b565a; --line: #d3d9da; --gold: #a07a24; --news: #7a5a14; --slate: #64747a; --pale: #93a1a6; --faint: #bcc6c9; --bad: #9c2f1f; }
@media (prefers-color-scheme: dark) { :root { --ground: #141518; --sheet: #1c1e22; --ink: #ecebe6; --soft: #b3b8b9; --line: #34383d; --gold: #dcc78f; --news: #dcc78f; --slate: #8a979c; --pale: #667278; --faint: #474f54; --bad: #f0a08f; } }
* { box-sizing: border-box; margin: 0; }
html { background: var(--ground); color: var(--ink); font: 16px/1.6 "PingFang SC", -apple-system, "Noto Sans CJK SC", "Microsoft YaHei", sans-serif; text-autospace: normal; -webkit-text-size-adjust: 100%; }
body { max-width: 1120px; margin: 0 auto; padding: 20px clamp(16px, 4vw, 48px) 80px; }
a { color: inherit; text-underline-offset: 3px; }
a, button, summary, input { min-height: 44px; }
:focus-visible { outline: 3px solid var(--gold); outline-offset: 2px; }
button { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.bar { display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 24px; }
.bar > * { display: flex; flex-wrap: wrap; column-gap: 20px; }
.bar a, .bar button { display: inline-flex; align-items: center; }
.bar [aria-current] { font-weight: 600; text-decoration: none; box-shadow: inset 0 -3px var(--gold); }
h1 { margin: 28px 0 6px; font-size: clamp(27px, 4.4vw, 46px); font-weight: 600; line-height: 1.25; text-wrap: balance; }
h2 { margin: 64px 0 12px; font-size: 24px; font-weight: 600; line-height: 1.35; }
p { max-width: 44em; color: var(--soft); text-wrap: pretty; }
p + p, .note { margin-top: 8px; }
.trouble { margin-top: 20px; padding: 14px 18px; background: var(--sheet); color: var(--bad); font-weight: 600; max-width: none; } .trouble p { color: inherit; max-width: none; } .trouble code { display: inline-block; } .trouble + p { margin-top: 20px; }
.chart { margin-top: 28px; }
.plot { position: relative; height: clamp(170px, 26vw, 300px); padding-top: 24px; border-bottom: 1px solid var(--ink); }
.plot svg { display: block; width: 100%; height: 100%; }
.top { position: absolute; top: 0; left: 0; right: 0; border-bottom: 1px solid var(--line); height: 24px; color: var(--soft); font-size: 14px; line-height: 20px; }
.v0 { fill: var(--gold); } .v1 { fill: var(--slate); } .v2 { fill: var(--pale); } .v3 { fill: var(--faint); } .odd rect { fill: var(--bad); }
.days, .weeks { display: grid; column-gap: 0; color: var(--soft); font-size: 14px; font-variant-numeric: tabular-nums; }
.days { margin-top: 4px; } .days span { text-align: center; grid-row: 1; }
.weeks { margin-top: 2px; color: var(--ink); font-size: 16px; }
.weeks span { grid-row: 1; margin-right: 3px; padding: 3px 0 0 1px; border-top: 3px solid var(--line); font-weight: 600; white-space: nowrap; }
${[28, 29, 30, 31].map(n => ".m" + n + "{grid-template-columns:repeat(" + n + ",minmax(0,1fr))}").join("")}
${Array.from({ length: 31 }, (_, i) => ".f" + (i + 1) + "{grid-column-start:" + (i + 1) + "}").join("")}
${Array.from({ length: 7 }, (_, i) => ".s" + (i + 1) + "{grid-column-end:span " + (i + 1) + "}").join("")}
table { width: 100%; margin-top: 16px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th { padding: 6px 20px 6px 0; border-bottom: 1px solid var(--ink); text-align: left; font-weight: 600; vertical-align: bottom; }
td { padding: 9px 20px 9px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
th.n, td.n { text-align: right; } th:last-child, td:last-child { padding-right: 0; }
td:first-child { font-weight: 600; overflow-wrap: anywhere; }
.version { white-space: nowrap; } .swatch { display: inline-block; width: 13px; height: 13px; margin-right: 9px; }
.long { display: flex; align-items: center; gap: 12px; min-width: 0; } .long span { flex: none; min-width: 2.2em; text-align: right; }
.long svg { flex: 1; width: 0; min-width: 60px; height: 12px; } .long rect { fill: var(--slate); }
.list span { display: inline-block; margin-right: 14px; white-space: nowrap; }
code { font: 14px/1.6 Menlo, "SF Mono", Consolas, monospace; overflow-wrap: anywhere; }
.trail code { display: block; } .trail code + code, .file { color: var(--soft); }
.new { display: block; color: var(--news); font-weight: 600; }
details { margin-top: 14px; } summary { display: list-item; padding: 9px 0; cursor: pointer; }
.unused { columns: 15em; column-gap: 32px; padding: 0; list-style: none; } .unused li { overflow-wrap: anywhere; }
form.sign { display: grid; gap: 14px; max-width: 400px; margin-top: 18vh; }
form.sign h1 { margin: 0 0 10px; } form.sign label { display: grid; gap: 6px; font-weight: 600; }
form.sign input { width: 100%; padding: 8px 12px; border: 1px solid var(--soft); border-radius: 0; background: var(--sheet); color: inherit; font: inherit; font-size: 18px; }
form.sign button { justify-self: start; padding: 0 26px; background: var(--ink); color: var(--ground); font-weight: 600; text-decoration: none; }
form.sign p { color: var(--bad); font-weight: 600; }
@media (max-width: 960px) {
  h2 { margin-top: 52px; font-size: 22px; }
  .days span:not(.key) { visibility: hidden; } .days .key { overflow: visible; }
  .wide thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wide, .wide tbody { display: block; } .wide tr { display: block; padding: 12px 0; border-bottom: 1px solid var(--line); }
  .wide td { display: flex; justify-content: space-between; gap: 20px; padding: 3px 0; border: 0; text-align: right; }
  .wide td[data-name]::before { content: attr(data-name); flex: none; color: var(--soft); font-weight: 400; text-align: left; }
  .wide td:first-child { font-size: 17px; text-align: left; } .wide td:empty { display: none; }
  .wide .trail { display: block; text-align: left; } .wide .trail::before { display: none; }
  .who tr { display: flex; flex-wrap: wrap; column-gap: 24px; } .who td { flex: 0 0 100%; } .who td.n { flex: 0 1 auto; gap: 7px; }
  .wide .long { flex: 1; } .list span { margin: 0 0 0 14px; } .new { text-align: right; }
}`;
export const style = { source: "'sha256-" + createHash("sha256").update(css).digest("base64") + "'" };

type Words = typeof words.en;
const document = (w: Words, body: Html): string => written(html`<!doctype html>
<html lang="${w.code}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${w.title}</title><style>${new Html(css)}</style>
<body>${body}</body></html>`);
const otherOf = (language: Language): Language => language === "zh" ? "en" : "zh";

export function signIn(language: Language, problem?: "wrong" | "busy" | "unset"): string {
  const w = words[language];
  return document(w, html`<div class="bar"><span></span><nav><a href="/?lang=${otherOf(language)}" lang="${words[otherOf(language)].code}">${w.other}</a></nav></div>
<form class="sign" method="post" action="/sign-in?lang=${language}"><h1>${w.title}</h1>
<input type="text" name="user" autocomplete="username" value="orbit" hidden>
<label>${w.phrase}<input type="password" name="phrase" autocomplete="current-password" required maxlength="300" autofocus${problem ? html` aria-describedby="problem"` : ""}></label>
${problem && html`<p id="problem" role="alert">${w[problem]}</p>`}<button>${w.enter}</button></form>`);
}

const percent = (part: number, whole: number): string => whole === 0 ? "0%" : part > 0 && part / whole < 0.01 ? "< 1%" : Math.round(100 * part / whole) + "%";
const sum = (numbers: Iterable<number>): number => { let all = 0; for (const n of numbers) all += n; return all; };
const long = (value: number, most: number, label: string | number = value): Html =>
  html`<div class="long"><svg aria-hidden="true"><rect width="${most ? (100 * value / most).toFixed(1) : 0}%" height="100%"/></svg><span>${label}</span></div>`;
const list = (tally: Tally, name: (key: string) => string = key => key): Html => html`<div class="list">${Object.entries(tally).map(([key, n]) => html`<span>${name(key)} ${n}</span> `)}</div>`;
const shade = (i: number): string => "v" + Math.min(i, 3);

function chart(w: Words, report: Report): Html {
  const first = report.month + "-01", count = daysBetween(first, addMonths(first, 1)), order = report.versions.map(({ version }) => version).reverse();
  const most = Math.max(1, ...report.days.filter(day => !day.odd).map(day => day.messages)), column = (day: string): number => daysBetween(first, day);
  const bars = report.days.map(({ day, versions, messages, devices, odd }) => {
    const top = odd ? messages : most;
    let height = 0;
    return html`<g${odd && html` class="odd"`}><title>${day}: ${w.devices} ${devices}, ${w.messages} ${messages}</title>${order.filter(version => versions[version]).map(version => {
      const size = 100 * versions[version]! / top;
      height += size;
      return html`<rect class="${shade(order.length - 1 - order.indexOf(version))}" x="${column(day) + 0.1}" y="${(100 - height).toFixed(2)}" width="0.8" height="${size.toFixed(2)}"/>`;
    })}</g>`;
  });
  const weeks = report.weeks.map(({ monday, devices }) => {
    const from = Math.max(0, column(monday)), to = Math.min(count, column(addDays(monday, 7)));
    return html`<span class="f${from + 1} s${to - from}" title="${monday}">${devices}</span>`;
  });
  return html`<figure class="chart"><figcaption><p>${w.chart}</p></figcaption>
<div class="plot"><div class="top" aria-hidden="true">${most}</div><svg viewBox="0 0 ${count} 100" preserveAspectRatio="none" role="img" aria-label="${w.chart}">${bars}</svg></div>
<div class="days m${count}" aria-hidden="true">${Array.from({ length: count }, (_, i) => html`<span class="f${i + 1}${i % 7 === 0 ? " key" : ""}">${i + 1}</span>`)}</div>
<p class="note">${w.weeks}</p><div class="weeks m${count}">${weeks}</div></figure>`;
}

function versionTable(w: Words, rows: readonly VersionRow[], last: Tally): Html {
  const name = (key: string): string => w.names[key] ?? key, all = sum(Object.values(last));
  return html`<table class="wide"><thead><tr><th>${w.version}</th><th class="n">${w.messages}</th><th class="n">${w.share}</th><th>${w.system}</th><th>${w.app}</th><th>${w.workspace}</th><th>${w.carrier}</th><th>${w.notes}</th></tr></thead><tbody>
${rows.map((row, i) => html`<tr><td><span class="version"><svg class="swatch" aria-hidden="true"><rect class="${shade(i)}" width="13" height="13"/></svg>${row.version}</span></td><td class="n" data-name="${w.messages}">${row.messages}</td><td class="n" data-name="${w.share}">${percent(last[row.version] ?? 0, all)}</td>
<td data-name="${w.system}">${list(row.system, name)}</td><td data-name="${w.app}">${list(row.app)}</td><td data-name="${w.workspace}">${list(row.workspace, name)}</td><td data-name="${w.carrier}">${list(row.carrier, name)}</td><td data-name="${w.notes}">${list(row.notes, key => w.sizes[Number(key)]!)}</td></tr>`)}</tbody></table>`;
}

/** The first rows at once, all others behind a line that opens them. */
function folded<T>(w: Words, rows: readonly T[], shown: number, table: (rows: readonly T[]) => Html): Html {
  return html`${table(rows.slice(0, shown))}${rows.length > shown && html`<details><summary>${w.more(rows.length - shown)}</summary>${table(rows.slice(shown))}</details>`}`;
}

function operations(w: Words, { operations: rows, unused, versions }: Report): Html {
  const most = Math.max(0, ...rows.map(row => row.devices)), who = ["person", "agent", "itself"] as const;
  const table = (some: readonly OperationRow[]): Html => html`<table class="wide who"><thead><tr><th>${w.operation}</th><th>${w.devices}</th>${who.map(one => html`<th class="n">${w[one]}</th>`)}</tr></thead><tbody>
${some.map(row => html`<tr><td>${row.op}</td><td data-name="${w.devices}">${long(row.devices, most)}</td>${who.map(one => html`<td class="n" data-name="${w[one]}">${row.by[one] ?? 0}</td>`)}</tr>`)}</tbody></table>`;
  return html`<h2>${w.operations}</h2>${rows.length ? html`<p>${w.named}</p>${folded(w, rows, 15, table)}` : html`<p>${w.noUse}</p>`}
${unused.length > 0 && html`<details><summary>${w.unused(unused.length, versions[0]!.version)}</summary><ul class="unused">${unused.map(op => html`<li>${op}</li>`)}</ul></details>`}`;
}

function slow(w: Words, rows: readonly OperationRow[]): Html {
  const all = ({ calls }: OperationRow): number => sum(calls), late = ({ calls: [, , second, ten] }: OperationRow): number => second + ten;
  const worst = rows.filter(row => late(row) > 0 || Object.keys(row.bad).length > 0)
    .sort((a, b) => late(b) / all(b) - late(a) / all(a) || sum(Object.values(b.bad)) - sum(Object.values(a.bad)));
  const table = (some: readonly OperationRow[]): Html => html`<table class="wide"><thead><tr><th>${w.operation}</th><th class="n">${w.calls}</th><th>${w.second}</th><th class="n">${w.ten}</th><th>${w.refusals}</th></tr></thead><tbody>
${some.map(row => html`<tr><td>${row.op}</td><td class="n" data-name="${w.calls}">${all(row)}</td><td data-name="${w.second}">${long(late(row), all(row), percent(late(row), all(row)))}</td><td class="n" data-name="${w.ten}">${percent(row.calls[3], all(row))}</td><td data-name="${w.refusals}">${Object.keys(row.bad).length > 0 && list(row.bad)}</td></tr>`)}</tbody></table>`;
  return html`<h2>${w.slow}</h2>${worst.length ? html`<p>${w.codes}</p>${folded(w, worst, 10, table)}` : html`<p>${w.allWell}</p>`}`;
}

function errors(w: Words, rows: readonly ErrorRow[], rest: number): Html {
  const table = (some: readonly ErrorRow[]): Html => html`<table class="wide"><thead><tr><th>${w.error}</th><th>${w.place}</th><th class="n">${w.devices}</th><th class="n">${w.messages}</th><th>${w.version}</th></tr></thead><tbody>
${some.map(row => html`<tr><td>${row.kind}, ${row.in}</td><td class="trail" data-name="${w.place}">${row.source.length ? row.source.map(line => {
      const [file, ...code] = line.split(" ");
      return html`<code>${line === "?" ? w.unknownPlace : html`<span class="file">${file}</span> ${code.join(" ")}`}</code>`;
    }) : w.noPlace}</td><td class="n" data-name="${w.devices}">${row.devices}</td><td class="n" data-name="${w.messages}">${row.messages}</td><td data-name="${w.version}"><div><span class="version">${row.version}</span>${row.fresh && html`<span class="new">${w.fresh}</span>`}</div></td></tr>`)}</tbody></table>`;
  return html`<h2>${w.errors}</h2>${rows.length ? html`<p>${w.met}</p>${folded(w, rows, 10, table)}` : html`<p>${w.noErrors}</p>`}${rest > 0 && html`<p class="note">${w.rest(rest)}</p>`}`;
}

function door(w: Words, counts: Counts, broken: number): Html {
  const rows = [...counts.refused].flatMap(([version, reasons]) => [...reasons].map(([why, n]): [string, Why, number] => [version, why, n])).sort((a, b) => b[2] - a[2]);
  const away = sum(counts.unavailable.values());
  return html`<h2>${w.door}</h2>${rows.length ? html`<table class="wide"><thead><tr><th>${w.reason}</th><th>${w.version}</th><th class="n">${w.messages}</th></tr></thead><tbody>
${rows.map(([version, why, n]) => html`<tr><td>${w.why[why]}</td><td data-name="${w.version}">${version || w.unknownVersion}</td><td class="n" data-name="${w.messages}">${n}</td></tr>`)}</tbody></table>` : html`<p>${w.noDoor}</p>`}
${counts.tooMany > 0 && html`<p class="note">${w.tooMany(counts.tooMany)}</p>`}${away > 0 && html`<p class="note">${w.away(away)}</p>`}${broken > 0 && html`<p class="note">${w.broken(broken)}</p>`}`;
}

/** Most requests first. A stranger can invent versions, so only a few stand here. */
function unannounced(w: Words, days: Counts["unannounced"]): Html | undefined {
  const all = new Map<string, { requests: number; days: number }>();
  for (const versions of days.values()) for (const [version, n] of versions) {
    const one = all.get(version) ?? { requests: 0, days: 0 };
    all.set(version, { requests: one.requests + n, days: one.days + 1 });
  }
  const shown = [...all].filter(([version]) => version !== "").sort(([, a], [, b]) => b.requests - a.requests).slice(0, 5);
  const others = sum([...all.values()].map(one => one.requests)) - sum(shown.map(([, one]) => one.requests));
  if (!shown.length) return undefined;
  return html`<div class="trouble" role="alert">${shown.map(([version, one]) => html`<p>${w.unannounced(version, one.requests, one.days)}</p>`)}<p>${w.announce}</p>${others > 0 && html`<p>${w.others(others)}</p>`}</div>`;
}

export interface Shown {
  readonly report?: Report;
  readonly today?: string;
  /** From when the sums are. */
  readonly from?: number | undefined;
  /** Newer sums are on their way. */
  readonly making?: boolean;
  readonly trouble?: Trouble | undefined;
  readonly counts: Counts;
  readonly broken?: ReadonlyMap<string, number>;
}
export function page(language: Language, { report, today = "", from, making = false, trouble, counts, broken = new Map() }: Shown): string {
  const w = words[language], other = otherOf(language), month = report?.month, months = [...new Set([...report?.months ?? [], ...month ? [month] : []])].sort();
  const link = (to: string, one: Language): string => "/?" + (to && "month=" + to + "&") + "lang=" + one, odd = report?.days.filter(day => day.odd) ?? [];
  return document(w, html`<div class="bar"><nav aria-label="${w.months}">${months.map(one => html`<a href="${link(one, language)}"${one === month && html` aria-current="page"`}>${w.month(one)}</a>`)}</nav>
<div><a href="${link(month ?? "", other)}" lang="${words[other].code}">${w.other}</a>${month && html`<a href="/export?from=${month}-01&to=${addDays(addMonths(month + "-01", 1), -1)}">${w.save}</a>`}<form method="post" action="/sign-out?lang=${language}"><button>${w.leave}</button></form></div></div>
<main>${report ? html`<h1>${report.days.length ? w.used(report.devices, w.month(report.month), today.startsWith(report.month)) : w.nothing(w.month(report.month))}</h1>` : html`<h1>${w.title}</h1>`}
${trouble && html`<p class="trouble" role="alert">${w.trouble[trouble]}</p>`}${unannounced(w, counts.unannounced)}
${from !== undefined && html`<p>${w.from(from, making)}</p>`}
${report && report.days.length > 0 && html`${today.startsWith(report.month) && html`<p>${w.today}</p>`}${chart(w, report)}
${odd.length > 0 && html`<p class="trouble">${w.odd(odd.map(({ day, messages }) => day.replaceAll("-", "\u2011") + " (" + messages + ")").join(", "))} <code>pulse delete --day ${odd[0]!.day}</code></p>`}
<details><summary>${w.byDay}</summary><table><thead><tr><th>${w.day}</th><th class="n">${w.devices}</th><th class="n">${w.messages}</th></tr></thead><tbody>${report.days.map(({ day, devices, messages }) => html`<tr><td>${day}</td><td class="n">${devices}</td><td class="n">${messages}</td></tr>`)}</tbody></table></details>
<h2>${w.versions}</h2>${versionTable(w, report.versions, report.days.at(-1)!.versions)}
${operations(w, report)}${slow(w, report.operations)}${errors(w, report.errors, report.rest)}`}
${door(w, counts, sum(broken.values()))}</main>`);
}
