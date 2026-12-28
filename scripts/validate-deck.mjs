import {compositionAdvice} from './workflow.mjs';
import { chartLayoutIds, validateChartLayout } from './chart-layouts.mjs';

const titled = new Set(['T01','T02','T03','T04','T05','T06','T07','T08','T09',...chartLayoutIds]);
const layouts = new Set(['C01','C02','D01','D03',...titled,'U01','U02','U03','U04','U05','U06','O01']);
const text = value => typeof value==='string' && value.trim().length>0;
const lines = (value,min,max=min) => Array.isArray(value) && value.length>=min &&
  value.length<=max && value.every(text);
const captionCredit=value=>/^(?:photo|image)\s*(?:credits?\b|:)|^illustrative photo\s*[•·]/i.test(value.trim());
const series = (value,limit) => Array.isArray(value) && value.length>=1 && value.length<=limit &&
  value.every(row=>Array.isArray(row)&&row.length===2&&text(row[0])&&Number.isFinite(row[1])&&row[1]>=0);

export function validateDeck({slides,sources,preserveOrder}) {
  const errors=[];
  for(const [index,slide] of slides.entries()) {
    try { validateSlide(slide,index); }
    catch(error) { errors.push(error.message); }
  }
  if(errors.length) throw new Error(errors.join('\n'));

  function validateSlide(slide,index) {
    const {id,layout}=slide;
    const require = (ok,message) => {
      if(!ok) throw new Error(`Slide ${id} (${layout}): ${message}`);
    };
    require(layouts.has(layout),'unknown layout');
    if(titled.has(layout)) require(text(slide.title),'title is required');
    require(slide.photos===undefined||Array.isArray(slide.photos),'photos must be an array');
    for(const key of [slide.photo,...(slide.photos??[])].filter(Boolean)) {
      require(Object.hasOwn(sources,key)&&text(sources[key].path),`missing photo source: ${key}`);
    }
    if(slide.source!==undefined) require(Object.hasOwn(sources,slide.source),`unknown source: ${slide.source}`);
    if(slide.sourceIds!==undefined) {
      require(Array.isArray(slide.sourceIds)&&slide.sourceIds.every(key=>text(key)&&Object.hasOwn(sources,key)),
        'sourceIds must contain existing source keys');
    }
    if(['C01','C02','D03','T01','T04','T07','T08','T09','U03','U04'].includes(layout)) {
      require(text(slide.text),'text is required');
    }
    if(['C02','T01','U02','U03'].includes(layout)) require(text(slide.photo),'photo is required');
    if(layout==='C01') require(!slide.mode&&!slide.photo,'C01 requires a white background');
    if(layout==='C02') require(['light','dark'].includes(slide.mode),'C02 requires a light or dark filter');
    if(['C01','C02'].includes(layout)) require(lines(slide.text.split('\n'),1,2),
      'cover text must contain one or two nonempty lines');
    if(['C01','C02'].includes(layout)&&slide.date!==undefined) {
      require(typeof slide.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(slide.date)&&
        Number.isFinite(Date.parse(slide.date))&&new Date(slide.date).toISOString().startsWith(slide.date),
      'date must be a valid YYYY-MM-DD date');
    }
    if(layout==='D01') {
      require(lines(slide.items,1,8),'items must contain 1–8 chapter names');
      require(slide.active===undefined||(Number.isInteger(slide.active)&&slide.active>=0&&slide.active<slide.items.length),
        'active must be a zero-based chapter index');
    }
    if(layout==='T01') {
      require(slide.emphasis===undefined||['marker','red','black'].includes(slide.emphasis),'invalid text emphasis');
      require(slide.emphasisLines===undefined||(Array.isArray(slide.emphasisLines)&&slide.emphasisLines.length>0&&slide.emphasisLines.every(i=>Number.isInteger(i)&&i>=0&&i<slide.text.split('\n').length)), 'emphasisLines must select existing zero-based text lines');
    }
    if(layout==='T02') {
      require(lines(slide.photos,2)&&lines(slide.items,2),'two photos and two captions are required');
      require(slide.details===undefined||lines(slide.details,2),'details must contain two lines');
      require(slide.creditsOnSlide===true||![...slide.items,...(slide.details??[])].some(captionCredit),
        'Place photo credits on the final O01 Sources slide; creditsOnSlide is only for explicit requests');
    }
    if(layout==='T03'||layout==='T04') require(lines(slide.items,1,layout==='T03'?5:3),'invalid list items or count');
    if(layout==='T05') require(Array.isArray(slide.entries)&&slide.entries.length>=1&&slide.entries.length<=6&&
      slide.entries.every(row=>Array.isArray(row)&&text(row[0])&&row.length<=2&&
        (row.length===1||text(row[1])||Number.isFinite(row[1]))),'entries must contain 1–6 [label, optional value] pairs');
    if(layout==='T06') {
      if(Array.isArray(slide.rows) && Array.isArray(slide.headers)) {
        const invalid=slide.rows.flatMap((row,i)=>!Array.isArray(row)||row.length!==slide.headers.length+1?[i+1]:[]);
        require(!invalid.length,'row(s) '+invalid.join(', ')+' need '+(slide.headers.length+1)+' cells including the row name. Headers contain value columns only.');
      }
      require(slide.rowHeader===undefined || typeof slide.rowHeader==='string','rowHeader must be text');
      const {headers,rows,focus='column',focusRow=1,focusColumn=headers?.length}=slide;
      require(lines(headers,1,4)&&Array.isArray(rows)&&rows.length>=1&&rows.length<=5&&
        rows.every(row=>Array.isArray(row)&&row.length===headers.length+1&&text(row[0])&&
          row.slice(1).every(value=>typeof value==='string'||Number.isFinite(value))),
      'use 1–4 value headers and 1–5 rows, each with a row label plus one value per header. Example: headers ["Fee"], rows [["Basic","£5"]]');
      require(['column','row','cell'].includes(focus)&&Number.isInteger(focusRow)&&focusRow>=1&&focusRow<=rows.length&&
        Number.isInteger(focusColumn)&&focusColumn>=1&&focusColumn<=headers.length,'invalid table focus or index');
    }
    if(layout==='T07') require(text(slide.value)||Number.isFinite(slide.value),'value is required');
    if(layout==='T08') require(slide.mode===undefined||['bar','horizontal','column','pie'].includes(slide.mode),
      'T08 supports bar, column, or pie; use T10 for line, T12 for stacked bars, T13 for histograms');
    if(layout==='T08'||layout==='T09') {
      const limit=layout==='T09'?7:6;
      require(series(slide.series,limit),`series must contain 1–${limit} [label, nonnegative number] pairs`);
      if(layout==='T09'||slide.mode==='pie') {
        const pie=layout==='T09'?(slide.pieSeries??slide.series):slide.series;
        require(series(pie,limit)&&pie.some(([,value])=>value>0),'pie data needs at least one positive value');
      }
      if(slide.max!==undefined) require(Number.isFinite(slide.max)&&slide.max>0&&
        slide.series.every(([,value])=>value<=slide.max),'max must be positive and at least the largest value');
    }
    if(chartLayoutIds.includes(layout)) validateChartLayout(slide,require);
    if(layout==='U01') require(slide.mode==='prose'?text(slide.lead)&&lines(slide.paragraphs,1,3):text(slide.text),
      'a message or an opening with 1–3 paragraphs is required');
    if(layout==='U02'&&slide.text) require(text(slide.lead),'lead is required with text');
    if(layout==='U03') require(text(slide.lead),'lead is required');
    if(layout==='U04') require(slides[index-1]?.layout==='U03','requires an immediately preceding U03 slide');
    if(layout==='U05'||layout==='U06') require(lines(slide.items,2),'exactly two items are required');
    if(layout==='O01') {
      require(index===slides.length-1 || preserveOrder===true,'must be the final slide unless preserving source order');
      require(slide.items===undefined||Array.isArray(slide.items)&&slide.items.every(key=>Object.hasOwn(sources,key)),
        'items must contain existing source keys');
    }
  }
}

export function reviewLayoutSequence(slides,sources={}) {
  const warnings = [];
  const latinLetters=value=>(value.match(/\p{Script=Latin}/gu)??[]).length;
  const framing = new Set(['C01', 'C02', 'D01', 'D03', 'O01']);
  const lists = new Set(['T03', 'T04']);
  let bodyCount = 0;
  let listCount = 0;
  let runStart = 0;
  const usage=new Map();
  let previous = null;

  for (const [index, {layout}] of slides.entries()) {
    const composition = lists.has(layout) ? 'list-led' : layout;
    if (!framing.has(layout)) bodyCount++;
    if (lists.has(layout)) listCount++;
    if (composition !== previous) runStart = index;
    previous = composition;
    const following=slides[index+1];
    const next=following?.layout;
    const current=slides[index];
    if(['C01','C02'].includes(layout) && typeof current.text==='string') {
      for(const [line,value] of current.text.split('\n').entries()) {
        const count=latinLetters(value);
        if(count>20) warnings.push(`Slide ${current.id}: cover line ${line+1} has ${count} Latin letters (aim for 20).`);
      }
    }
    if(['T04','T07','T08','T09','T10','T11','T12','T13','T14','T15'].includes(layout) && typeof current.text==='string') {
      const count=latinLetters(current.text);
      if(count>40) warnings.push(`Slide ${current.id}: takeaway has ${count} Latin letters (aim for 40).`);
    }
    if(layout!=='O01') {
      const fields=['title','text','sub','lead','note','items','details','entries','rows','headers','paragraphs','result','unit','xLabel','yLabel'];
      const copy=fields.flatMap(field=>[current[field]].flat(Infinity)).filter(value=>typeof value==='string');
      if(copy.some(value=>value.includes('—'))) warnings.push(`Slide ${current.id}: review em dash use; reserve it for quotations or required wording.`);
      const photoKeys=[current.photo,...(current.photos??[])].filter(Boolean);
      for(const key of photoKeys) {
        const asset=sources[key]?.path??key;
        const count=(usage.get(asset)??0)+1;
        usage.set(asset,count);
        if(count===3) warnings.push(`Slide ${current.id}: photo ${key} used three times. Check subject, crop and whether a different view would add evidence.`);
      }
      if(photoKeys.length) {
        const creators=photoKeys.map(key=>sources[key]?.creator?.split(' (')[0]).filter(Boolean);
        if(copy.some(value=>/\b(?:photo|image)\s*(?:credit[s]?:?|:)|\bCC BY\b/i.test(value)||
          creators.some(name=>value.toLowerCase().includes(name.toLowerCase())))) {
          warnings.push(`Slide ${current.id}: move photo credits to the final Sources slide unless explicitly requested here.`);
        }
      }
    }
    if(layout==='T05'&&Array.isArray(current.entries)&&current.entries.length>0&&current.entries.every(entry=>Array.isArray(entry)&&typeof entry[0]==='string'&&/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i.test(entry[0]))) {
      warnings.push(`Slide ${current.id}: use T14 for dated milestones.`);
    }
    if(layout==='D01'&&current.active!==undefined&&next==='D03'&&
      current.items.includes(following.text)&&current.items[current.active]!==following.text) {
      warnings.push(`Slide ${current.id}: active contents item differs from the following section ${following.text}.`);
    }
    const nextComposition = lists.has(next) ? 'list-led' : next;
    if (!framing.has(layout) && index - runStart >= 2 && composition !== nextComposition) {
      warnings.push(`Slides ${runStart + 1}–${index + 1} repeat the ${composition} composition. ${compositionAdvice(current)}`);
    }
  }

  if (bodyCount >= 4 && listCount > bodyCount / 2) {
    warnings.push(`${listCount} of ${bodyCount} body slides are list-led (T03/T04). Review which slides would be clearer with a different composition.`);
  }
  return warnings;
}
