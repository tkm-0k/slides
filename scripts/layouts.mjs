import { chartLayouts } from './chart-layouts.mjs';

export const coverStyle = {
  titleSize:88,subtitleSize:24,dateSize:23,anchor:225,
  rule:true,ruleOffset:41,subtitleGap:89,dateGap:5,
};

export function additionalLayouts({
  source, slides, box, label, photo, shadePhoto, check, title, mark, triangle, polyline, bars, pie,
  ink, white, dark, numeric, textWidth, emphasisWidth, emphasisFont, formatNumber, chartMaximum, setBackground,
}) {
  const center = {align:'center'};
  const englishDate = new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'});
  function splitPhoto(slide,d) {
    if(d.mode==='left') {
      photo(slide,d.photo,0,0,630,720);
      label(slide,d.lead,682,228,555,119,43,{bold:false});
      label(slide,d.text,682,350,555,98,66);
    } else {
      photo(slide,d.photo,130,38,1020,435);
      label(slide,d.lead,74,483,1132,61,37,{...center,bold:false});
      label(slide,d.text,74,549,1132,88,58,center);
    }
  }

  function list(slide,items,{top,step,mode,emphasis}) {
    let fontSize=32;
    while(fontSize>25 && items.some(v=>textWidth(v,fontSize,false)>1100)) fontSize--;
    const emphasized=i=>emphasis==='first'&&i===0;
    const sizeAt=i=>emphasized(i)?136/3:fontSize;
    const gap=18;
    const markerWidth=mode==='number'?42:31;
    const measured=items.map((item,i)=>textWidth(item,sizeAt(i),emphasized(i)));
    const contentWidth=Math.min(1110,Math.ceil(Math.max(...measured))+8);
    const heights=measured.map(w=>w>1102?Math.ceil(fontSize*2.95):54);
    const extra=heights.reduce((n,h)=>n+h-54,0);
    const left=Math.round((1280-markerWidth-gap-contentWidth)/2);
    items.forEach((item,i)=>{
      const y=top+i*step+heights.slice(0,i).reduce((n,h)=>n+h-54,0)-Math.min(top-128,extra/2);
      if(mode==='check') {
        const size=emphasized(i)?42:31;
        check(slide,left+(markerWidth-size)/2,y+(54-size)/2,size);
      } else if(mode==='number') {
        label(slide,`${String(i+1).padStart(2,'0')}`,left,y,markerWidth,54,32,{font:numeric});
      } else if(mode==='line') {
        box(slide,left+5,y+26,21,3,'#777777');
      } else {
        box(slide,left+9,y+22,12,12,ink);
      }
      label(slide,item,left+markerWidth+gap,y,contentWidth,heights[i],sizeAt(i),{bold:emphasized(i)});
    });
  }

  function cover(slide,d) {
    const align=d.align ?? 'center';
    const x=align==='left'?68:100;
    const w=1080;
    const color=d.mode==='dark'?white:ink;
    if(d.photo) {
      photo(slide,d.photo,0,0,1280,720);
      box(slide,0,0,1280,720,d.mode==='dark'?'#191919/66':'#ffffff/76');
    }
    const hasDetails=Boolean(d.subtitle||d.date);
    const style=d.calibration ?? {
      ...coverStyle,
      ...(align==='left'?{rule:false,subtitleGap:20}:{}),
      ...(!hasDetails?{rule:false,anchor:undefined}:{}),
    };
    const titleLines=d.text.split('\n');
    const lineHeight=108;
    const extraHeight=(titleLines.length-1)*lineHeight;
    const height=lineHeight+extraHeight+(d.subtitle?47:0)+(d.date?57:0);
    const titleHeight=lineHeight+extraHeight;
    const subtitleHeight=style.anchor?37:47;
    const subtitleOffset=titleHeight+(style.subtitleGap ?? 0);
    const dateOffset=style.dateGap===undefined
      ? height-39
      : subtitleOffset+(d.subtitle?subtitleHeight+style.dateGap:0);
    const stackHeight=d.date?dateOffset+39:d.subtitle?subtitleOffset+subtitleHeight:titleHeight;
    const top=titleLines.length>1 ? (720-stackHeight)/2 : style.anchor ?? (720-height)/2;
    const titleBottom=top+titleHeight;
    const subtitleTop=top+subtitleOffset;
    const dateTop=top+dateOffset;
    titleLines.forEach((line,index)=>
      label(slide,line,x,top+index*lineHeight,w,lineHeight,style.titleSize ?? 78,
        {color,align,...(titleLines.length>1?{wrap:'none'}:{})}));
    if(style.rule) {
      const ruleOffset=style.ruleOffset ?? (style.subtitleGap ?? 0)/2-1;
      box(slide,x+w/2-50,titleBottom+ruleOffset,100,2,d.mode==='dark'?'#ffffff/55':'#a6a6a6');
    }
    if(d.subtitle) label(slide,d.subtitle,x,subtitleTop,w,subtitleHeight,
      style.subtitleSize ?? 28,{color,align,bold:false});
    if(d.date) label(slide,englishDate.format(new Date(d.date)),x,dateTop,w,39,
      style.dateSize ?? 23,{color,align,bold:false,font:'Arial'});
    mark(slide,color);
  }

  return {
    ...chartLayouts({box,label,title,mark,triangle,polyline,textWidth,numeric,ink,white}),
    C01:cover,
    C02:cover,
    D01(slide,d) {
      const panelWidth=467;
      const rowHeight=63, rowStep=83;
      const firstRow=(720-rowHeight-(d.items.length-1)*rowStep)/2;
      box(slide,0,0,panelWidth,720,dark);
      label(slide,d.label ?? 'Contents',0,280,panelWidth,160,38,{...center,color:white});
      d.items.forEach((item,i)=>{
        const emphasis=d.active===undefined||d.active===i;
        const y=firstRow+i*rowStep;
        const color=emphasis?ink:'#707070';
        label(slide,`${String(i+1).padStart(2,'0')}.`,607,y,64,63,32,{font:numeric,bold:emphasis,color});
        label(slide,item,674,y,550,63,30,{bold:emphasis,color});
      });
      mark(slide);
    },
    D03(slide,d) {
      const darkMode=d.mode==='dark';
      const color=darkMode?white:ink;
      setBackground(slide,darkMode?dark:white);
      box(slide,23,23,1234,674,'none','rect',{fill:darkMode?white:'#929292',width:4,style:'solid'});
      label(slide,d.text,65,230,1150,260,64,{...center,color});
    },
    T02(slide,d) {
      title(slide,d.title);
      const top=d.text?228:155;
      const height=d.text?320:d.details?345:395;
      if(d.text) label(slide,d.text,75,124,1130,78,56,center);
      d.photos.forEach((id,i)=>{
        const x=71+i*585, bottom=top+height;
        photo(slide,id,x,top,552,height);
        label(slide,d.items[i],x,bottom+11,552,43,80/3,{...center,bold:false});
        if(d.details) label(slide,d.details[i],x,bottom+55,552,38,24,{...center,bold:false});
      });
      mark(slide);
    },
    T03(slide,d) {
      title(slide,d.title);
      const step=87, rowHeight=54;
      const top=(98+720-((d.items.length-1)*step+rowHeight))/2;
      list(slide,d.items,{top,step,mode:d.mode,emphasis:d.emphasis});
      mark(slide);
    },
    T04(slide,d) {
      title(slide,d.title);
      const listTop=171, step=61, resultTop=446;
      list(slide,d.items,{top:listTop,step});
      const listBottom=listTop+(d.items.length-1)*step+54;
      const triangleTop=(listBottom+resultTop-32)/2;
      triangle(slide,571,triangleTop,138,32,'down');
      const font=emphasisFont(d.text);
      if(d.emphasis==='marker') {
        const width=Math.ceil(emphasisWidth(d.text,42,font))+4;
        if(width<=1140&&!d.text.includes('\n')) box(slide,(1280-width)/2,498,width,16,'#cccee0');
      }
      label(slide,d.text,70,resultTop,1140,132,42,{...center,font});
      mark(slide);
    },
    T05(slide,d) {
      title(slide,d.title);
      if(d.text) label(slide,d.text,80,127,1120,40,22,{bold:false});
      const names=d.entries.map(([name])=>name);
      const values=d.entries.map(([,value])=>value===undefined?'':formatNumber(value));
      const isTextValue=d.entries.some(([,value])=>typeof value==='string'&&!/^[-+]?\d[\d,.% ]*$/.test(value));
      const valueFont=isTextValue?undefined:numeric;
      const widest=(items,size,font)=>Math.max(...items.map(value=>textWidth(value,size,true,font)));
      const compact=widest(names,39)>170||widest(values,37,valueFont)>200;
      let nameSize=compact?30:39, valueSize=compact?30:37;
      if(compact) {
        const scale=Math.min(1,425/(widest(names,nameSize)+widest(values,valueSize,valueFont)+18));
        nameSize=valueSize=Math.floor(30*scale);
        if(nameSize<24) throw new Error('T05 ranking entries need shorter labels or a different layout, such as T14 for dated milestones');
      }
      const nameWidth=compact?Math.ceil(widest(names,nameSize))+5:170;
      const valueLeft=compact?92+nameWidth+12:268;
      const valueWidth=compact?Math.max(1,547-valueLeft):200;
      d.entries.forEach(([name,v],i)=>{
        const x=83+600*Math.floor(i/3), y=208+111*(i%3);
        label(slide,`${i+1}`,x,y,75,65,48,{font:numeric});
        label(slide,name,x+92,y,nameWidth,65,nameSize,{wrap:'none'});
        if(v!==undefined) label(slide,formatNumber(v),x+valueLeft,y,valueWidth,65,valueSize,
          {font:valueFont,align:isTextValue?'left':'right',wrap:'none'});
      });
      if(d.result) {
        triangle(slide,571,512,138,32,'down');
        label(slide,d.result,70,553,1140,72,42,center);
      }
      mark(slide);
    },
    T07(slide,d) {
      title(slide,d.title);
      const value = formatNumber(d.value);
      const valueWidth = Math.ceil(textWidth(value,174,true,numeric));
      const unitWidth = d.unit ? Math.ceil(textWidth(d.unit,49,true,'Arial')) : 0;
      const gap = d.unit ? 25 : 0;
      const start = (1280 - valueWidth - gap - unitWidth) / 2;
      label(slide,value,start,174,valueWidth+4,248,174,{font:numeric,wrap:'none'});
      if(d.unit) label(slide,d.unit,start+valueWidth+gap,302,unitWidth+8,81,49,{font:'Arial',wrap:'none'});
      const twoLines=d.text.includes('\n') || textWidth(d.text,41,true)>1080;
      label(slide,d.text,95,457,1090,twoLines?138:85,41,center);
      mark(slide);
    },
    async T09(slide,d) {
      title(slide,d.title);
      label(slide,d.text,55,123,1170,66,45,center);
      if(d.barTitle) label(slide,d.barTitle,64,217,530,42,24);
      if(d.pieTitle) label(slide,d.pieTitle,678,217,520,42,24);
      bars(slide,d.series,64,293,541,chartMaximum(d.series,d.max));
      await pie(slide,678,268,237,d.pieSeries??d.series,d.chartAlt);
      if(d.note) label(slide,d.note,65,583,1140,40,23,{...center,bold:false});
      mark(slide);
    },
    U01(slide,d) {
      if(d.mode==='prose') {
        const red=d.emphasis==='red';
        label(slide,d.lead,75,146,1120,72,red?38:54,{color:red?'#91292a':ink});
        d.paragraphs.forEach((paragraph,i)=>{
          const y=237+i*107;
          if(red&&d.accentPrefix&&!paragraph.includes('\n')&&paragraph.startsWith(d.accentPrefix)) {
            const key=d.accentPrefix;
            const size=30;
            const keyWidth=Math.ceil(textWidth(key,size,true));
            label(slide,key,75,y,keyWidth+4,49,size,{color:'#91292a'});
            label(slide,paragraph.slice(key.length),75+keyWidth,y,1110-keyWidth,49,size,{bold:false});
          } else {
            label(slide,paragraph,75,y,1120,89,30,{bold:false});
          }
        });
        if(d.text) label(slide,d.text,75,237+d.paragraphs.length*107,1120,89,40);
      } else if(d.lead) {
        label(slide,d.lead,65,246,1150,65,42,{...center,bold:false});
        const font=d.emphasis==='marker'||d.emphasis==='red'?emphasisFont(d.text):undefined;
        // Keep the original font and centre for one line. Reserve enough
        // height for a second line when the measured text needs to wrap.
        const multiline=d.text.includes('\n') || textWidth(d.text,66,true,font)>1146;
        const long=textWidth(d.text,66,true,font)>2260;
        const messageHeight=long?255:multiline?208:105;
        if(d.emphasis==='marker'&&!multiline) {
          const width=Math.ceil(emphasisWidth(d.text,66,font))+4;
          if(width<=1150) box(slide,(1280-width)/2,388,width,22,'#cccee0');
        }
        label(slide,d.text,65,326,1150,messageHeight,long?48:66,{...center,font,color:d.emphasis==='red'?'#91292a':ink});
      } else {
        const long=textWidth(d.text,56,true)>2260;
        label(slide,d.text,65,246,1150,228,long?48:56,center);
      }
      mark(slide);
    },
    async U02(slide,d) {
      photo(slide,d.photo,0,0,1280,720);
      const filtered=d.mode==='dark'||d.mode==='light';
      const color=d.mode==='light'?ink:white;
      if(filtered) {
        box(slide,0,0,1280,720,d.mode==='dark'?'#191919/68':'#ffffff/76');
        if(d.text) {
          label(slide,d.lead,90,253,1100,66,43,{...center,color,bold:false});
          label(slide,d.text,90,326,1100,212,74,{...center,color});
        }
      } else if(d.text) {
        await shadePhoto(slide);
        label(slide,d.lead,76,503,640,54,38,{color:white,wrap:'none'});
        const size=62, padding=16;
        const font=emphasisFont(d.text);
        const width=Math.ceil(emphasisWidth(d.text,size,font))+padding*2+4;
        box(slide,76,562,width,81,white);
        label(slide,d.text,76+padding,562,width-2*padding,81,size,{wrap:'none',font});
      }
      mark(slide,color);
    },
    U03(slide,d) {
      splitPhoto(slide,d);
      mark(slide);
    },
    U04(slide,d,previous) {
      splitPhoto(slide,previous);
      box(slide,0,0,1280,720,'#151515/88');
      if(previous.mode==='left') box(slide,630,0,650,720,'#151515/65');
      label(slide,d.text,66,245,1148,230,63,{...center,color:white});
      mark(slide,white);
    },
    U05(slide,d) {
      [100,714].forEach((x,i)=>{
        box(slide,x,234,466,108,'#e1e1e1');
        label(slide,d.items[i],x+12,239,442,98,textWidth(d.items[i],46,true)>442?34:46,center);
      });
      label(slide,'+',568,226,144,120,67,{...center,font:numeric});
      if(d.text) {
        triangle(slide,583,394,114,28,'down');
        label(slide,d.text,100,461,1080,176,54,center);
      }
      mark(slide);
    },
    U06(slide,d) {
      label(slide,d.items[0],52,265,520,190,textWidth(d.items[0],55,true)>1010?44:55,center);
      triangle(slide,614,319,52,82,'right');
      label(slide,d.items[1],707,265,520,190,textWidth(d.items[1],55,true)>1010?44:55,center);
      mark(slide);
    },
    O01(slide,d) {
      title(slide,d.title ?? 'Sources');
      const ids=d.items??Object.keys(source.sources);
      const pagesBySource=new Map(ids.map(id=>[id,[]]));
      for(const [index,sample] of slides.entries()) {
        const photos=sample.layout==='U04'?[slides[index-1].photo]:[sample.photo,...(sample.photos??[])];
        for(const id of new Set([sample.source,...(sample.sourceIds??[]),...photos])) {
          pagesBySource.get(id)?.push(index+1);
        }
      }
      const entries=ids.map(id=>({entry:source.sources[id],pages:pagesBySource.get(id)}))
        .filter(({pages})=>pages.length || d.items!==undefined);
      if(!d.items) entries.sort((a,b)=>a.pages[0]-b.pages[0]);
      const size=24, x=38, maxWidth=1204, lineHeight=36;
      let rowGap=22;
      const detailSize=22, detailLineHeight=33, detailIndent=18, detailGap=24;
      const detailWidth=maxWidth-detailIndent;
      const detailMeasure=value=>Math.ceil(textWidth(value,detailSize))+8;
      const words=new Intl.Segmenter(source.language === 'en' ? 'en' : 'ja',{granularity:'word'});
      const validUrl=value=>typeof value==='string'&&/^https?:\/\/\S+$/i.test(value)&&URL.canParse(value);
      function wrapDetail(value) {
        const lines=[];
        let line='';
        for(const {segment} of words.segment(value)) {
          if(detailMeasure(line+segment)>detailWidth) {
            if(line.trim()) lines.push(line.trimEnd());
            line=segment.trimStart();
            if(detailMeasure(line)>detailWidth) throw new Error(`Source detail is too wide: ${line}`);
          } else line+=segment;
        }
        if(line.trim()) lines.push(line.trimEnd());
        return lines;
      }
      function attributionRows(entry) {
        for(const field of ['creator','license','changes']) {
          if(entry[field]!==undefined&&(typeof entry[field]!=='string'||!entry[field].trim())) {
            throw new Error(`Source ${field} must be nonempty text`);
          }
        }
        if(entry.licenseUrl!==undefined&&!validUrl(entry.licenseUrl)) {
          throw new Error('Source licenseUrl must be an HTTP(S) URL');
        }
        const fields=[];
        if(entry.creator) fields.push({value:`Creator: ${entry.creator}`});
        if(entry.license||entry.licenseUrl) {
          fields.push({value:entry.license?`License: ${entry.license}`:'License',url:entry.licenseUrl,column:420});
        }
        if(entry.changes) fields.push({value:`Changes: ${entry.changes}`,newRow:true});
        const rows=[];
        let row=[],used=0;
        for(const {value,url,column,newRow} of fields) {
          wrapDetail(value.replace(/\s+/g,' ')).forEach((text,index)=>{
            const width=detailMeasure(text);
            const nextLeft=Math.max(column??0,used+detailGap);
            if(row.length&&(newRow||index>0||nextLeft+width>detailWidth)) {
              rows.push(row);
              row=[];
              used=0;
            }
            const left=row.length?Math.max(column??0,used+detailGap):0;
            row.push({text,url,left,width});
            used=left+width;
          });
        }
        if(row.length) rows.push(row);
        return rows;
      }
      const rows=entries.map(({entry,pages})=>{
        const citation=entry.citationTitle??entry.title;
        if(typeof citation!=='string'||!citation.trim()) {
          throw new Error('Each used source requires a title');
        }
        if(entry.url!==undefined&&!validUrl(entry.url)) {
          throw new Error('Source URL must be an HTTP(S) URL');
        }
        const details=attributionRows(entry);
        const linkWidth=textWidth(citation,textWidth(citation,size,false)>maxWidth?20:size,false);
        if(linkWidth>maxWidth) throw new Error(`Source title is too wide: ${citation}`);
        const ranges=[];
        for(const page of pages) {
          const last=ranges.at(-1);
          if(last&&last[1]+1===page) last[1]=page;
          else ranges.push([page,page]);
        }
        const labels=ranges.map(([first,last])=>first===last?String(first):`${first} - ${last}`);
        const prefix=labels.length?`[${labels.join(', ')}]`:'';
        if(textWidth(prefix,size,false,'Arial')+8+linkWidth<=maxWidth) {
          return {entry,lines:[prefix],details};
        }
        const lines=[];
        let line='[';
        for(const range of labels) {
          const next=line==='['||line===''?`${line}${range}`:`${line}, ${range}`;
          if(textWidth(next,size,false,'Arial')>maxWidth-24) {
            lines.push(line+',');
            line=range;
          } else line=next;
        }
        line+=']';
        if(textWidth(line,size,false,'Arial')+8+linkWidth<=maxWidth) {
          lines.push(line);
          return {entry,lines,details};
        }
        lines.push(line);
        return {entry,lines:[...lines,''],details};
      });
      const occupied=rows.reduce((sum,{lines,details})=>sum+lines.length*lineHeight+details.length*detailLineHeight,0);
      if(rows.length>1) rowGap=Math.max(6,Math.min(22,Math.floor((540-occupied)/(rows.length-1))));
      const height=occupied+Math.max(0,rows.length-1)*rowGap;
      if(height>540) throw new Error('Sources exceed the slide capacity; shorten the citations or split the material into separate decks');
      let y=(115+655-height)/2;
      for(const {entry,lines,details} of rows) {
        lines.forEach((line,i)=>{
          const prefixWidth=Math.ceil(textWidth(line,size,false,'Arial'));
          if(line) label(slide,line,x,y,prefixWidth+6,lineHeight,size,{bold:false,font:'Arial'});
          if(i===lines.length-1) {
            const linkX=line?x+prefixWidth+8:x;
            label(slide,(entry.citationTitle??entry.title),linkX,y,1242-linkX,lineHeight,textWidth(entry.citationTitle??entry.title,size,false)>maxWidth?20:size,
              {bold:false,url:entry.url,color:entry.url?'#0563c1':ink});
          }
          y+=lineHeight;
        });
        for(const detailRow of details) {
          for(const {text,url,left,width} of detailRow) {
            label(slide,text,x+detailIndent+left,y,width,detailLineHeight,detailSize,
              {bold:false,url,color:url?'#0563c1':ink,wrap:'none'});
          }
          y+=detailLineHeight;
        }
        y+=rowGap;
      }
      mark(slide);
    },
  };
}
