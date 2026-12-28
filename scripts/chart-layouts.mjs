const text = value => typeof value === 'string' && value.trim().length > 0;
const list = (value,min,max,predicate) => Array.isArray(value) && value.length >= min &&
  value.length <= max && value.every(predicate);
const distinct = values => new Set(values).size === values.length;
const number = Number.isFinite;
const positiveSpan = (min,max) => min < max && number(max-min);
const count = value => Number.isSafeInteger(value) && value >= 0;
const xyPoint = point => Array.isArray(point) && point.length === 2 && point.every(number);

export const chartLayoutIds = ['T10','T11','T12','T13','T14','T15'];

export function validateChartLayout(slide,require) {
  const {layout} = slide;
  require(text(slide.text),'text is required');
  require(slide.note === undefined || text(slide.note),'note must be nonempty text');
  for (const field of ['showValues','showTotals']) require(slide[field] === undefined || typeof slide[field]==='boolean',`${field} must be boolean`);
  if (['T10','T11','T13'].includes(layout)) {
    require(text(slide.xLabel) && text(slide.yLabel),'xLabel and yLabel are required');
  }
  if (layout === 'T10' || layout === 'T11') {
    const line = layout === 'T10';
    require(list(slide.datasets,1,3,group => group && text(group.label) &&
      list(group.points,line?2:1,line?24:48,xyPoint)),
    'datasets must contain 1–3 labeled groups of finite [x, y] points');
    require(distinct(slide.datasets.map(group=>group.label)),'dataset labels must be distinct');
    if (line) require(slide.datasets.every(({points})=>points.every(([x],i)=>i===0 || x>points[i-1][0])),
      'line points must have strictly increasing x values within each dataset');
    if (line && slide.showValues) require(slide.datasets.length===1 && slide.datasets[0].points.length<=8,
      'showValues supports one line with at most 8 points');
    const points = slide.datasets.flatMap(group=>group.points);
    for (const [axis,range] of [[0,slide.xRange],[1,slide.yRange]]) {
      const values = points.map(point=>point[axis]);
      const min = Math.min(...values), max = Math.max(...values);
      require(number(max-min),'data span must be finite');
      require(range === undefined || (xyPoint(range) && positiveSpan(...range) && range[0] <= min && range[1] >= max),
        `${axis===0?'xRange':'yRange'} must be [min, max], with positive finite span and all data inside`);
    }
  }
  if (layout === 'T12') {
    const {headers,rows,max} = slide;
    require(text(slide.xLabel),'xLabel is required');
    require(list(headers,2,4,text) && distinct(headers),'headers must contain 2–4 distinct segment names');
    require(list(rows,1,5,row=>Array.isArray(row) && row.length===headers.length+1 && text(row[0]) &&
      row.slice(1).every(value=>number(value)&&value>=0)),
    'rows must contain 1–5 [category, ...nonnegative segment values] arrays');
    require(distinct(rows.map(row=>row[0])),'category names must be distinct');
    const largest = Math.max(...rows.map(row=>row.slice(1).reduce((a,b)=>a+b,0)));
    require(number(largest),'stack totals must be finite');
    require(max === undefined || (number(max)&&max>0&&(max>=largest || largest-max<=Number.EPSILON*largest*headers.length)),'max must be positive and at least the largest stack total');
  }
  if (layout === 'T13') {
    const {bins,max} = slide;
    require(list(bins,3,10,bin=>Array.isArray(bin) && bin.length===3 && bin.slice(0,2).every(number) &&
      positiveSpan(bin[0],bin[1]) && count(bin[2])),
    'bins must contain 3–10 [lower, upper, nonnegative integer count] arrays');
    const binWidth = bins[0][1]-bins[0][0];
    const matchesWidth = width => Math.abs(width/binWidth-1) <= 1e-8;
    require(bins.every(([lower,upper],i)=>matchesWidth(upper-lower) &&
      (i===0 || Math.abs((lower-bins[i-1][1])/binWidth)<=1e-8)) && positiveSpan(bins[0][0],bins.at(-1)[1]),
    'histogram bins must be ordered, contiguous, equal-width intervals');
    require(max===undefined || (count(max)&&max>0&&bins.every(bin=>bin[2]<=max)),
      'max must be a positive integer and at least the largest count');
  }
  if (layout === 'T14') require(list(slide.items,2,5,item=>Array.isArray(item)&&item.length===2&&item.every(text)),
    'items must contain 2–5 ordered [time or stage, description] pairs');
  if (layout === 'T15') require(list(slide.items,2,5,text),'items must contain 2–5 process steps');
}

const palette = ['#424242','#6b6b6b','#ababab','#d5d5d5'];
const markerShapes = ['ellipse','rect','diamond'];
const gridColor = '#dedede';
const axisColor = '#8b8b8b';

function tickText(value) {
  return Number(value.toPrecision(12)).toLocaleString('en-US',{maximumSignificantDigits:12,notation:
    value !== 0 && (Math.abs(value)<0.0001 || Math.abs(value)>=1e9) ? 'scientific':'standard'});
}

function niceStep(span,intervals) {
  const target = span/intervals || span;
  const magnitude = 10**Math.floor(Math.log10(target));
  return [1,2,2.5,5,10].map(factor=>factor*magnitude).find(step=>step>=target && number(step)) ?? target;
}

function scale(values,range,{zero=false,integer=false}={}) {
  let min = zero ? 0:Math.min(...values), max = Math.max(...values);
  if (range) [min,max] = range;
  else if (min===max) {
    const padding = Math.max(Math.abs(min)*.1,1);
    if (!zero) min -= padding;
    max += padding;
  }
  let step = niceStep(max-min,4);
  if (integer) step = Math.max(1,Math.ceil(step));
  if (!range) {
    min = zero ? 0:Math.floor(min/step)*step;
    max = Math.ceil(max/step)*step;
  }
  if (!positiveSpan(min,max) || !(step>0) || !number(step)) throw new Error('axis scale is outside representable numeric range');
  const ticks = [min];
  const first = Math.ceil(min/step);
  for (let i=0;i<8;i++) {
    const tick = (first+i)*step;
    if (tick>=max) break;
    if (tick>min+(max-min)*.08 && tick<max-(max-min)*.08) ticks.push(tick);
  }
  ticks.push(max);
  if (!distinct(ticks.map(tickText))) throw new Error('axis tick labels cannot distinguish the supplied numeric range');
  return {min,max,ticks,position:value=>(value-min)/(max-min)};
}

export function chartLayouts({box,label,title,mark,triangle,polyline,textWidth,numeric,ink,white}) {
  const plot = {x:190,y:285,w:900,h:253};
  const center = {align:'center'};
  const regular = {bold:false};
  const axisText = {...regular,font:numeric};
  const line = (slide,x,y,w,h,color=axisColor) => box(slide,x,y,w,h,color);

  function fitted(slide,value,x,y,w,h,size,opts={}) {
    // Two-line milestone and process labels fit inside the existing frames.
    // Split only at a word boundary, keeping the original font and wording.
    if(h>=96 && !value.includes('\n')) {
      const measure=s=>textWidth(s,size,opts.bold??true,opts.font);
      if(measure(value)>w-4) {
        let best=w-4, split=-1;
        for(const match of value.matchAll(/ /g)) {
          const width=Math.max(measure(value.slice(0,match.index)),measure(value.slice(match.index+1)));
          if(width<=best) { best=width; split=match.index; }
        }
        if(split>0) value=value.slice(0,split)+'\n'+value.slice(split+1);
      }
    }
    const lines = value.split('\n');
    if (lines.length*size*1.2>h || lines.some(row=>textWidth(row,size,opts.bold??true,opts.font)>w-4)) {
      throw new Error(`chart label does not fit: ${value}`);
    }
    label(slide,value,x,y,w,h,size,{...opts,wrap:'none'});
  }

  function frame(slide,d) {
    title(slide,d.title);
    fitted(slide,d.text,65,120,1150,80,39,center);
    if (d.note) fitted(slide,d.note,70,626,1140,36,21,{...center,...regular});
    mark(slide);
  }

  function legend(slide,names,drawSample) {
    const widths = names.map(name=>Math.ceil(textWidth(name,22,false))+58);
    const total = widths.reduce((a,b)=>a+b,0);
    if (total>1050) throw new Error('chart legend is too wide');
    let x = (1280-total)/2;
    names.forEach((name,i)=>{
      drawSample(x+19,220,i);
      fitted(slide,name,x+38,203,widths[i]-40,34,22,regular);
      x+=widths[i];
    });
  }

  function axes(slide,d,sx,sy,xticks=sx.ticks) {
    const {x,y,w,h} = plot;
    const px = value=>x+w*sx.position(value);
    const py = value=>y+h*(1-sy.position(value));
    fitted(slide,d.yLabel,x-150,237,300,30,23,{...regular,...center});
    for (const value of sy.ticks) {
      const yy = py(value);
      line(slide,x,yy,w,1,gridColor);
      fitted(slide,tickText(value),70,yy-16,x-84,32,19,{...axisText,align:'right'});
    }
    line(slide,x,y,1.5,h);
    line(slide,x,y+h,w,1.5);
    // Tick labels stay centred on their actual numeric position.
    const gaps = xticks.slice(1).map((value,i)=>px(value)-px(xticks[i]));
    const tickWidth = Math.min(135,...gaps.map(gap=>gap-4));
    for (const value of xticks) {
      const xx = px(value);
      line(slide,xx,y+h,1,6);
      fitted(slide,tickText(value),xx-tickWidth/2,y+h+8,tickWidth,29,19,{...axisText,...center});
    }
    fitted(slide,d.xLabel,x,583,w,34,23,{...regular,...center});
    return {px,py};
  }

  function marker(slide,x,y,index,size=13) {
    box(slide,x-size/2,y-size/2,size,size,palette[index],markerShapes[index],{fill:index===2?axisColor:white,width:1});
  }

  function xyChart(slide,d,connect) {
    frame(slide,d);
    legend(slide,d.datasets.map(group=>group.label),(x,y,i)=>{
      if (connect) line(slide,x-15,y-1,30,3,palette[i]);
      marker(slide,x,y,i);
    });
    const points = d.datasets.flatMap(group=>group.points);
    const sx = scale(points.map(point=>point[0]),d.xRange);
    const sy = scale(points.map(point=>point[1]),d.yRange);
    const observedTicks=[...new Set([sx.min,...points.map(point=>point[0]),sx.max])].sort((a,b)=>a-b);
    const visibleTicks=connect && observedTicks.length<=8 && observedTicks.slice(1).every((value,index)=>
      plot.w*(sx.position(value)-sx.position(observedTicks[index]))>=75) ? observedTicks : sx.ticks;
    const {px,py} = axes(slide,d,sx,sy,visibleTicks);
    const positionsByGroup=d.datasets.map(({points})=>points.map(([x,y])=>[px(x),py(y)]));
    const baseSize=connect?12:15;
    d.datasets.forEach(({points},i)=>{
      const positions=positionsByGroup[i];
      if (connect) polyline(slide,positions,palette[i],3.5);
      positions.forEach(([x,y])=>{
        const other=positionsByGroup.flatMap((group,index)=>index===i?[]:group);
        const nearest=Math.min(...other.map(([ox,oy])=>Math.hypot(ox-x,oy-y)));
        const size=nearest<5?baseSize+4-5*i:Math.min(baseSize,nearest-1);
        marker(slide,x,y,i,size);
      });
      if (connect && d.showValues) {
        const gaps=positions.slice(1).map(([x],index)=>x-positions[index][0]);
        const width=Math.min(110,...gaps.map(gap=>gap-10));
        positions.forEach(([x,y],index)=>{
          const atLeftAxis=x-plot.x<width/2;
          const below=atLeftAxis && y+37<=plot.y+plot.h;
          const labelY=below || y<plot.y+38 ? y+12 : y-35;
          const labelWidth=atLeftAxis?Math.min(width,gaps[0]/2-20):width;
          fitted(slide,tickText(points[index][1]),atLeftAxis?x+20:x-width/2,labelY,labelWidth,25,20,
            {...axisText,align:atLeftAxis?'left':'center'});
        });
      }
    });
  }

  function stacked(slide,d) {
    frame(slide,d);
    legend(slide,d.headers,(x,y,i)=>box(slide,x-12,y-10,24,20,palette[i], 'rect',{fill:axisColor,width:.5}));
    const {x,y,w,h} = {...plot,x:227.5,w:825};
    const totals = d.rows.map(row=>row.slice(1).reduce((sum,value)=>sum+value,0));
    const s = scale(totals,d.max===undefined?undefined:[0,d.max],{zero:true});
    for (const tick of s.ticks) {
      const xx = x+w*s.position(tick);
      line(slide,xx,y,1,h,gridColor);
      fitted(slide,tickText(tick),xx-62,y+h+7,124,30,19,{...axisText,...center});
    }
    line(slide,x,y,1.5,h);
    line(slide,x,y+h,w,1.5);
    const step=h/d.rows.length, barHeight=Math.min(48,step-12);
    d.rows.forEach(([name,...segments],i)=>{
      const yy=y+(i+.5)*step-barHeight/2;
      fitted(slide,name,38,yy-4,x-58,barHeight+8,23,{align:'right'});
      let position=x;
      segments.forEach((value,j)=>{
        const width=w*s.position(value);
        if (width>0) {
          box(slide,position,yy,width,barHeight,palette[j], 'rect',{fill:white,width:1});
          const caption=tickText(value);
          if (textWidth(caption,20,false,numeric)+12<=width) {
            fitted(slide,caption,position+2,yy,width-4,barHeight,20,{...axisText,...center,color:j<2?white:ink});
          }
        }
        position+=width;
      });
      if (d.showTotals) {
        fitted(slide,tickText(totals[i]),position+9,yy,1230-position-9,barHeight,20,axisText);
      }
    });
    fitted(slide,d.xLabel,x,583,w,34,23,{...regular,...center});
  }

  function histogram(slide,d) {
    frame(slide,d);
    const lower=d.bins[0][0],upper=d.bins.at(-1)[1];
    const sx = {position:value=>(value-lower)/(upper-lower)};
    const sy = scale(d.bins.map(bin=>bin[2]),d.max===undefined?undefined:[0,d.max],{zero:true,integer:true});
    const {px,py} = axes(slide,d,sx,sy,[...d.bins.map(bin=>bin[0]),upper]);
    d.bins.forEach(([lo,hi,count])=>{
      const width = px(hi)-px(lo);
      const height = py(0)-py(count);
      if (height>0) box(slide,px(lo),py(count),width,height,palette[1],'rect',{fill:white,width:1});
      if (d.showValues) {
        const inside=height>=38;
        fitted(slide,tickText(count),px(lo)+2,inside?py(count)+4:py(count)-29,width-4,26,20,
          {...axisText,...center,color:inside?white:ink});
      }
    });
  }

  function timeline(slide,d) {
    frame(slide,d);
    const step=1130/d.items.length;
    const positions=d.items.map((_,i)=>75+(i+.5)*step);
    const cy=365;
    line(slide,positions[0],cy-2,positions.at(-1)-positions[0],4,'#a3a3a3');
    d.items.forEach(([when,description],i)=>{
      const x=positions[i]-step/2;
      fitted(slide,when,x+10,252,step-20,65,28,center);
      box(slide,positions[i]-11,cy-11,22,22,palette[0],'ellipse',{fill:white,width:2});
      fitted(slide,description,x+10,401,step-20,96,27,{...center,...regular});
    });
  }

  function flow(slide,d) {
    frame(slide,d);
    const gap=62, width=(1110-gap*(d.items.length-1))/d.items.length;
    d.items.forEach((item,i)=>{
      const x=85+i*(width+gap);
      box(slide,x,307,width,116,'#e2e2e2');
      fitted(slide,item,x+10,314,width-20,102,29,center);
      if (i<d.items.length-1) triangle(slide,x+width+16,345,30,40,'right');
    });
  }

  return {
    T10:(slide,d)=>xyChart(slide,d,true),
    T11:(slide,d)=>xyChart(slide,d,false),
    T12:stacked,
    T13:histogram,
    T14:timeline,
    T15:flow,
  };
}
