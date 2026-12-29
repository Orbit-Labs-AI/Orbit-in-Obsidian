import { citeStyles, type Author, type CiteStyle, type references } from "../../contracts/cite.ts";
import type { NoteChange } from "../../contracts/docmodel.ts";
import { digest, type Values } from "../../kernel/index.ts";
import { foldText, readingsOf } from "../../shared/match/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Span } from "../../shared/markdown/tree.ts";

type Facts = Omit<Values<typeof references>, "label" | "origin">;
export type Work = Facts & { readonly label: string };
export type Library = ReadonlyMap<string,Work>;
export const styles = Object.keys(citeStyles) as CiteStyle[];
export function styleAt(path:string, normal:CiteStyle, folders:Readonly<Record<string,CiteStyle>>) {
  let best = "", style = normal;
  for (const [key, value] of Object.entries(folders)) {
    const folder = key.replace(/\/+$/, "");
    if (folder.length > best.length && path.startsWith(folder + "/")) { best = folder; style = value; }
  }
  return style;
}
const surname = (name?:Author) => name?.family || name?.whole || name?.given || "";
export const folded = (s:string) => foldText(s).replace(/[^\p{L}\p{N}]/gu,"");
const latin = (s:string) => [...folded(s)].map(c => readingsOf(c)[0] ?? c).join("").replace(/[^a-z0-9]/g,"");
export const legal = (s:string) => /^(?=.*[a-z])[a-z0-9][a-z0-9-]{0,79}$/.test(s);
export function pickLabel(r:Facts, used:ReadonlySet<string>) {
  const word = r.title.match(/[a-zA-Z]{4,}/)?.[0] ?? r.title.slice(0,6);
  const base = (latin(surname(r.authors[0])) + (r.issued?.slice(0,4) ?? "") + latin(word)).slice(0,70);
  const stem = legal(base) ? base : "ref"+base;
  let label = stem;
  for (let n=0;used.has(label);n++) label = stem+(n<26?String.fromCharCode(97+n):"-"+n);
  return label;
}
export const doi = (id:string) => id.trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,"").toLowerCase();
export function isbn13(s:string) {
  const n = s.replace(/[- ]/g,"").toUpperCase();
  if (!/^\d{9}[\dX]$/.test(n)) return n;
  const twelve = "978"+n.slice(0,-1);
  return twelve + (10-[...twelve].reduce((sum,c,i)=>sum+Number(c)*(i%2?3:1),0)%10)%10;
}
export function address(value?:string|null) {
  if (value && /^https?:\/\//i.test(value)) {
    try {
      const u = new URL(value);
      if (u.username || u.password || /^(dx\.)?doi\.org$/i.test(u.hostname)) return "";
      for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
      return u.href;
    } catch { return ""; }
  }
  return "";
}
export function ids(r:Facts) {
  return [r.doi && "doi:"+doi(r.doi), r.isbn && "isbn:"+isbn13(r.isbn), r.pmid && "pmid:"+r.pmid,
    r.arxiv && "arxiv:"+r.arxiv.toLowerCase().replace(/v\d+$/,""),address(r.url)].filter((x):x is string=>!!x);
}
export const yearTitle = (r:Facts) => (r.issued?.slice(0,4)??"")+":"+folded(r.title);
export function same(a:Facts,b:Facts) {
  const match = new Set(ids(a));
  return ids(b).some(s=>match.has(s)) ? "same" : yearTitle(a)===yearTitle(b) ? "maybe" : "no";
}
const typeCode = {article:"J",paper:"C",preprint:"PP",book:"M",chapter:"M",thesis:"D",report:"R",standard:"S",patent:"P",page:"EB/OL",news:"N",dataset:"DS",software:"CP",media:"AV",other:"Z"};
const clean = (s:string) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu," ").trim().replace(/[\\[\]_*<>`~|$]/g,"\\$&").replace(/%%/g,"\\%\\%");
const join = (parts:(string|null|undefined)[], sep=", ") => parts.filter(Boolean).join(sep);
export function authors(r:Facts, style:CiteStyle="plain", names=r.authors) {
  const zh = r.language?.startsWith("zh") ?? /\p{Script=Han}/u.test(r.title);
  const max = style==="apa"?20:style==="ieee"?6:3;
  const many = names.length>max;
  const people = names.slice(0,many && style==="ieee"?1:max).map(({whole,family,given})=>{
    if (whole) return whole;
    if (zh && /\p{Script=Han}/u.test((family??"")+(given??""))) return join([family,given],"");
    const initials = given?.split(/[\s-]+/).filter(Boolean).map(s=>s[0]!.toUpperCase()+(style==="gbt"?"":".")).join(" ");
    if (style==="gbt") return join([family?.toUpperCase(),initials]," ");
    if (style==="apa") return join([family,initials]);
    if (style==="ieee") return join([initials,family]," ");
    return family || given || "";
  });
  if (style==="apa" && many) people.splice(19,1,"…",surname(names.at(-1)));
  else if (many) people.push(zh?"等":"et al.");
  else if (!zh && people.length>1 && (style==="apa"||style==="ieee")) people[people.length-1]=(style==="apa"?"& ":"and ")+people.at(-1);
  return people.join(", ");
}
export function entry(r:Facts,style:CiteStyle) {
  const name = clean(authors(r,style)), title = clean(r.title), year = r.issued?.slice(0,4), code = typeCode[r.kind];
  const [container,publisher,place,volume,issue,pages,edition] = [r.container,r.publisher,r.place,r.volume,r.issue,r.pages,r.edition].map(x=>x?clean(x):"");
  const journal = r.kind==="article" || r.kind==="news";
  const part = r.kind==="chapter" || r.kind==="paper";
  const issueNo = issue?"("+issue+")":"", vol = (volume || "") + issueNo;
  const link = r.doi && /^10\.\d{4,9}\/\S+$/i.test(doi(r.doi)) ? "https://doi.org/"+doi(r.doi) : address(r.url) ||
    (r.arxiv?"https://arxiv.org/abs/"+encodeURIComponent(r.arxiv):r.pmid?"https://pubmed.ncbi.nlm.nih.gov/"+encodeURIComponent(r.pmid):"");
  const url = link && "<"+link.replace(/[\s<>\\]/g,encodeURIComponent)+">";
  const press = join([place,publisher],": ");
  const ed = r.editors && clean(authors(r,style,r.editors));
  const date = r.kind==="page" || r.kind==="news" ? r.issued : year;
  const end = (s:string) => s && !/[.!?。！？]$/.test(s)?s+".":s;
  let parts:(string|null|undefined)[];
  if (style==="gbt") {
    const source = part ? join([ed,container],". ") : container;
    const head = title+"["+code+"]"+(part && source?"//"+source:"");
    const pub = journal?join([source,year,vol]):join([press,date]);
    parts = [name,head,!journal&&!part?source:null,edition,join([pub,pages],": ")+(r.seen?"["+r.seen+"]":"")];
  } else if (style==="apa") {
    parts = [name,"("+(year || "n.d.")+")",journal?title:"*"+title+"*"+(edition?" ("+edition+")":""),
      journal?join([container?"*"+container+"*":"",volume?"*"+volume+"*"+issueNo:issueNo,pages]):join([part?"In "+join([ed,container]):container,publisher,pages]),r.seen];
  } else if (style==="ieee") {
    parts = [join([name,journal||part?"“"+title+"”":"*"+title+"*",container,edition,press,volume && "vol. "+volume,issue && "no. "+issue,pages && "pp. "+pages,date,r.seen])];
  } else parts = [title,name,join([join([container,vol]," "),publisher,pages,date,r.seen])];
  return join([...parts.map(s=>s && end(s)),url]," ");
}
const fingerprint = (s:string) => s.length+":"+digest(s);
export const labels = (r:Facts) => styles.map(s=>fingerprint(entry(r,s)));
export function made(body:string,work:Work) {
  for (const code of work.made??[]) {
    const length = Number(code.split(":")[0]);
    if (length && length<=body.length && fingerprint(body.slice(0,length))===code) return length;
  }
  return 0;
}
type Mark = Span & { label:string; inline:boolean };
type Definition = Span & { body:string; label:string; heading:string; start:number };
export function read(text:string) {
  const tree = parse(text), marks:Mark[] = [], entries = new Map<string,Definition>(), duplicates = new Set<string>();
  const eol = text.includes("\r\n")?"\r\n":"\n";
  let heading="", inside = -1;
  for (const b of tree.blocks()) {
    const {from,to,parent} = tree.locate(b);
    if (from<inside) continue;
    if (b.kind==="heading" && !parent) heading=b.title;
    if (b.kind==="footnote") {
      inside = to;
      const label=b.label, source=text.slice(from,to), start=from+(source.match(/^\s*\[\^[^\]]+\]:[ \t]*/)?.[0].length??0);
      if (entries.has(label) || parent || start===from) duplicates.add(label);
      else entries.set(label,{from,to,start,label,heading,body:text.slice(start,to)});
    } else for (const part of tree.inline(b)) if (part.kind==="footnote") marks.push(part);
  }
  return {tree,text,entries,marks,eol,duplicates,heading};
}
export type Note = ReturnType<typeof read>;
const markOf = (label:string) => "[^"+label+"]";
function put(note:Note, lines:string[], heading:string, changes:NoteChange[]) {
  if (!lines.length) return;
  const {text,eol,entries} = note;
  const last = [...entries.values()].filter(e=>e.heading && e.heading===note.heading).at(-1);
  const title = clean(heading) || (/\p{Script=Han}/u.test(text)?"参考文献":"References");
  const from = last?.to ?? text.length;
  if (!last && ![title,"References","参考文献"].includes(note.heading)) lines.unshift("## "+title);
  const insert=(text.slice(0,from).endsWith(eol+eol)?"":text.slice(0,from).endsWith(eol)?eol:eol+eol)+lines.join(eol+eol);
  const prev = changes.findLast(c=>c.to===from);
  if (prev) changes[changes.indexOf(prev)] = {...prev,insert:prev.insert+insert};
  else changes.push({from,to:from,insert});
}
export function append(note:Note, works:readonly Work[], style:CiteStyle,heading:string, span:Span, pages="") {
  const changes:NoteChange[]=[{...span,insert:works.map(w=>markOf(w.label)).join("")+(pages?" ("+clean(pages)+")":"")}];
  const lines = new Set<string>();
  for (const w of works) if (!note.entries.has(w.label) && !note.duplicates.has(w.label)) lines.add(markOf(w.label)+": "+entry(w,style));
  put(note,[...lines],heading,changes);
  return changes;
}
export function bibliography(note:Note,index:Library,style:CiteStyle,heading:string,anyway:readonly string[]=[]) {
  const changes:NoteChange[]=[], left:string[]=[], lines:string[]=[], slots:Definition[]=[];
  const ordered = new Set(note.marks.filter(m=>!m.inline).map(m=>m.label));
  for (const label of ordered) {
    const work=index.get(label);
    if (!work) continue;
    const d=note.entries.get(label), n=d && made(d.body,work);
    if (note.duplicates.has(label) || d && !n && !anyway.includes(label)) { left.push(label); continue; }
    if (d && (!d.heading || d.heading!==note.heading)) {
      const sep = note.text.slice(0,d.from).match(/(?:\r?\n){1,2}$/)?.[0].length ?? 0;
      changes.push({from:d.from-sep,to:d.to,insert:""});
    } else if (d) slots.push(d);
    lines.push(markOf(label)+": "+entry(work,style)+(d ? d.body.slice(n || d.body.split(/\r?\n/)[0]!.length) : ""));
  }
  const written=lines.length;
  slots.sort((a,b)=>a.from-b.from);
  for (const slot of slots) {
    const insert=lines.shift()!;
    if (note.text.slice(slot.from,slot.to)!==insert) changes.push({from:slot.from,to:slot.to,insert});
  }
  put(note,lines,heading,changes);
  return {changes,left,written};
}
export function adopt(note:Note,old:string,w:Work,style:CiteStyle,heading:string,drop:boolean) {
  const d=note.entries.get(old), changes:NoteChange[]=[];
  const matches=note.marks.filter(m=>m.label===old && m.inline===!d);
  if (note.duplicates.has(old) || !matches.length) return {changes,places:0};
  for (const {from,to} of matches) changes.push({from,to,insert:markOf(w.label)});
  const target=note.entries.get(w.label);
  const extra=drop?"":" "+(d?.body??old);
  if (target && d!==target) {
    if (extra) changes.push({from:target.to,to:target.to,insert:extra});
    if (d) changes.push({from:d.from,to:d.to,insert:""});
  } else {
    const insert=markOf(w.label)+": "+entry(w,style)+extra;
    if (d) changes.push({from:d.from,to:d.to,insert});
    else put(note,[insert],heading,changes);
  }
  return {changes,places:matches.length};
}
