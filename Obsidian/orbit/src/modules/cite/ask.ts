import type { ReferenceFacts, Origin } from "../../contracts/cite.ts";
import type { Net, Web } from "../../contracts/services.ts";
import type { Words } from "../../kernel/index.ts";
import { csl, compact, object, plain } from "./files.ts";
import { doi, folded, ids, isbn13, same } from "./text.ts";

type Query = {key:"doi"|"arxiv"|"isbn"|"pmid"|"title";value:string};
export function question(s:string):Query|null {
  const v=s.trim();
  let m=v.match(/^(?:(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*))?(10\.\d{4,9}\/[a-z0-9][a-z0-9._;()/:+-]{0,240})$/i);
  if (m && !/\.\.|\.md$|:\/\//i.test(m[1]!)) return {key:"doi",value:doi(m[1]!)};
  m=v.match(/^(?:https?:\/\/arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?)(?:\.pdf)?$/i);
  if (m) return {key:"arxiv",value:m[1]!};
  m=v.match(/^(?:https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/|pmid:\s*)?(\d{1,9})\/?$/i);
  if (m) return {key:"pmid",value:m[1]!};
  m=v.match(/^(?:isbn(?:-1[03])?:?\s*|https?:\/\/openlibrary\.org\/isbn\/)?([\d -]{9,23}[\dX])$/i);
  if (m && /^\d{13}$/.test(isbn13(m[1]!))) return {key:"isbn",value:isbn13(m[1]!)};
  if (!v || v.length>240 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\[\]{}<>#|\/\\@!?。！？`]|(?:^|\s)(?:file|https?|doi|data):|\.\s|\.[a-z0-9]{1,8}$|\.$/iu.test(v)) return null;
  return {key:"title",value:v};
}
export type Answer = ReferenceFacts & {origin:Origin;register:string;sure:boolean;notice?:"retracted"|"corrected"|"doubted";noticeLink?:string;published?:string;zotero?:string};
type Response = {status:number;data:unknown};
type Load = (url:string)=>Promise<Response>;
const values=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const crossref="https://api.crossref.org/works";
const dataCite="https://api.datacite.org/dois/application/vnd.citationstyles.csl+json/";
function notices(item:Record<string,unknown>):Pick<Answer,"notice"|"noticeLink"|"published"> {
  const note=values(item["updated-by"]).map(object).find(u=>/retract|concern|correct|errat/i.test(plain(u.type)));
  const published=plain(object(values(object(item.relation)["is-preprint-of"])[0]).id);
  return {...(published?{published}:{}),...note && {notice:/retract/i.test(plain(note.type))?"retracted":/concern/i.test(plain(note.type))?"doubted":"corrected",...note.DOI?{noticeLink:"https://doi.org/"+doi(plain(note.DOI))}:{}}};
}
export function sure(a:ReferenceFacts,b:ReferenceFacts) {
  if(same(a,b)==="same") return true;
  const x=folded(a.title),y=folded(b.title);
  const first=(r:ReferenceFacts)=>folded(r.authors[0]?.family||r.authors[0]?.whole||"");
  if(!first(a) || first(a)!==first(b) || !a.issued || !b.issued || Math.abs(Number(a.issued.slice(0,4))-Number(b.issued.slice(0,4)))>1) return false;
  const pairs=(s:string)=>new Set([...s].map((_,i)=>s.slice(i,i+2)));
  const p=pairs(x),q=pairs(y);
  return 2*[...p].filter(v=>q.has(v)).length>=0.9*(p.size+q.size);
}
export async function lookup(text:string, load:Load):Promise<Answer[]> {
  const q=question(text);
  if(!q) return [];
  const {key,value}=q, id=encodeURIComponent(value);
  let register="Crossref", reply:Response;
  if(key==="isbn") {
    register="Open Library";
    reply=await load("https://openlibrary.org/api/books?bibkeys=ISBN:"+id+"&jscmd=data&format=json");
    const item=object(object(reply.data)["ISBN:"+value]);
    return item.title?[{...csl({type:"book",title:item.title,ISBN:value,author:item.authors,publisher:object(values(item.publishers)[0]).name,issued:plain(item.publish_date).match(/\d{4}/)?.[0]}),register,sure:true,origin:"register"}]:[];
  }
  if(key==="pmid") {
    register="Europe PMC";
    reply=await load("https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=ext_id:"+id+"%20AND%20src:MED&format=json");
    return values(object(object(reply.data).resultList).result).map(object).filter(x=>plain(x.pmid)===value).map(item=>({
      ...csl({title:item.title,type:"article",author:[{literal:item.authorString}],issued:item.pubYear,"container-title":item.journalTitle,DOI:item.doi,PMID:value}),register,sure:true,origin:"register"}));
  }
  if(key==="title") reply=await load(crossref+"?query.bibliographic="+id+"&rows=10");
  else if(key==="arxiv") {
    register="DataCite";
    reply=await load(dataCite+"10.48550/arXiv."+id.replace(/v\d+$/i,""));
  } else {
    reply=await load(crossref+"/"+value+"/transform/application/vnd.citationstyles.csl+json");
    if(reply.status===404) {register="DataCite";reply=await load(dataCite+value);}
  }
  if (reply.status!==200) throw Error(register);
  const items=key==="title"?values(object(object(reply.data).message).items):[reply.data];
  return items.map(object).map(item=>{
    const facts=csl(item), match=key==="arxiv"?"10.48550/arxiv."+value.replace(/v\d+$/i,""):value;
    const certain=key!=="title" && ids(facts).includes("doi:"+match);
    return {...facts,...(key==="arxiv" && certain?{arxiv:value}:{}),...notices(item),register,sure:certain,origin:"register"};
  });
}
export function requests(now:()=>number) {
  const cache=new Map<string,{time:number;answer:Response}>(), queues=new Map<string,Promise<unknown>>();
  return (web:Web, signal:AbortSignal):Load=>async url=>{
    const host=new URL(url).hostname;
    const begin=async()=>{
      signal.throwIfAborted();
      const hit=cache.get(url);
      if(hit && now()-hit.time<86_400_000) return hit.answer;
      const response=await web.fetch({url,kind:"page",most:1_000_000},signal);
      const answer={status:response.status,data:response.status===200?JSON.parse(new TextDecoder().decode(response.body)) as unknown:null};
      if(answer.status===200) {
        if(cache.size>=100) cache.delete(cache.keys().next().value!);
        cache.set(url,{time:now(),answer});
      }
      return answer;
    };
    const next=(queues.get(host)??Promise.resolve()).then(begin,begin);
    queues.set(host,next);
    return next;
  };
}
type State="closed"|"locked"|"stranger"|"ready";
export const guidance:Record<State,Words>={
  closed:{en:"Open Zotero on this computer and try again in 30 seconds.",zh:"请在这台电脑上打开 Zotero，30 秒后重试。"},
  locked:{en:"Allow other applications on this computer to communicate with Zotero in its advanced settings.",zh:"请在 Zotero 的高级设置中允许这台电脑上的其他应用与 Zotero 通信。"},
  stranger:{en:"Check which application is using port 23119, then restart Zotero.",zh:"请检查哪个应用占用了 23119 端口，再重启 Zotero。"},
  ready:{en:"Zotero is ready.",zh:"Zotero 已连接。"}
};
export function zotero(now:()=>number) {
  let until=0, last:State="closed";
  return async (text:string,open:(req:Parameters<Net["open"]>[0])=>ReturnType<Net["open"]>):Promise<{state:State;rows:Answer[]}>=>{
    const fail=(state:State)=>{last=state;until=now()+30000;return {state,rows:[]};};
    if(now()<until) return {state:last,rows:[]};
    const q=question(text);
    if(text && !q) return {state:"closed",rows:[]};
    let received=false;
    try {
      const reply=await open({url:"http://127.0.0.1:23119/api/users/0/items?q="+encodeURIComponent(q?.value??"")+"&include=data,csljson&limit=30",method:"GET",most:2_000_000,why:"Zotero"});
      received=true;
      if(reply.status===403) return fail("locked");
      if(reply.status!==200 || !Object.keys(reply.headers).some(k=>/^zotero-(api|schema)-version$/i.test(k))) return fail("stranger");
      let raw="";
      const decoder=new TextDecoder();
      for await(const chunk of reply.out) raw+=decoder.decode(chunk,{stream:true});
      const data:unknown=JSON.parse(raw+decoder.decode());
      if(!Array.isArray(data)) return fail("stranger");
      const rows:Answer[]=[];
      for(const row of data.map(object)) {
        if(!row.key||!row.data) return fail("stranger");
        if(!object(row.csljson).title) continue;
        const facts=csl(row.csljson);
        rows.push({...facts,register:"Zotero",origin:"zotero",sure:!!q && ids(facts).includes(q.key+":"+q.value),zotero:plain(row.key)});
      }
      return {state:"ready",rows};
    } catch { return fail(received?"stranger":"closed"); }
  };
}
