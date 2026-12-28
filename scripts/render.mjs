import {balanceLayouts,defaultRow,photoCopy,tableGeometry,wrapJapanese,useCatalogue} from './workflow.mjs';
import { reviewLayoutSequence, validateDeck } from './validate-deck.mjs';
import { additionalLayouts } from './layouts.mjs';
import { openPreviewCache } from './preview-cache.mjs';
import { writeReviewSheet } from './review-sheet.mjs';
import { createOfficeKitRenderer } from './office-kit-renderer.mjs';
import { lstat, rename, unlink, readFile, writeFile, mkdir, readdir, realpath } from 'node:fs/promises';
import { resolve, join, dirname, extname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';
import { execFile } from 'node:child_process';
import sharp from 'sharp';
import { json as readJSON } from 'node:stream/consumers';
import { createHash, randomUUID } from 'node:crypto';
import { Canvas, FontLibrary } from 'skia-canvas';
const macAssets = '/System/Library/AssetsV2/com_apple_MobileAsset_Font8';
const macFonts = process.platform === 'darwin'
  ? (await readdir(macAssets, {recursive:true}).catch(() => [])).filter(path => /\/YuGothic-(Medium|Bold)\.otf$/.test(path)).map(path => join(macAssets,path))
  : [];
if (macFonts.length) FontLibrary.use('Yu Gothic',macFonts);
const metrics = new Canvas(1,1).getContext('2d');
const run = promisify(execFile);

const inlineSeparator=value=>typeof value==='string'?value.replace(/(?<=\S)[ \t]+•[ \t]+(?=\S)/g,' · '):value;

export const formatNumber = value => typeof value==='number'
  ? value.toLocaleString('en-US',{minimumFractionDigits:1}) : value;

export async function renderDeck(source,{quality,preflight=false,assetDir,output,previews,previewIds,reviewSheet,reusePreviews,onTiming,onLayoutWarning,onPreviewStats}={}) {
  const start=performance.now();
  if(!Array.isArray(source.slides)||!source.slides.length) throw new Error('slides must be a nonempty array');
  if(source.branding!==undefined && typeof source.branding!=='string') throw new Error('branding must be a string');
  source={...source,sources:source.sources??{}};
  const ids=new Set();
  for(const slide of source.slides) {
    if(!slide||typeof slide!=='object'||typeof slide.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slide.id)||ids.has(slide.id.toLowerCase())) {
      throw new Error(`Invalid or duplicate slide ID: ${slide?.id}`);
    }
    ids.add(slide.id.toLowerCase());
  }
  validateDeck(source);
  if(quality || preflight) checkFigures(source.slides);
  const {slides} = source;
  const selectedPreviews=previewIds && new Set(previewIds);
  if(selectedPreviews) {
    if(!previews) throw new Error('Selecting preview IDs requires a preview directory');
    const knownIds=new Set(slides.map(slide=>slide.id));
    for(const id of selectedPreviews) {
      if(!knownIds.has(id)) throw new Error(`Unknown preview slide ID: ${id}`);
    }
  }
  if((reviewSheet || reusePreviews) && !previews) throw new Error('A review sheet or preview reuse requires a preview directory');
  let previewSlides = slides.flatMap(({id},index) =>
    !selectedPreviews || selectedPreviews.has(id) ? [{id,page:index+1}] : []);
  const cachePath=reusePreviews ? resolve(previews,'preview-cache.json') : undefined;
  if(cachePath && output && cachePath===resolve(output)) {
    throw new Error('The preview cache path must differ from the PPTX path');
  }
  if(reviewSheet) {
    const sheetPath=resolve(reviewSheet);
    if((output && sheetPath===resolve(output)) || sheetPath===cachePath ||
      previewSlides.some(({id})=>resolve(previews,`${id}.png`)===sheetPath)) {
      throw new Error('The review sheet path must differ from the PPTX and slide preview paths');
    }
  }
  const width=1280, height=720;
  const renderer = createOfficeKitRenderer({width,height,fonts:macFonts});
  const theme=source.theme ?? {};
  if(typeof theme!=='object' || Array.isArray(theme) || Object.keys(theme).some(k=>!['ink','font','logo'].includes(k))
      || (theme.ink!==undefined && !/^#[a-f0-9]{6}$/i.test(theme.ink))
      || (theme.font!==undefined && (typeof theme.font!=='string' || !/^[\p{L}\p{N} .-]{1,60}$/u.test(theme.font)))
      || (theme.logo!==undefined && (typeof theme.logo!=='string'|| !theme.logo || source.branding)))
    throw new Error('Use theme.ink (#rrggbb), theme.font and either a theme.logo path or branding');
  const logo=theme.logo ? await sharp(resolve(assetDir,theme.logo)).resize(328,60,{fit:'contain',background:'#00000000'}).png().toBuffer() : null;
  const ink = theme.ink ?? '#333333', white = '#ffffff', dark = '#2c2c2c';
  const japanese = theme.font ?? 'Yu Gothic', numeric = 'Helvetica Neue';
  const noLine = {fill:'none',width:0};
  // Keep all citations in the source. Only decode assets referenced by a slide.
  const used = new Set(slides.flatMap(s=>[s.photo,...(s.photos??[])].filter(Boolean)));
  const photos = Object.create(null);
  const files = new Map();
  const queue = Object.entries(source.sources).filter(([id,entry])=>used.has(id)&&entry.path).values();
  async function loadPhotos() {
    for (const [id,entry] of queue) {
      const path = resolve(assetDir,entry.path);
      if(!files.has(path)) files.set(path,readFile(path));
      const blob = await files.get(path);
      const contentType = entry.contentType ?? ({'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'}[extname(entry.path).toLowerCase()]);
      const {width,height} = await sharp(blob).metadata();
      const imageRatio = width/height;
      if (!(imageRatio>0 && Number.isFinite(imageRatio))) throw new Error(`Cannot determine photo dimensions: ${id}`);
      const focal=await photoFocus(blob,entry.focal??source.focal);
      if(focal!==undefined && (!Array.isArray(focal)||focal.length!==2)) throw new Error('Invalid photo focal point: '+id);
      photos[id]={blob,contentType,imageRatio,focal};
    }
  }
  await Promise.all(Array.from({length:Math.min(3,used.size)},loadPhotos));

  function box(slide, left, top, width, height, fill, geometry='rect', line=noLine) {
    if(quality && fill!=='none' && frames.some(f=>left<f.x+f.w && left+width>f.x && top<f.y+f.h && top+height>f.y))
      quality.review(current.id,'shape over text');
    renderer.addShape(slide,{geometry,position:{left,top,width,height},fill,line});
  }

  let current;
  const frames=[];
  function inspectLabel(value,x,y,w,h,style) {
    if(!value.trim()) return;
    if(/[^\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Common}\p{Script=Inherited}]|\p{Extended_Pictographic}/u.test(value))
      quality.review(current.id,'font fallback');
    const lines=value.split('\n');
    const width=Math.max(...lines.map(line=>textWidth(line,style.fontSize,style.bold,style.typeface)));
    if(width>w+1 || lines.length>1) quality.review(current.id,'wrapping');
    if(lines.length===1 && width<w) {
      const slack=w-width;
      const offset=style.alignment==='center'?slack/2:style.alignment==='right'?slack:0;
      x+=offset-1;
      w=width+2;
    }
    // Text boxes can share whitespace. Route ambiguous intersections to review.
    for(const other of frames) {
      if(x>=other.x+other.w || y>=other.y+other.h || x+w<=other.x || y+h<=other.y) continue;
      const dx=Math.min(x+w,other.x+other.w)-Math.max(x,other.x);
      const dy=Math.min(y+h,other.y+other.h)-Math.max(y,other.y);
      // U04 deliberately dims the preceding slide behind its message.
      if(current.layout!=='U04' && dx>0.75*Math.min(w,other.w) && dy>0.75*Math.min(h,other.h))
        throw new Error('overlapping text at '+x+', '+y);
      quality.review(current.id,'intersecting text frames');
    }
    frames.push({x,y,w,h});
  }

  function label(slide, value, x,y,w,h, size, options={}) {
    const style = {
      typeface:options.font ?? japanese, fontSize:size, bold:options.bold ?? true,
      alignment:options.align ?? 'left', color:options.color ?? ink, wrap:options.wrap,
    };
    if(!options.url && style.wrap!=='none' && !value.includes('\n')) {
      const measure=(line,pt)=>textWidth(line,pt,style.bold,style.typeface);
      const lines=Math.min(3,Math.floor(h/(size*1.32)));
      if(lines>=2) value=wrapJapanese(value,w-5,line=>measure(line,size),lines);
      if(/[ぁ-ヿ一-龯]/u.test(value) && !value.includes('\n') && size>=24 &&
          measure(value,size)>w && measure(value,size*.91)<=w-4) {
        style.fontSize=Math.floor(size*.91);
        quality?.review(current.id,'adjusted type size');
      }
    }
    if(quality) inspectLabel(value,x,y,w,h,style);
    value=options.url?value:inlineSeparator(value);
    quality?.record(value);
    renderer.addText(slide,{value,url:options.url,position:{left:x,top:y,width:w,height:h},style});
  }

  function photo(slide,id,left,top,width,height) {
    const asset=photos[id];
    if(!asset?.contentType) throw new Error(`Missing or unsupported photo: ${id}`);
    renderer.addImage(slide,{blob:asset.blob,alt:source.sources[id].title ?? '',
      fit:'cover',focal:asset.focal,position:{left,top,width,height}},asset.imageRatio);
  }

  let photoShade;
  async function shadePhoto(slide) {
    if (!photoShade) {
      const shade = Buffer.alloc(720*4);
      for(let y=0;y<720;y++) {
        shade[y*4+3]=Math.round(185*Math.max(0,(y-395)/(719-395)));
      }
      photoShade = await sharp(shade,{raw:{width:1,height:720,channels:4}})
        .resize(1280,720,{fit:'fill'}).png().toBuffer();
    }
    renderer.addImage(slide,{blob:photoShade,alt:'',
      position:{left:0,top:0,width:1280,height:720}});
  }

  const checkmark = slides.some(slide=>slide.layout==='T03' && slide.mode==='check')
    ? await sharp(await readFile(new URL('../assets/check-open.svg',import.meta.url)),{density:576}).png().toBuffer()
    : undefined;

  function check(slide,left,top,size) {
    renderer.addImage(slide,{blob:checkmark,alt:'',
      position:{left,top,width:size,height:size}});
  }

  function textWidth(value,size,bold=false,font=japanese) {
    metrics.font = `${bold?'700':'400'} ${size}px "${font}"`;
    return metrics.measureText(value).width;
  }

  const emphasisFont=value=>/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(value)?japanese:'Arial';
  const emphasisWidth=slides.some(slide=>
    (slide.layout==='T01'&&['marker','black'].includes(slide.emphasis))||
    (['T04','U01'].includes(slide.layout)&&slide.emphasis==='marker')||
    (slide.layout==='U02'&&slide.text&&!['light','dark'].includes(slide.mode)))
    ? await renderer.emphasisMeasurer() : (value,size,font)=>textWidth(value,size,true,font);

  function title(slide,value,{bold=true,ruleY=98,ruleWidth=1210,ruleColor='#dadada'}={}) {
    label(slide,value,35,24,1210,58,112/3,{bold});
    box(slide,35,ruleY,ruleWidth,1.333,ruleColor);
  }

  function mark(slide,color=ink) {
    if (logo) renderer.addImage(slide,{blob:logo,alt:'Logo',position:{left:1080,top:667,width:164,height:30}});
    else if (source.branding) label(slide,source.branding,1080,667,164,30,17,{align:'right',font:'Arial',color});
  }

  function triangle(slide,x,y,width,height,direction) {
    const points = direction==='right'
      ? [[0,0],[width,height/2],[0,height]]
      : [[0,0],[width,0],[width/2,height]];
    const [first,...rest] = points;
    const point = ([x,y])=>({x,y});
    renderer.addShape(slide,{
      geometry:'custom',position:{left:x,top:y,width,height},fill:'#979797',line:noLine,
      customPaths:[{width,height,commands:[{moveTo:point(first)},...rest.map(p=>({lineTo:point(p)})),{close:{}}]}],
    });
  }

  function polyline(slide,points,color,strokeWidth) {
    const left=Math.min(...points.map(([x])=>x));
    const top=Math.min(...points.map(([,y])=>y));
    const width=Math.max(1,Math.max(...points.map(([x])=>x))-left);
    const height=Math.max(1,Math.max(...points.map(([,y])=>y))-top);
    const [[x,y],...rest]=points;
    renderer.addShape(slide,{
      geometry:'custom',position:{left,top,width,height},fill:'none',line:{fill:color,width:strokeWidth},
      customPaths:[{width,height,commands:[{moveTo:{x:x-left,y:y-top}},
        ...rest.map(([x,y])=>({lineTo:{x:x-left,y:y-top}}))]}],
    });
  }

  function bars(slide, values, x,y,w, max) {
    const longest=Math.max(...values.map(([name])=>textWidth(name,25,true)));
    const labelWidth=Math.min(w*.42,Math.max(125,Math.ceil(longest)+14));
    const labelSize=Math.min(25,Math.floor(25*(labelWidth-12)/longest));
    if(labelSize<18) throw new Error('Bar labels are too long; shorten the labels or use a comparison table');
    const step=values.length===7?38:Math.min(72,216/values.length);
    const height=Math.min(44,step-8);
    box(slide,x+labelWidth,y-15,1,values.length===7?273:225,'#c6c6c6');
    values.forEach(([name,value],i) => {
      const width = (w-labelWidth-106)*(value/max);
      const yy = y+step*i;
      label(slide,name,x,yy,labelWidth-12,height,labelSize,{wrap:'none'});
      if(width>0) box(slide,x+labelWidth,yy,width,height,i===0?'#484848':'#9b9b9b');
      label(slide,formatNumber(value),x+labelWidth+width+11,yy,104,height,24,{font:numeric});
    });
  }

  function pieData(series) {
    let values = series.map(([,value])=>value);
    let total = values.reduce((a,b)=>a+b,0);
    // Finite inputs can still overflow when added together.
    if (!Number.isFinite(total)) {
      const max = Math.max(...values);
      values = values.map(value=>value/max);
      total = values.reduce((a,b)=>a+b,0);
    }
    const colors = ['#4a4a4a','#969696','#d5d5d5','#727272','#ababab','#e5e5e5','#333333'];
    let start = -Math.PI/2;
    const paths = values.map((v,i)=>{
      if(v===0) return '';
      if(v===total) return `<circle cx="150" cy="150" r="148" fill="${colors[i]}"/>`;
      const end = start+v/total*2*Math.PI;
      const point = a=>[150+148*Math.cos(a),150+148*Math.sin(a)].join(' ');
      const path = `<path d="M150 150 L${point(start)} A148 148 0 ${end-start>Math.PI?1:0} 1 ${point(end)} Z" fill="${colors[i]}" stroke="white" stroke-width="2"/>`;
      start=end;
      return path;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="768" height="768">${paths}</svg>`;
    return {svg,values,total,colors};
  }

  const pieImages = new Map();
  async function pie(slide,x,y,size,series,alt='Composition chart') {
    const {svg,values,total,colors} = pieData(series);
    if (!pieImages.has(svg)) pieImages.set(svg,await sharp(Buffer.from(svg)).png().toBuffer());
    renderer.addImage(slide,{blob:pieImages.get(svg),alt,
      position:{left:x,top:y,width:size,height:size}});
    // Reserve space for the percentage column first. Keep a common label
    // size and use the available right margin before reducing it.
    const limit=1245-(x+size+69)-14-120;
    const needed=pt=>Math.ceil(Math.max(...series.map(([name])=>textWidth(name,pt,true))))+9;
    let pt=25;
    while(pt>21 && needed(pt)>limit) pt--;
    const legendWidth=Math.max(105,needed(pt));
    if(legendWidth>limit) throw new Error('Pie labels too wide. Use shorter names or horizontal bars.');
    const step=Math.max(40,Math.min(58,180/values.length));
    values.forEach((v,i)=>{
      const yy=y+(values.length===7?18:size*.24)+i*step;
      box(slide,x+size+35,yy+9,20,20,colors[i]);
      label(slide,series[i][0],x+size+69,yy,legendWidth,38,pt);
      label(slide,`${(v/total*100).toFixed(1)}%`,x+size+69+legendWidth+14,yy,120,38,28,{font:numeric});
    });
  }

  function table(slide,{headers,rows,note,rowHeader='',focus='column',focusRow=1,focusColumn=headers.length}) {
    const values=[[rowHeader,...headers],...rows.map(([name,...numbers])=>[name,...numbers.map(formatNumber)])].map(row=>row.map(inlineSeparator));
    const rowCount=values.length, columnCount=values[0].length;
    const compareColumns=focus==='column'&&headers.length>1;
    const {width,size,cols}=tableGeometry(values,line=>Math.max(...line.split('\n').map(s=>textWidth(s,30,true))));
    const left=(1280-width)/2, top=(compareColumns?230:214)+(note&&textWidth(note,23,false)>940?33:0);
    const rowHeight=Math.max(324/rowCount,...values.map(row=>Math.max(...row.map((text,i)=>{
      const available=(cols?.[i]??width/columnCount)-24;
      const lines=text.split('\n').reduce((n,s)=>n+Math.max(1,Math.ceil(textWidth(s,size,true)/available)),0);
      return lines*size*1.5+12;
    }))));
    const height=Math.min(640-top,Math.ceil(rowHeight*rowCount));
    const headerRise=compareColumns?20:0;
    const cells = values.map((entry,row)=>entry.map((value,col)=>{
      const emphasized=focus==='row'?row===focusRow:focus==='cell'?row===focusRow&&col===focusColumn:col===focusColumn;
      const darkCell=emphasized&&(row===0||focus==='cell'||(focus==='row'&&col===0));
      const fill=row===0&&col===0?white : darkCell?'#333333' : emphasized
        ? (row%2?'#d0d0d0':'#eeeeee')
        : row===0?'#b8b8b8':col===0?'#e1e1e1':row%2?white:'#eeeeee';
      const style={typeface:japanese,fontSize:size,bold:row===0||col===0||emphasized,color:darkCell?white:ink,alignment:'center'};
      return {value,fill,style,borders:{}};
    }));
    const merges=[];
    if(compareColumns) {
      const cap=cells[0].map((cell,col)=>col===focusColumn?{...cell,borders:{}}:
        {value:'',fill:white,style:{...cell.style,fontSize:8},borders:{},emptyCap:true});
      cells[0][focusColumn].value='';
      cells.unshift(cap);
      merges.push({row:0,col:focusColumn,rowSpan:2,colSpan:1});
      const seam={fill:'#333333',width:0};
      cells[0][focusColumn].borders.bottom=seam;
      cells[1][focusColumn].borders.top=seam;
      // Blank cap cells meet the ordinary column headers by fill alone.
      const blankJoin={fill:white,width:0};
      for(let col=0;col<columnCount;col++) {
        if(col===focusColumn) continue;
        cells[0][col].borders.bottom=blankJoin;
        cells[1][col].borders.top=blankJoin;
      }
    }
    const outline={fill:'#333333',width:3};
    function borderAt(row,col,side) {
      const cell=cells[row]?.[col];
      if(cell) cell.borders[side]=outline;
    }
    if(focus!=='column'||compareColumns) {
      const firstRow=focus==='column'?0:focusRow;
      const lastRow=focus==='column'?cells.length-1:focusRow;
      const firstCol=focus==='row'?0:focusColumn;
      const lastCol=focus==='row'?columnCount-1:focusColumn;
      for(let row=firstRow;row<=lastRow;row++) {
        borderAt(row,firstCol,'left');
        borderAt(row,firstCol-1,'right');
        borderAt(row,lastCol,'right');
        borderAt(row,lastCol+1,'left');
      }
      for(let col=firstCol;col<=lastCol;col++) {
        borderAt(firstRow,col,'top');
        borderAt(firstRow-1,col,'bottom');
        borderAt(lastRow,col,'bottom');
        borderAt(lastRow+1,col,'top');
      }
    }
    const rowHeights=compareColumns?[headerRise,...Array(rowCount).fill(height/rowCount)]:undefined;
    if(quality) for(const cell of cells.flat()) quality.record(String(cell.value));
    renderer.addTable(slide,{position:{left,top:top-headerRise,width,height:height+headerRise},cells,
      border:{fill:'#ffffff',width:2},rowHeights,colWidths:cols,merges});
  }

  function chartMaximum(series,max) {
    return max ?? Math.max(...series.map(([,value])=>value),1);
  }

  const layouts = {
    T01(slide,d) {
      title(slide,d.title,d.heading);
      const [headline,sub]=d.emphasisLines ? [d.text,d.sub] : photoCopy(d.text,d.sub,textWidth);
      const lines=headline.split('\n');
      let body=sub, pt=32;
      if(sub) {
        for(;pt>=26;pt-=2) {
          body=sub.split('\n').map(x=>wrapJapanese(x,548,v=>textWidth(v,pt,false),4)).join('\n');
          const rows=body.split('\n');
          if(rows.length*pt*1.42<=410-lines.length*66 && rows.every(x=>textWidth(x,pt,false)<=550)) break;
        }
        pt=Math.max(26,pt);
      }
      if(onLayoutWarning) {
        for(const [field,copy,maxLines,size,bold,width] of [
          ['text',lines,2,48,true,560],
          ['sub',body?.split('\n')??[],Math.floor((410-lines.length*66)/(pt*1.42)),pt,false,550],
        ]) {
          const prefix=`Slide ${d.id} (T01), ${field}`;
          if(copy.length>maxLines) onLayoutWarning(`${prefix}: ${copy.length} lines for a ${maxLines}-line box.`);
          for(const [index,line] of copy.entries()) {
            const measured=textWidth(line,size,bold);
            if(measured>width) {
              onLayoutWarning(`${prefix}, line ${index+1}: ${Math.ceil(measured)} px of ${width} px. Shorten the line or move the break: "${line}"`);
            }
          }
        }
      }
      lines.forEach((line,i)=>{
        const y=191+i*66;
        const font=emphasisFont(line);
        const lineWidth=Math.ceil(emphasisWidth(line,48,font));
        const emphasized=d.emphasisLines===undefined||d.emphasisLines.includes(i);
        if(emphasized&&d.emphasis==='marker') box(slide,52,y+41,lineWidth+5,16,'#cccee0');
        if(emphasized&&d.emphasis==='black') box(slide,46,y+7,lineWidth+12,52,ink);
        const color=emphasized&&d.emphasis==='red'?'#91292a':emphasized&&d.emphasis==='black'?white:ink;
        label(slide,line,52,y,560,66,48,{color,font});
      });
      if(body) label(slide,body,52,191+lines.length*66+11,550,410-lines.length*66,pt,{bold:false});
      photo(slide,d.photo,630,155,580,453);
      mark(slide);
    },
    T06(slide,d) {
      title(slide,d.title);
      if(d.note) label(slide,d.note,167,textWidth(d.note,23,false)>940?145:155,946,textWidth(d.note,23,false)>940?69:42,23,{align:'right',bold:false});
      table(slide,d);
      mark(slide);
    },
    async T08(slide,d) {
      title(slide,d.title);
      label(slide,d.text,92,128,1096,70,42,{align:'center'});
      if(d.mode==='pie') {
        await pie(slide,296,237,362,d.series,d.chartAlt);
        if(d.note) label(slide,d.note,300,606,680,35,22,{align:'center',bold:false});
      } else if(d.mode==='column') {
        if(d.note) label(slide,d.note,260,208,760,44,24,{bold:false});
        const baseline=579, max=chartMaximum(d.series,d.max);
        box(slide,260,baseline,760,1.5,'#bfbfbf');
        d.series.forEach(([name,value],i)=>{
          const x=640+(i-(d.series.length-1)/2)*Math.min(258,774/d.series.length), h=260*(value/max);
          if(h>0) box(slide,x-53,baseline-h,106,h,i===0?'#484848':'#9b9b9b');
          label(slide,formatNumber(value),x-96,baseline-h-39,192,33,24,{font:numeric,align:'center'});
          label(slide,name,x-96,588,192,41,25,{align:'center'});
        });
      } else {
        if(d.note) label(slide,d.note,203,220,900,44,24,{bold:false});
        bars(slide,d.series,203,301,870,chartMaximum(d.series,d.max));
      }
      mark(slide);
    },
  };

  Object.assign(layouts, additionalLayouts({source,slides,box,label,photo,shadePhoto,check,title,mark,triangle,polyline,bars,pie,ink,white,dark,numeric,textWidth,emphasisWidth,emphasisFont,formatNumber,chartMaximum,setBackground:renderer.setBackground}));

  const renderedSlides = [];
  for (const [index,entry] of slides.entries()) {
    quality?.record('\0');
    current=entry;
    if(quality && entry.layout==='T12' && /^(quarters?|四半期)$/i.test(entry.xLabel.trim()) &&
        entry.rows.every(([name])=>/^(?:Q[1-4]|第?[1-4]四半期)$/i.test(name.trim()))) {
      throw new Error('Slide '+entry.id+': quarters are already the row labels. Set xLabel to the measured quantity, e.g. Loans or Trips.');
    }
    frames.length=0;
    if(quality && (entry.photo || entry.photos || entry.heading || entry.calibration ||
        ['U04','O01','T06'].includes(entry.layout) || source.theme!==undefined))
      quality.review(entry.id,'photo, table, sources or custom style');
    const slide=renderer.addSlide();
    renderedSlides.push(slide);
    renderer.setBackground(slide,white);
    const id=entry.layout;
    if(!Object.hasOwn(layouts,id)) throw new Error(`Unknown layout: ${id}`);
    try {
      await layouts[id](slide,entry,slides[index-1]);
    } catch(error) {
      throw new Error(`Slide ${entry.id} (${id}): ${error.message}`,{cause:error});
    }
  }

  onTiming?.('compose',performance.now()-start);
  if (onLayoutWarning || quality || preflight) {
    const started=performance.now();
    const failures=[];
    for (const issue of await renderer.auditText()) {
      const slide=slides[issue.slideIndex];
      if(quality) quality.review(slide.id,issue.kind);
      const detail=issue.overflowPx!==undefined ? `${Math.ceil(issue.overflowPx)} px` : issue.text ?? '';
      const message=`Slide ${slide.id} (${slide.layout}), ${issue.shapeName ?? 'text'}: ${issue.kind} ${detail}${issue.approximate ? ' (estimated)' : ''}`.trim();
      if((quality || preflight) && /overflow/i.test(issue.kind)) failures.push(message);
      else onLayoutWarning?.(message);
    }
    if(failures.length) throw new Error(failures.join('\n'));
    onTiming?.('text audit',performance.now()-started);
  }
  if(output) {
    const started=performance.now();
    await mkdir(dirname(output),{recursive:true});
    await renderer.save(output);
    onTiming?.('pptx',performance.now()-started);
  }
  if(quality?.directory && quality.pending.size) {
    previews=quality.directory;
    previewSlides=previewSlides.filter(s=>quality.pending.has(s.id));
  }
  if(previews) {
    const started=performance.now();
    await mkdir(previews,{recursive:true});
    const cache=(reusePreviews || quality?.incremental) ? await openPreviewCache(previews,macFonts,source,photos,logo) : undefined;
    let reused=0;
    for(const {id,page} of previewSlides) {
      const path=join(previews,`${id}.png`);
      if(await cache?.get(id,page,path)) {
        if(quality?.reviewed?.has(id)) {
          quality.pending.delete(id);
          console.log('UNCHANGED '+id+' (review confirmed)');
        }
        reused++;
        continue;
      }
      const png=await renderer.preview(renderedSlides[page-1]);
      await writeFile(path,png);
      cache?.set(id,page,png);
    }
    await cache?.save();
    onTiming?.('preview',performance.now()-started);
    if(cache) onPreviewStats?.({reused,rendered:previewSlides.length-reused});
    if(reviewSheet) {
      const sheetStarted=performance.now();
      await mkdir(dirname(reviewSheet),{recursive:true});
      await writeReviewSheet(previews,previewSlides,reviewSheet);
      onTiming?.('review sheet',performance.now()-sheetStarted);
    }
  }
}

// An explicit null requests a data-derived caption. Never rewrite supplied copy.
function histogramCaption(bins,ja) {
  const counts=bins.map(bin=>bin[2]);
  const total=counts.reduce((a,b)=>a+b,0);
  if(!total) return ja?'観測件数は0件':'No observations';
  const peak=Math.max(...counts);
  const ties=counts.filter(n=>n===peak).length;
  const percent=Number((100*peak/total).toFixed(1))+'%';
  if(ties>1) return ja?ties+'区間が同率最多（各'+percent+'）':ties+' intervals share the peak at '+percent+' each';
  const [lo,hi]=bins[counts.indexOf(peak)];
  const interval=Number(lo.toPrecision(12))+'–'+Number(hi.toPrecision(12));
  return ja?'最多の区間は'+interval+'（全体の'+percent+'）':'Peak interval '+interval+' · '+percent+' of observations';
}

// Positional rows are only an authoring shorthand. The saved JSON is always
// expanded and goes through exactly the same renderer, audit and recipe path.
const breakdownFields = 'title unit period headers matrix insight';
const rowFields = {
  C01:'text subtitle date', C02:'text photo mode subtitle date',
  D01:'items label active', D03:'text mode',
  T01:'title text photo sub', T02:'title photos items text details',
  T03:'title items', T04:'title text items', T05:'title text entries result',
  T06:'title headers rows note', T07:'title value unit text',
  T08:'title text series mode note', T09:'title text series note',
  T10:'title text xLabel yLabel datasets note', T11:'title text xLabel yLabel datasets note',
  T12:'title text xLabel headers rows note', T13:'title text xLabel yLabel bins note',
  T14:'title text items note', T15:'title text items note',
  U01:'text lead', U02:'photo lead text mode', U03:'photo lead text mode',
  U04:'text', U05:'items text', U06:'items', O01:'title items',
};

// Derive four views from one matrix of additive counts. Store the same normal
// editable slide objects as the individual row forms.
function expandBreakdown(row,language) {
  const [,title,unit,period,headers,matrix,insight]=row;
  const word=v=>typeof v==='string' && v.trim().length>0;
  if(row.length!==7 || ![title,unit,period,insight].every(word) ||
    !Array.isArray(headers) || headers.length<2 || headers.length>4 ||
    !headers.every(word) || new Set(headers).size!==headers.length ||
    !Array.isArray(matrix) || matrix.length<2 || matrix.length>5 ||
    !matrix.every(values=>Array.isArray(values) && values.length===headers.length &&
      values.every(v=>Number.isSafeInteger(v) && v>=0)))
    throw new Error('BREAKDOWN needs title, unit, period, 2–4 categories, 2–5 rows of counts and a takeaway');
  const sum=xs=>xs.reduce((a,b)=>a+b,0);
  const totals=matrix.map(sum), total=sum(totals);
  if(!Number.isSafeInteger(total)||total===0) throw new Error('BREAKDOWN needs a positive safe integer total');
  const series=headers.map((name,i)=>[name,sum(matrix.map(values=>values[i]))]);
  const ja=language==='ja'||(!language && /[ぁ-ヿ一-龯]/u.test(title));
  const peak=Math.max(...totals);
  const top=series.filter(([,v])=>v===Math.max(...series.map(pair=>pair[1])));
  const share=(100*top[0][1]/total).toFixed(1);
  const leader=top.length===1?top[0][0]:(ja?'同率最多':'Joint leaders');
  const note=total.toLocaleString(ja ? 'ja-JP' : 'en-US')+' '+unit;
  const prefix=/^quarter$/i.test(period)?'Q':period+' ';
  const rows=matrix.map((values,i)=>[prefix+(i+1),...values]);
  const peaks=rows.filter((_,i)=>totals[i]===peak).map(r=>r[0]);
  const high=peaks.length===1?peaks[0]:(ja?peaks.length+'期で同率':peaks.length+' periods tied');
  return [
    ['T07',title,total.toLocaleString(ja ? 'ja-JP' : 'en-US'),unit,insight],
    ['T10',ja?unit+'の推移':unit+' over time',high+' · '+peak.toLocaleString(ja ? 'ja-JP' : 'en-US')+(ja?'（最多）':' at peak'),period,unit,totals,note],
    ['T08',ja?unit+'の内訳':unit+' by category',leader+' · '+share+'%',series,'pie',note],
    ['T12',ja?period+'別の内訳':unit+' by '+period.toLowerCase(),ja?'合計 '+note:note+' in total',unit,headers,rows],
  ];
}

export function checkFigures(slides) {
  const errors=[];
  const sum=xs=>xs.reduce((a,b)=>a+b,0);
  for(const s of slides) {
    if(s.layout==='T13' && /^(loans?|rides?|trips?|count)$/i.test(s.xLabel) &&
        /^(hours?|minutes?|days?|weeks?)$/i.test(s.text))
      errors.push(s.id+': duration unit belongs on xLabel. Use e.g. ["T13","Duration",null,"Hours",[0,1,[1,2,3]]]');
    if(s.layout==='T13' && /^hours?$/i.test(s.xLabel)) {
      const copy=s.title+' '+s.text;
      const total=sum(s.bins.map(bin=>bin[2]));
      const range=copy.match(/\bmost (?:loans|rides|journeys|trips) (?:last|take|lasted|took) (\d+)\s*(?:–|-|to)\s*(\d+) hours?\b/i);
      const within=/\bmost (?:loans|rides|journeys|trips).*?within (?:an|one|1) hour\b/i.test(copy);
      if(range || within) {
        const min=range?Number(range[1]):-Infinity, max=range?Number(range[2]):1;
        const possible=sum(s.bins.filter(([lo,hi])=>lo<max&&hi>min).map(bin=>bin[2]));
        if(possible<=total/2) errors.push(s.id+': stated interval cannot contain a majority. Check the title and caption.');
      }
      if(/\b(?:loans|journeys|rides|trips) (?:last|take|lasted|took) half a day\b/i.test(copy) && s.bins.at(-1)[1]<12)
        errors.push(s.id+': half a day is outside the histogram range. Check the duration claim.');
    }
    if(s.layout==='T07' && typeof s.value==='string' && s.value.trim().split(/\s+/).length>2)
      errors.push(s.id+': value must be a short figure. Put the unit and sentence in separate fields.');
    if(s.layout==='T12') {
      const rows=s.rows.map(([name,...numbers])=>[name,sum(numbers)]);
      const peak=Math.max(...rows.map(r=>r[1]));
      const claim=s.text.match(/^(.+?) (?:edges ahead|leads|is (?:the )?(?:highest|largest))\b/i);
      const named=claim && rows.find(([name])=>name.toLowerCase()===claim[1].toLowerCase());
      if(named && (named[1]!==peak || rows.filter(r=>r[1]===peak).length>1))
        errors.push(s.id+': no unique lead for '+named[0]+' · '+JSON.stringify(rows));
    }
    if(s.layout!=='T10'||s.datasets.length!==1) continue;
    const points=s.datasets[0].points;
    const first=points[0][1],last=points.at(-1)[1];
    const change=s.text.match(/\b(rose|grew|increased|climbed|fell|declined|dropped) (?:by )?(\d+(?:\.\d+)?)%/i);
    if(change && first>0) {
      const actual=100*(last/first-1);
      const stated=Number(change[2])*(/fell|declined|dropped/i.test(change[1])?-1:1);
      if(Math.abs(actual-stated)>0.5*10**-(change[2].split('.')[1]?.length??0)+1e-8)
        errors.push(s.id+': endpoint change is '+Number(actual.toFixed(2))+'%, check the caption');
    }
    if(!/^(months?|quarters?)$/i.test(s.xLabel)||!points.every(([x],i)=>x===i+1)) continue;
    for(const q of slides) {
      if(q.layout!=='T12'||q.xLabel.toLowerCase()!==s.yLabel.toLowerCase()) continue;
      if(/sample|subset|標本|抽出/i.test([s.note,q.note].join(' '))) continue;
      const years=[s.note,q.note].map(note=>note?.match(/\b(?:19|20)\d\d\b/)?.[0]);
      if(years.every(Boolean)&&years[0]!==years[1]) continue;
      for(const [name,...values] of q.rows) {
        const quarter=name.match(/^(?:Q|Quarter\s*)([1-4])$/i);
        if(!quarter) continue;
        const span=/^month/i.test(s.xLabel)?3:1;
        const end=Number(quarter[1])*span;
        if(points.length<end) continue;
        const expected=sum(points.slice(end-span,end).map(p=>p[1]));
        if(Math.abs(expected-sum(values))>1e-7)
          errors.push(q.id+' '+name+': '+sum(values)+' vs '+s.id+(span===3?' monthly sum ':' quarterly total ')+expected+'. Reconcile counts or explicitly identify different samples.');
      }
    }
  }
  if(errors.length) throw new Error(errors.join('\n'));
}

export async function photoFocus(blob,mode='attention') {
  if(mode==='center') return [.5,.5];
  if(mode!=='attention') return mode;
  // A decoded thumbnail avoids JPEG decoder shrink changing the coordinate system.
  const {data,info:{width,height}}=await sharp(blob).resize(320,320,{fit:'inside'}).png().toBuffer({resolveWithObject:true});
  const side=Math.min(width,height);
  if(side<2) return [.5,.5];
  const {info}=await sharp(data).resize(side-1,side,{fit:'cover',position:'attention'}).toBuffer({resolveWithObject:true});
  return [info.attentionX/width,info.attentionY/height].map(v=>Number.isFinite(v)?Math.min(1,Math.max(0,v)):.5);
}

export function expandDeck(input,{autoLayout=false}={}) {
  const deck=Array.isArray(input)?{slides:input}:input;
  if(!Array.isArray(deck?.slides) || !deck.slides.length) throw new Error('Expected a nonempty JSON array of slides');
  const eligible=new Set(),expanded=[];
  for(const row of deck.slides) {
    if(Array.isArray(row)&&row[0]==='BREAKDOWN') {
      expanded.push(...expandBreakdown(row,deck.language));
      continue;
    }
    const explicit=Array.isArray(row)?Object.hasOwn(rowFields,row[0]):row?.layout;
    if(row?.fixed!==true&&(autoLayout||!explicit)) eligible.add(expanded.length);
    const resolved=defaultRow(row);
    if(resolved&&typeof resolved==='object'&&!Array.isArray(resolved)&&Object.hasOwn(resolved,'fixed')) {
      if(typeof resolved.fixed!=='boolean') throw new Error('fixed must be boolean');
      const {fixed,...copy}=resolved;
      expanded.push(copy);
    } else expanded.push(resolved);
  }
  const rowErrors=[];
  const slides=expanded.map((row,index)=>{
    try { return expandRow(row,index); }
    catch(error) {
      if(!(error instanceof Error)) throw error;
      rowErrors.push(error.message.startsWith('Row ')?error.message:'Row '+(index+1)+': '+error.message);
    }
  });
  if(rowErrors.length) throw new Error(rowErrors.join('\n'));
  function expandRow(row,index) {
    let slide;
    if(Array.isArray(row)) {
      const [layout,...args]=row;
      if(typeof layout!=='string'||!Object.hasOwn(rowFields,layout))
        throw new Error('Row '+(index+1)+': unknown layout '+layout);
      if(layout==='T02'&&args.length===6&&args.slice(4).every(x=>typeof x==='string'))
        args.splice(4,2,args.slice(4));
      if(layout==='T08' && ['pie','bar','column','horizontal'].includes(args[2]) && Array.isArray(args[3]))
        [args[2],args[3]]=[args[3],args[2]];
      if(layout==='T06' && args.length===4 && typeof args[1]==='string' &&
          Array.isArray(args[2]) && Array.isArray(args[3])) args.push(args.splice(1,1)[0]);
      if(layout==='T13' && args[2]===null && typeof args[3]==='string' && Array.isArray(args[4]))
        args.splice(2,1);
      // Accept a missing takeaway only when the time and value axes
      // are unambiguous. Retain both supplied labels and every data point.
      if(layout==='T10' && Array.isArray(args[3]) && args[3].length>=2 &&
          args[3].every(Number.isFinite) && [args[1],args[2]].every(v=>typeof v==='string')) {
        const isTime=v=>/^(days?|weeks?|months?|quarters?|years?|日|週|月|四半期|年)$/i.test(v);
        if(isTime(args[1])!==isTime(args[2])) {
          if(isTime(args[2])) [args[1],args[2]]=[args[2],args[1]];
          args.splice(1,0,args[2]+' · '+args[3][0]+' → '+args[3].at(-1));
        }
      }
      if(layout==='T05' && typeof args[2]==='string' && args[2].trim().startsWith('[')) {
        try { args[2]=JSON.parse(args[2]); } catch { throw new Error('T05 entries must be a JSON array of pairs'); }
      }
      if(layout==='T13' && args[1]==='') args[1]=null;
      if(layout==='T12' && typeof args[1]==='string' && Array.isArray(args[2]) &&
          Array.isArray(args[3]) && args[3].length && args[3].every(r=>Array.isArray(r) &&
            r.length===args[2].length+1 && r.slice(1).every(Number.isFinite))) {
        const total=args[3].reduce((sum,r)=>sum+r.slice(1).reduce((a,b)=>a+b,0),0);
        args.splice(1,0,args[1]+' · '+Number(total.toPrecision(12)));
      }
      // A histogram has a count axis by definition. Only infer it when
      // the bins array occurs in the unambiguous short-form position.
      if(layout==='T13' && Array.isArray(args[3])) {
        const ja=deck.language==='ja' || (!deck.language && /[ぁ-ヿ一-龯]/u.test(args[0]));
        args.splice(3,0,ja?'件数':'Count');
      }
      // Also accept a table matrix with the first row as its headers.
      if(layout==='T06' && typeof args[1]==='string' && args.length===3 &&
          Array.isArray(args[2]) && args[2].every(Array.isArray)) {
        const [title,note,[headers,...rows]]=args;
        args.splice(0,3,title,headers,rows,note);
      }
      const fields=rowFields[layout].split(' ');
      if(args.length>fields.length) throw new Error('Row '+(index+1)+': expected '+layout+' '+rowFields[layout]);
      slide={layout};
      args.forEach((value,i)=>{if(value!==null) slide[fields[i]]=value;});
      if(layout==='T06' && Array.isArray(slide.headers) && slide.headers.length>1 &&
          Array.isArray(slide.rows) && slide.rows.length &&
          slide.rows.every(row=>Array.isArray(row) && row.length===slide.headers.length)) {
        [slide.rowHeader,...slide.headers]=slide.headers;
      }
      if(layout==='T10' && Array.isArray(slide.datasets) && slide.datasets.every(Number.isFinite)) {
        const points=slide.datasets.map((y,i)=>[i+1,y]);
        slide.datasets=[{label:slide.yLabel,points}];
        if(points.length<=8) slide.showValues=true;
      }
      if(layout==='T13' && Array.isArray(slide.bins) && slide.bins.length===3 && Array.isArray(slide.bins[2])) {
        const [start,width,counts]=slide.bins;
        if(!Number.isFinite(start)||!Number.isFinite(width)) throw new Error('T13 needs numeric start and width');
        slide.bins=counts.map((count,i)=>[start+i*width,start+(i+1)*width,count]);
      }
      if(layout==='T13' && args[1]===null && Array.isArray(slide.bins) && slide.bins.length>=3 &&
          slide.bins.every(bin=>Array.isArray(bin) && bin.length===3 && bin.every(Number.isFinite))) {
        const ja=deck.language==='ja' || (!deck.language && /[ぁ-ヿ一-龯]/u.test(slide.title));
        slide.text=histogramCaption(slide.bins,ja);
      }
    } else {
      if(!row || typeof row!=='object') throw new Error('Expected slide at row '+(index+1));
      slide={...row};
    }
    return {id:'s'+String(index+1).padStart(2,'0'),...slide};
  }
  return {...deck,slides:balanceLayouts(slides,eligible)};
}

// Surface arithmetic for content review without guessing which samples
// share a denominator or altering any supplied values.
export function chartSummary(s) {
  const sum=values=>values.reduce((a,b)=>a+b,0);
  if(s.layout==='T10') return s.datasets.map(({label,points})=>{
    const ys=points.map(p=>p[1]), first=ys[0], last=ys.at(-1);
    const delta=first>0?' ('+Number(((last/first-1)*100).toFixed(2))+'%)':'';
    return label+' '+first+' → '+last+delta+', sum '+sum(ys);
  }).join(' · ');
  if(s.layout==='T12') {
    const totals=s.rows.map(row=>sum(row.slice(1)));
    const segments=s.headers.map((key,i)=>key+' '+sum(s.rows.map(row=>row[i+1])));
    return 'sum '+sum(totals)+', rows '+totals.join('/')+', '+segments.join(', ');
  }
  if(s.layout==='T13') return s.yLabel+' sum '+sum(s.bins.map(bin=>bin[2]))+' · '+histogramCaption(s.bins,false);
  if(s.layout==='T08'||s.layout==='T09') {
    const total=data=>sum(data.map(row=>row[1]));
    return 'sum '+total(s.series)+(s.pieSeries?', pie sum '+total(s.pieSeries):'');
  }
  return '';
}

function checkProtectedCopy(source, expected) {
  const record=value=>value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length;
  if(!record(expected) || Object.values(expected).some(fields=>!record(fields)))
    throw new Error('--protect-copy expects a nonempty object of slide IDs and fields to protect');
  const slides=new Map(source.slides.map(slide=>[slide?.id,slide]));
  const errors=[];
  for(const [id,fields] of Object.entries(expected)) {
    const slide=slides.get(id);
    if(!slide) errors.push('Missing protected slide '+id);
    else for(const [field,value] of Object.entries(fields)) {
      if(!Object.hasOwn(slide,field) || !isDeepStrictEqual(slide[field],value))
        errors.push('Protected copy differs: '+id+'.'+field);
    }
  }
  if(errors.length) throw new Error(errors.join('\n'));
}

const entryPath = process.argv[1] && await realpath(process.argv[1]).catch(()=>null);
if(entryPath && pathToFileURL(entryPath).href===import.meta.url) {
  const usage = 'Usage: node scripts/render.mjs deck.json output.pptx [--previews folder] [--preview-id id] [--review-sheet file.png] [--reuse-previews] [--check] [--review-dir folder] [--recipe FILE] [--protect-copy FILE] [--timings]\n'
    +'Quick: node scripts/render.mjs --quick NEW_DIR [--auto-layout] [--count N] [--catalogue photos.json] [--original old.pptx [--strict-original]] [--protect-copy FILE] < rows.json | --finish DIR [--reviewed id1,id2] [--original old.pptx [--strict-original]] [--protect-copy FILE] | --fields\n'
    +'Draft: node scripts/render.mjs deck.json --draft --previews folder [--preview-id id] [--review-sheet file.png] [--reuse-previews] [--timings]\n'
    +'Preflight: node scripts/render.mjs deck.json --lint [--timings]';
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    'protect-copy':{type:'string'},'strict-original':{type:'boolean'},
    'auto-layout':{type:'boolean'},catalogue:{type:'string'},original:{type:'string'},reviewed:{type:'string'},
    count:{type:'string'},quick:{type:'string'},finish:{type:'string'},fields:{type:'boolean'},
    'review-dir':{type:'string'},help:{type:'boolean'},recipe:{type:'string'},previews:{type:'string'},'preview-id':{type:'string',multiple:true},check:{type:'boolean'},timings:{type:'boolean'},draft:{type:'boolean'},lint:{type:'boolean'},'review-sheet':{type:'string'},'reuse-previews':{type:'boolean'},
  }});
  if(values.help) {
    console.log(usage);
    process.exit(0);
  }
  if(values.fields) {
    for(const [id,keys] of Object.entries(rowFields)) console.log(id,keys);
    console.log('BREAKDOWN',breakdownFields);
    process.exit(0);
  }
  if(values['strict-original']&&!values.original) throw new Error('--strict-original requires --original');
  if((values.catalogue||values['auto-layout'])&&!values.quick || values.reviewed&&!values.finish || values.original&&!(values.quick||values.finish)) throw new Error(usage);
  const delivery=values.quick??values.finish;
  if(delivery!==undefined) {
    if(!delivery || positionals.length || Object.keys(values).some(k=>![values.quick?'quick':'finish','timings','count','catalogue','original','strict-original','protect-copy','reviewed','auto-layout'].includes(k)))
      throw new Error(usage);
    const dir=resolve(delivery);
    const input=join(dir,'source','deck.json');
    if(values.quick) {
      const deck=expandDeck(await readJSON(process.stdin),{autoLayout:values['auto-layout']});
      const defaults=await readFile(new URL('../local.json',import.meta.url),'utf8')
        .then(JSON.parse).catch(error=>{ if(error.code==='ENOENT') return {}; throw error; });
      for (const field of ['branding','theme']) {
        if (deck[field]===undefined && defaults[field]!==undefined) deck[field]=defaults[field];
      }
      if(values.original) deck.preserveOrder=true;
      if(values.catalogue) await useCatalogue(deck,resolve(values.catalogue));
      if(values.count!==undefined) {
        if(!/^[1-9]\d*$/.test(values.count) || !Number.isSafeInteger(Number(values.count))) throw new Error('Invalid --count');
        deck.expectedSlides=Number(values.count);
      }
      await mkdir(dirname(dir),{recursive:true});
      try {
        await mkdir(dir);
      } catch(error) {
        // Some callers prepare the destination first. Accept only a real
        // empty directory. Creating source/ below remains exclusive.
        if(error.code!=='EEXIST' || !(await lstat(dir)).isDirectory() || (await readdir(dir)).length)
          throw error;
      }
      await mkdir(dirname(input));
      await writeFile(input,JSON.stringify(deck,null,2)+'\n',{flag:'wx'});
      console.log('Saved '+input+'; after edits run --finish '+dir);
    }
    positionals.push(input,join(dir,'deck.pptx'));
    values.recipe=join(dir,'source','regenerate.sh');
    values['review-dir']=join(dir,'review');
    values.check=true;
  }
  const invalidMode = values.lint
    ? positionals.length!==1 || values.draft || values.previews || values.check || values['preview-id']
    : values.draft ? positionals.length!==1 || !values.previews || values.check : positionals.length!==2;
  if(invalidMode || (values.recipe && (values.lint || values.draft)) || ((values['review-sheet'] || values['reuse-previews']) && !values.previews)) {
    throw new Error(usage);
  }
  const [input,output]=positionals.map(path=>resolve(path));
  const recipe=values.recipe ? resolve(values.recipe) : undefined;
  if(recipe && [input,output,values['review-sheet'] && resolve(values['review-sheet']),
    values.previews && resolve(values.previews,'preview-cache.json')].includes(recipe)) {
    throw new Error('Recipe must differ from the input, output and preview files');
  }
  if((values['review-sheet'] && resolve(values['review-sheet'])===input) ||
    (values['reuse-previews'] && resolve(values.previews,'preview-cache.json')===input)) {
    throw new Error('The review sheet and preview cache paths must differ from the source JSON path');
  }
  const source=JSON.parse(await readFile(input,'utf8'));
  if(values['protect-copy']) checkProtectedCopy(source,JSON.parse(await readFile(values['protect-copy'],'utf8')));
  for(const count of [source.expectedSlides,values.count===undefined?undefined:Number(values.count)]) {
    if(count!==undefined && (!Number.isSafeInteger(count)||count<1||source.slides?.length!==count))
      throw new Error('Expected '+count+' slides, found '+source.slides?.length+'. Edit '+input+' and rerun --finish DIR.');
  }
  if(recipe && values.previews && Array.isArray(source.slides) && source.slides.some(slide=>
    typeof slide?.id==='string' && resolve(values.previews,`${slide.id}.png`)===recipe)) {
    throw new Error('Recipe must differ from the slide preview paths');
  }
  const checked=Boolean(values.check || recipe);
  if(input===output) throw new Error('Input and output must differ');
  const digest=createHash('sha256');
  const record=value=>digest.update(value.replace(/[\r\n]/g,''));
  const pending=new Map();
  const review=(id,reason)=>{
    if(!pending.has(id)) pending.set(id,new Set());
    pending.get(id).add(reason);
  };
  const directory=values['review-dir'];
  if(directory && (!checked || values.previews)) throw new Error(usage);
  if(directory && source.slides.some(({id})=>[input,recipe,output].includes(resolve(directory,id+'.png'))))
    throw new Error('Review images must differ from input, output and recipe');
  const onLayoutWarning=warning=>{
    console.warn(`Layout review: ${warning}`);
    const id=warning.match(/^Slide ([\w-]+)/)?.[1];
    if(id) review(id,'layout warning');
  };
  if (Array.isArray(source.slides) && source.slides.every(slide => typeof slide?.layout === 'string')) {
    for (const warning of reviewLayoutSequence(source.slides,source.sources??{})) onLayoutWarning(warning);
  }
  const onTiming=values.timings ? (phase,ms)=>console.error(`${phase}: ${ms.toFixed(1)} ms`) : undefined;
  // A failed export must not replace a previously validated delivery.
  const staged=checked?join(dirname(output),'.'+randomUUID()+'.pptx'):output;
  try {
    await renderDeck(source,{
      preflight:values.lint,
      quality:checked?{review,pending,directory,record,incremental:Boolean(delivery),reviewed:new Set(values.reviewed?.split(',')??[])}:undefined,assetDir:dirname(input),output:staged,previews:values.previews,
      previewIds:values['preview-id'],reviewSheet:values['review-sheet'],reusePreviews:values['reuse-previews'],
      onTiming,onLayoutWarning,onPreviewStats:({reused,rendered})=>console.error(`Previews: ${rendered} rendered, ${reused} reused`),
    });
    if(values.lint) console.log(`Preflight complete: ${source.slides.length} slides composed`);
    if(values.draft) {
      const selected=new Set(values['preview-id']??source.slides.map(slide=>slide.id));
      for(const {id} of source.slides) {
        if(selected.has(id)) console.log(resolve(values.previews,`${id}.png`));
      }
    }
    if(values.check || recipe) {
      const started=performance.now();
      const checker=fileURLToPath(new URL('./check-pptx.py',import.meta.url));
      try {
        const {stdout}=await run('python3',[checker,staged,'--slides',String(source.slides.length),'--source',input,'--digest',digest.digest('hex')]);
        if(values.original) {
          const compare=fileURLToPath(new URL('./compare-pptx.py',import.meta.url));
          const args=[compare,resolve(values.original),staged];
          if(values['strict-original']) args.push('--strict');
          const diff=await run('python3',args);
          process.stdout.write(diff.stdout);
        }
        if(recipe) {
          const shellPath=path=>"'"+relative(dirname(recipe),path).replaceAll("'","'\\''")+"'";
          const script=[
            '#!/bin/sh', 'set -eu',
            'if [ "$#" -ne 1 ]; then echo "Usage: sh regenerate.sh /path/to/slides-skill" >&2; exit 2; fi',
            'recipe_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
            `node "$1/scripts/render.mjs" "$recipe_dir"/${shellPath(input)} "$recipe_dir"/${shellPath(output)} --check`,
            '',
          ].join('\n');
          await mkdir(dirname(recipe),{recursive:true});
          await writeFile(recipe,script);
        }
        await rename(staged,output);
        process.stdout.write(stdout.replace(staged.split('/').at(-1),()=>output.split('/').at(-1)));
        if(delivery) for(const slide of source.slides) {
          const summary=chartSummary(slide);
          if(summary) console.log(slide.id+' '+slide.title+' · '+slide.text+' | '+summary);
        }
        if(values.finish) {
          // Show the source after edits so unintended replacements are visible
          // without another tool call or rendering every slide.
          for(const {id,layout,...fields} of source.slides) {
            const copy=Object.values(fields).flat(Infinity).filter(value=>typeof value==='string');
            console.log(id+' '+layout+' '+JSON.stringify(copy));
          }
        }
        if(pending.size) {
          for(const [id,reasons] of pending) {
            console.log('REVIEW '+id+': '+[...reasons].join(', '));
            if(directory) console.log('  Unconfirmed image: '+resolve(directory,id+'.png'));
          }
        } else console.log('No visual review required');
        if(recipe) console.log(`Regeneration script: ${recipe}`);
        if(delivery) console.log('SAVED '+output+' ('+source.slides.length+' slides) · '+pending.size+' pending visual reviews');
      } catch(error) {
        console.error(error.stderr?.trim() || error.stdout?.trim() || error.message);
        process.exitCode=1;
      } finally {
        onTiming?.('check',performance.now()-started);
      }
    }
  } finally {
    if(checked) await unlink(staged).catch(error=>{if(error.code!=='ENOENT') throw error;});
  }
}
