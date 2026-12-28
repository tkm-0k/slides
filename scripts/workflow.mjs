import {readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';

// Semantic shorthand always resolves to an existing gallery layout. Never
// rearrange explicit layout IDs, approved wording or unordered bullets.
const roles={steps:'T15',timeline:'T14',compare:'T06',contrast:'U06',combine:'U05',
  statement:'U01',result:'T04',metric:'T07',list:'T03',trend:'T10',rank:'T05'};
export function resolveRow(row) {
  if(!Array.isArray(row)) return row;
  if(row[0]==='auto') {
    const [,title,message,items]=row;
    if(row.length!==4 || typeof title!=='string' || typeof message!=='string' || !Array.isArray(items) || items.length<1)
      throw new Error('auto needs title, takeaway and items');
    if(items.every(item=>Array.isArray(item)&&item.length===2)) {
      if(items.every(([,v])=>Number.isFinite(v))) return ['T08',title,message,items,'bar'];
      if(items.every(([key])=>/^(?:\d{1,4}[年月日時週]|第.期|Q[1-4]|20\d\d|春|夏|秋|冬|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.test(key)))
        return ['T14',title,message,items];
      return ['T06',title,[/[ぁ-ヿ一-龯]/u.test(title)?'内容':'Details'],items,message];
    }
    if(items.every(item=>typeof item==='string') && items.length>=2 &&
       /手順|流れ|工程|ステップ|process|steps|workflow/i.test(title))
      return ['T15',title,message,items];
    return ['T04',title,message,items];
  }
  if(!Object.hasOwn(roles,row[0])) return row;
  return [roles[row[0]],...row.slice(1)];
}

export function compositionAdvice(slide) {
  const items=slide.items??[];
  if(slide.photo || slide.photos) return 'Use T02 to compare two views or U03 to foreground a single subject.';
  if(items.length>1 && items.every(v=>typeof v==='string'&&/^.+[：:].+/.test(v)))
    return 'Compare labelled items in T06, or use T14 when labels are dates.';
  if(items.length===2) return 'Use U06 for a change, U05 for two causes, T06 for alternatives.';
  if(items.length>=3) return 'For ordered steps use T15, milestones T14, or a key statement U01. Keep unordered items as a list.';
  return 'Use U06 for before/after, T06 for a comparison, T14 for dates.';
}

// Only split between Japanese word segments, favouring a punctuation break.
// Hard line breaks and all original characters are retained.
const segmenter=new Intl.Segmenter('ja',{granularity:'word'});
export function wrapJapanese(text,width,measure,limit=2) {
  if(limit<2 || !/[ぁ-ヿ一-龯]/u.test(text) || text.includes('\n') || measure(text)<=width) return text;
  const n=Math.min(limit,Math.ceil(measure(text)/width));
  const boundaries=[...segmenter.segment(text)].map(s=>s.index).filter(i=>i &&
    !/^[、。！？）」』】・ーぁぃぅぇぉっゃゅょ]/u.test(text.slice(i)) &&
    !/[（「『【]$/u.test(text.slice(0,i)) && !/^[人名件年月日週回個枚歳％%]/u.test(text.slice(i)));
  let best=Infinity, result=text;
  function split(start,lines,penalty) {
    const rest=text.slice(start);
    if(lines.length===n-1) {
      if(measure(rest)<=width && penalty<best) {
        result=[...lines,rest].join('\n');
        best=penalty;
      }
      return;
    }
    const target=measure(rest)/(n-lines.length);
    for(const end of boundaries) {
      if(end<=start) continue;
      const part=text.slice(start,end), size=measure(part);
      if(size>width) break;
      let score=Math.abs(size-target);
      if(/[、。！？]/u.test(part.at(-1))) score-=width*.36;
      else if(/[がをではにとのも]/u.test(part.at(-1))) score-=width*.05;
      split(end,[...lines,part],penalty+score);
    }
  }
  if(text.length<=160 && measure(text)<=width*n) split(0,[],0);
  return result;
}

export function tableGeometry(values,measure) {
  const widths=values[0].map((_,c)=>Math.max(...values.map(row=>measure(row[c])))+28);
  const equal=946/widths.length;
  if(widths.every(w=>w<=equal)) return {width:946,size:30};
  // Use spare horizontal space before reducing the common type size.
  const need=widths.map(w=>Math.max(125,w));
  const total=need.reduce((a,b)=>a+b,0);
  const width=Math.min(1140,Math.max(946,Math.ceil(total)));
  const size=Math.min(30,Math.max(24,Math.floor(30*width/total)));
  const cols=need.map(w=>w*width/total);
  return {width,size,cols};
}

export function cropBounds(frameRatio,imageRatio,[cx,cy]=[.5,.5]) {
  if(![cx,cy].every(v=>Number.isFinite(v)&&v>=0&&v<=1)) throw new Error('Invalid focal point');
  const w=Math.min(1,frameRatio/imageRatio), h=Math.min(1,imageRatio/frameRatio);
  const left=Math.max(0,Math.min(1-w,cx-w/2)),top=Math.max(0,Math.min(1-h,cy-h/2));
  return {left,right:Math.max(0,1-w-left),top,bottom:Math.max(0,1-h-top)};
}

export async function useCatalogue(deck,file) {
  const raw=JSON.parse(await readFile(file,'utf8'));
  const catalogue=raw.sources??raw;
  const ids=new Set(deck.slides.flatMap(s=>[s.photo,...(s.photos??[])]).filter(Boolean));
  deck.sources??={};
  for(const id of ids) {
    if(!Object.hasOwn(catalogue,id)) {
      if(Object.hasOwn(deck.sources,id)) continue;
      throw new Error('Unknown catalogue photo '+id);
    }
    const entry=catalogue[id];
    if(!entry.path) throw new Error('No photo path for '+id);
    if(raw.sources && raw.checks) {
      const {hash}=await import('./photo-library.mjs');
      const image=await readFile(resolve(dirname(file),entry.path));
      if(raw.checks[id]?.sha256!==hash(image)) throw new Error('Changed catalogue photo '+id);
    }
    const local=Object.hasOwn(deck.sources,id)?deck.sources[id]:{};
    if(local.path && resolve(local.path)!==resolve(dirname(file),entry.path))
      throw new Error('Conflicting photo sources for '+id);
    Object.defineProperty(deck.sources,id,{enumerable:true,writable:true,configurable:true,
      value:{...entry,...local,path:resolve(dirname(file),entry.path)}});
  }
  return deck;
}

// Preserve the text. Prefer a sentence boundary to splitting a phrase.
export function photoCopy(text,sub,measure) {
  const head=s=>wrapJapanese(s,555,v=>measure(v,48,true));
  const fits=s=>s.split('\n').length<=2 && s.split('\n').every(x=>measure(x,48,true)<=555);
  const original=head(text);
  if(fits(original)||text.includes('\n')||!/[ぁ-ヿ一-龯]/u.test(text)) return [original,sub];
  const candidates=[];
  for(const {index:i} of segmenter.segment(text)) {
    if(!i||i>42||/^[、。！？）」』】・ーぁぃぅぇぉっゃゅょ]/u.test(text.slice(i))) continue;
    const a=text.slice(0,i), b=text.slice(i);
    if(/[（「『【]$/u.test(a)||!fits(head(a))) continue;
    const score=(/[。！？]$/u.test(a)?100:/[、：]$/u.test(a)?60:/[ではがをにと]$/u.test(a)?25:0)+i;
    candidates.push([score,head(a),[b,sub].filter(Boolean).join('\n')]);
  }
  return candidates.sort((a,b)=>b[0]-a[0])[0]?.slice(1)??[original,sub];
}

export function defaultRow(row) {
  if(typeof row==='string') return ['U01',row];
  if(!Array.isArray(row)) {
    if(!row||typeof row!=='object'||row.layout) return row;
    const {title,text,photo,items,sub,...rest}=row;
    if(photo&&title&&text&&!items) return {...rest,title,text,photo,sub,layout:'T01'};
    if(title&&items&&text&&!photo&&!sub) {
      const [layout,...args]=resolveRow(['auto',title,text,items]);
      if(layout==='T06') return {...rest,layout,title,headers:args[1],rows:items,note:text};
      if(layout==='T08') return {...rest,layout,title,text,series:items,mode:'bar'};
      return {...rest,layout,title,text,items};
    }
    if(title&&items&&!text&&!photo&&!sub) return {...row,layout:'T03'};
    if(text&&!title&&!items&&!photo&&!sub) return {...row,layout:'U01'};
    return row;
  }
  const [key,...args]=row;
  if(typeof key!=='string'||/^[A-Z]\d\d$/.test(key)||Object.hasOwn(roles,key)||key==='auto') {
    if(key==='T04'&&args.length>3&&args.slice(1).every(x=>typeof x==='string')) return [key,args[0],args[1],args.slice(2)];
    if(['U05','U06'].includes(key)&&args.length===(key==='U05'?3:2)&&args.every(x=>typeof x==='string')) return [key,args.slice(0,2),...args.slice(2)];
    return resolveRow(row);
  }
  // Compact statements use the same field order in both languages.
  // Keep layout-like typos visible to the validator.
  if(/[ぁ-ヿ一-龯]/u.test(key) || (/[a-z]/i.test(key) && !Object.hasOwn(Object.prototype,key) && !/^[a-z]+[0-9]+$/i.test(key))) {
    if(!args.length) return ['U01',key];
    if(args.length===1&&typeof args[0]==='string') return ['U01',args[0],key];
  }
  if(args.length===2&&typeof args[0]==='string'&&Array.isArray(args[1])) return resolveRow(['auto',...row]);
  if(args.length===1&&Array.isArray(args[0])) return ['T03',...row];
  return row;
}

// Break up runs without giving unordered claims a sequence or implying causation.
export function balanceLayouts(slides,eligible) {
  const family=s=>['T03','T04'].includes(s?.layout)?'list':
    s?.layout==='U01'&&!s.mode?'statement':null;
  const fits=(s,n)=>typeof s==='string'&&s.trim()&&!s.includes('\n')&&Array.from(s).length<=n;
  const out=slides.slice();
  const alternate=(s,i)=>{
    if(!eligible.has(i)) return;
    const {layout,title,items,text,id,language,source,sourceIds,...options}=s;
    if(Object.keys(options).length) return;
    const meta=Object.fromEntries(Object.entries({id,language,source,sourceIds}).filter(([,v])=>v!==undefined));
    if(layout==='U01'&&fits(text,16)&&!title&&!items)
      return {...meta,layout:'D03',text,mode:'light'};
    if(!fits(title,19)||!Array.isArray(items)||!items.length||items.length>3||
       !items.every(x=>fits(x,48))||(layout==='T04'?!fits(text,25):text!==undefined)) return;
    return {...meta,layout:'U01',mode:'prose',lead:title,paragraphs:items,...(text?{text}:{})};
  };
  for(let start=0;start<slides.length;) {
    const kind=family(slides[start]);
    let end=start+1;
    while(kind&&end<slides.length&&family(slides[end])===kind) end++;
    for(let i=start+2;i<end;i++) {
      if(family(out[i-1])!==kind||family(out[i-2])!==kind) continue;
      for(const j of (end-i>2?[i,i-1,i-2]:[i-1,i,i-2])) {
        const next=alternate(out[j],j);
        if(!next||[out[j-1],out[j+1]].some(s=>s?.layout===next.layout&&s.mode===next.mode)) continue;
        out[j]=next;
        break;
      }
    }
    start=end;
  }
  return out;
}
