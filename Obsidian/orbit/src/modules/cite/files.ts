import { referenceKinds, type Author, type ReferenceFacts, type ReferenceKind } from "../../contracts/cite.ts";
import { address, doi, pickLabel } from "./text.ts";

type Row = Record<string,unknown>;
export const object = (v:unknown):Row => v && typeof v==="object" && !Array.isArray(v) ? v as Row : {};
export const plain = (v:unknown):string => (Array.isArray(v)?plain(v[0]):typeof v==="string"||typeof v==="number"?String(v):"").replace(/<[^>]*>/g,"").replaceAll("&amp;","&").replaceAll("&lt;","<").replaceAll("&gt;",">").replace(/\s+/g," ").trim();
export const compact = <T extends object>(r:T) => Object.fromEntries(Object.entries(r).filter(([,v])=>v!=null && v!=="")) as T;
const types:Record<string,ReferenceKind> = {"article-journal":"article","paper-conference":"paper","article-newspaper":"news",webpage:"page",motion_picture:"media",manuscript:"preprint",posted_content:"preprint","posted-content":"preprint","journal-article":"article","proceedings-article":"paper",inbook:"chapter",incollection:"chapter",inproceedings:"paper",phdthesis:"thesis",mastersthesis:"thesis",techreport:"report",online:"page",misc:"other"};
const kind = (name:string):ReferenceKind => Object.hasOwn(referenceKinds,name)?name as ReferenceKind:Object.hasOwn(types,name)?types[name]!:"other";
const names = (v:unknown):Author[] => Array.isArray(v)?v.map(person=>{
  const a=object(person);
  return compact({family:plain(a.family),given:plain(a.given),whole:plain(a.literal||a.name||person)});
}):[];
const fields = {container:"container-title",publisher:"publisher",place:"publisher-place",volume:"volume",issue:"issue",pages:"page",edition:"edition",version:"version",doi:"DOI",arxiv:"arxiv",pmid:"PMID",isbn:"ISBN",url:"URL",language:"language",abstract:"abstract"} as const;
function date(v:unknown) {
  const parts = object(v)["date-parts"];
  return Array.isArray(parts)&&Array.isArray(parts[0])?parts[0].map((x,i)=>String(x).padStart(i?2:4,"0")).join("-"):plain(v);
}
function decoded(v:string) {
  try { return JSON.parse(v) as unknown; } catch { return v; }
}
export function csl(input:unknown):ReferenceFacts {
  const data=object(input), left = {...data};
  const take = (k:string)=>{delete left[k];return data[k];};
  const facts=Object.fromEntries(Object.entries(fields).map(([key,name])=>[key,plain(take(name))]));
  if (facts.doi) facts.doi=doi(facts.doi);
  if (facts.doi && !address(facts.url)) delete facts.url;
  const seen=date(take("accessed"));
  const row=compact({kind:kind(plain(take("type"))),title:plain(take("title")),authors:names(take("author")),issued:date(take("issued")), ...facts,
    ...(data.editor?{editors:names(take("editor"))}:{}),...(/^\d{4}-\d\d-\d\d$/.test(seen)?{seen:seen as NonNullable<ReferenceFacts["seen"]>}:{})});
  if (!row.title) throw new Error("title");
  const more = Object.fromEntries(Object.entries(left).map(([k,v])=>[k,JSON.stringify(v)]));
  return Object.keys(more).length?{...row,more}:row;
}
const dateParts = (s:string)=>({"date-parts":[s.split("-").map(Number)]});
const people = (a:readonly Author[])=>a.map(({family,given,whole})=>compact({family,given,literal:whole}));
const cslType = (k:ReferenceKind) => Object.keys(types).find(t=>types[t]===k && !["inbook","incollection","phdthesis","techreport","misc"].includes(t)) ?? k;
function toCSL(r:ReferenceFacts) {
  return compact({...Object.fromEntries(Object.entries(r.more??{}).map(([k,v])=>[k,decoded(v)])),
    ...Object.fromEntries(Object.entries(fields).map(([k,v])=>[v,r[k as keyof typeof fields]])),
    title:r.title,type:cslType(r.kind),author:people(r.authors),editor:r.editors&&people(r.editors),issued:r.issued&&dateParts(r.issued),accessed:r.seen&&dateParts(r.seen)});
}
const accents:Record<string,string>={"'":"\u0301",'"':"\u0308","`":"\u0300","^":"\u0302","~":"\u0303","c":"\u0327"};
const latex = (s:string) => s.replace(/\\(['"`^~c])\s*\{?([a-zA-Z])\}?/g,(_,mark:string,char:string)=>(char+accents[mark]).normalize()).replace(/[{}]/g,"").replace(/\\([&#_%$])/g,"$1");
function bibNames(s:string) {
  return s.split(/\s+and\s+/i).map(raw=>{
    if (raw.startsWith("{")) return {literal:latex(raw)};
    const parts=latex(raw).split(/,\s*/);
    if (parts.length>1) return {family:parts.shift(),given:parts.join(", ")};
    const words=parts[0]!.split(/\s+/);
    return {family:words.pop(),given:words.join(" ")};
  });
}
function bib(source:string,errors:string[]) {
  const strings=new Map<string,string>(), records=new Map<string,Record<string,string>>();
  const header=/^\s*@(\w+)\s*[{(]/gm;
  for (const section of source.split(/(?=^[ \t]*@\w+\s*[{(])/m)) {
    header.lastIndex=0;
    const h=header.exec(section);
    if (!h) continue;
    const type=h[1]!.toLowerCase();
    if (type==="comment"||type==="preamble") continue;
    let i=header.lastIndex, key="string";
    const space=()=>{while (/\s/.test(section.charAt(i))) i++;};
    const word=()=>{space();const start=i;while (/[^\s,=})#]/.test(section.charAt(i)) && i<section.length) i++;return section.slice(start,i);};
    try {
      if (type!=="string") {key=word();space();if (!key||section[i++]!==",") throw Error();}
      const fields:Record<string,string>=Object.create(null);
      for (;;) {
        space();
        if (section[i]==="}"||section[i]===")") break;
        const field=word().toLowerCase();
        space();
        if (!field||section[i++]!=="=") throw Error();
        let value="";
        for (;;) {
          space();
          const open=section[i];
          if (open==="{"||open==='"') {
            const from=++i;
            let level=0;
            while(i<section.length) {
              const c=section[i++]!;
              if (c==="\\") i++;
              else if (level===0 && c===(open==="{"?"}":'"')) break;
              else if (c==="{") level++;
              else if (c==="}") level--;
            }
            value+=section.slice(from,i-1);
          } else {
            const name=word();
            if(!name) throw Error();
            value+=strings.get(name.toLowerCase())??name;
          }
          space();
          if (section[i]!=="#") break;
          i++;
        }
        if (type==="string") strings.set(field,value); else fields[field]=value;
        if (section[i]===",") i++;
      }
      if(type!=="string") records.set(key,{...fields,type});
    } catch { errors.push(key); }
  }
  const rows:ReferenceFacts[]=[];
  for(const [id,item] of records) {
    try {
      const {crossref,author,editor,journal,booktitle,address,year,date,number,pages,eprint,urldate,orbitcsl,...other}={...records.get(item.crossref??""),...item};
      if (orbitcsl) { rows.push(csl(JSON.parse(decodeURIComponent(orbitcsl)))); continue; }
      const data:Row=Object.fromEntries(Object.entries(other).map(([k,v])=>[["doi","url","isbn","pmid"].includes(k)?k.toUpperCase():k,latex(v)]));
      rows.push(csl(compact({...data,id,author:author?bibNames(author):[],editor:editor?bibNames(editor):undefined,
        "container-title":journal??booktitle??records.get(crossref??"")?.title,"publisher-place":address,issued:date??year,issue:number,page:pages,arxiv:eprint,accessed:urldate,crossref})));
    } catch { errors.push(id); }
  }
  return rows;
}
export function parseFile(text:string) {
  const errors:string[]=[], rows:ReferenceFacts[]=[];
  if (/^\s*[[{]/.test(text)) {
    const data:unknown=decoded(text);
    for(const [i,value] of (Array.isArray(data)?data:[data]).entries()) {
      try { rows.push(csl(value)); } catch { errors.push(plain(object(value).id)||String(i+1)); }
    }
  } else rows.push(...bib(text,errors));
  return {rows,errors};
}
const bibType:Partial<Record<ReferenceKind,string>>={article:"article",book:"book",paper:"inproceedings",chapter:"incollection",report:"techreport",thesis:"phdthesis"};
export function serialize(rows:readonly ReferenceFacts[],bibtex:boolean) {
  const used=new Set<string>();
  if (!bibtex) return JSON.stringify(rows.map(toCSL),null,2);
  return rows.map(r=>{
    const key=pickLabel(r,used);
    used.add(key);
    const fields=compact({title:r.title,author:r.authors.map(a=>a.whole || [a.family,a.given].filter(Boolean).join(", ")).join(" and "),year:r.issued?.slice(0,4),
      [r.kind==="article"?"journal":"booktitle"]:r.container,publisher:r.publisher,volume:r.volume,number:r.issue,pages:r.pages,doi:r.doi,isbn:r.isbn,url:r.url,
      orbitcsl:encodeURIComponent(JSON.stringify(toCSL(r)))});
    return "@"+(bibType[r.kind]??"misc")+"{"+key+",\n"+Object.entries(fields).map(([k,v])=>"  "+k+" = {"+v!.replace(/[{}\\\r\n]/g," ")+"}").join(",\n")+"\n}";
  }).join("\n\n");
}
