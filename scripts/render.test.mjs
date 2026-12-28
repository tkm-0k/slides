import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkFigures,chartSummary,expandDeck,renderDeck} from './render.mjs';
import {createOfficeKitRenderer} from './office-kit-renderer.mjs';
import {source} from '../gallery/source/samples.mjs';
import {validateDeck,reviewLayoutSequence} from './validate-deck.mjs';

test('gallery examples validate and the editable gallery matches their count',()=>{
  validateDeck(source);
  assert.ok(!reviewLayoutSequence(source.slides).some(warning=>warning.includes('active contents item differs')));
  execFileSync('python3',[fileURLToPath(new URL('./check-pptx.py',import.meta.url)),
    fileURLToPath(new URL('../gallery/gallery.pptx',import.meta.url)),'--slides',String(source.slides.length)]);
});

test('text audit reports actual overflow in a fixed title box',async()=>{
  const warnings=[];
  await renderDeck({slides:[{id:'overflow',layout:'C01',text:'A very long title '.repeat(20)}]},
    {onLayoutWarning:message=>warnings.push(message)});
  assert.ok(warnings.some(message=>message.includes('overflow')&&message.includes('Slide overflow')),warnings.join('\n'));
});

test('cached previews reproduce identical images and invalidate changed copy',async()=>{
  const previews=await mkdtemp(join(tmpdir(),'slide-preview-test-'));
  try {
    const stats=[];
    const options={previews,reusePreviews:true,onPreviewStats:result=>stats.push(result)};
    const deck={slides:[{id:'cover',layout:'C01',text:'Freediving'},
      {id:'next',layout:'U01',text:'フリーダイビング'}]};
    await renderDeck(deck,options);
    const previous=await readFile(join(previews,'cover.png'));
    await renderDeck(deck,options);
    assert.deepEqual(stats.at(-1),{rendered:0,reused:2});
    assert.deepEqual(await readFile(join(previews,'cover.png')),previous);
    const changed={slides:[{...deck.slides[0],text:'A view beneath the surface'},deck.slides[1]]};
    await renderDeck(changed,options);
    assert.deepEqual(stats.at(-1),{rendered:1,reused:1});
    assert.notDeepEqual(await readFile(join(previews,'cover.png')),previous);
  } finally { await rm(previews,{recursive:true,force:true}); }
});

// Compare the fast preview path with the system-font reference on supported and fallback scripts.
test('explicit font previews preserve English, Japanese and missing-glyph fallback',async()=>{
  const macAssets='/System/Library/AssetsV2/com_apple_MobileAsset_Font8';
  const fonts=(await readdir(macAssets,{recursive:true}).catch(()=>[]))
    .filter(path=>/\/YuGothic-(Medium|Bold)\.otf$/.test(path)).map(path=>join(macAssets,path));
  const renderer=createOfficeKitRenderer({width:1280,height:720,fonts});
  for (const value of ['Freediving','日本語の表示','训练时间']) {
    const slide=renderer.addSlide();
    renderer.setBackground(slide,'#ffffff');
    renderer.addText(slide,{value,position:{left:120,top:100,width:1040,height:250},
      style:{typeface:'Yu Gothic',fontSize:88,bold:true,alignment:'center',color:'#333333'}});
    assert.deepEqual(await renderer.preview(slide),await renderer.preview(slide,{forceSystemFonts:true}));
  }
});

test('the generated recipe reruns a delivery from another working directory',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'slide-recipe-test-'));
  try {
    const sourceDir=join(folder,'source');
    await mkdir(sourceDir);
    const input=join(sourceDir,"deck's brief.json");
    const output=join(folder,'final deck.pptx');
    const recipe=join(sourceDir,'regenerate.sh');
    await writeFile(input,JSON.stringify({slides:[{id:'cover',layout:'C01',text:'Freediving'}]}));
    const skillDir=fileURLToPath(new URL('../',import.meta.url));
    execFileSync('node',[join(skillDir,'scripts','render.mjs'),input,output,'--recipe',recipe]);
    await rm(output);
    const result=execFileSync('sh',[recipe,skillDir],{cwd:tmpdir(),encoding:'utf8'});
    assert.match(result,/PASS .*1 slide/);
    assert.ok((await readFile(output)).length>0);
  } finally {await rm(folder,{recursive:true,force:true});}
});

test('warns when a highlighted contents item points to a different known chapter',()=>{
  const slides=[{id:'contents',layout:'D01',items:['Ocean','Pool'],active:1},
    {id:'chapter',layout:'D03',text:'Ocean'}];
  assert.ok(reviewLayoutSequence(slides).some(warning=>warning.includes('active contents item differs')));
  slides[0].active=0;
  assert.ok(!reviewLayoutSequence(slides).some(warning=>warning.includes('active contents item differs')));
});

test('copy review identifies on-slide credits, em dashes and date lists using a ranking',()=>{
  const sources={pool:{creator:'Jean-Marc Kuffer (jayhem)'}};
  const slides=[{id:'photo',layout:'T02',photos:['pool'],details:['Illustrative photo • Jean-Marc Kuffer'],text:'A phrase — another phrase'},
    {id:'dates',layout:'T05',entries:[['1 February','Approval'],['5 March','Setup']]},
    {id:'refs',layout:'O01',title:'Sources — credits'}];
  const warnings=reviewLayoutSequence(slides,sources);
  assert.ok(warnings.some(w=>w.includes('photo credits')));
  assert.ok(warnings.some(w=>w.includes('em dash')));
  assert.ok(warnings.some(w=>w.includes('T14')));
  assert.ok(!warnings.some(w=>w.includes('Slide refs')));
});

test('unsupported chart modes cannot silently render as horizontal bars',()=>{
  for(const mode of ['stacked','line','histogram']) {
    assert.throws(()=>validateDeck({slides:[{id:'bad',layout:'T08',title:'Chart',text:'Chart',mode,series:[['A',2]]}],sources:{}}),/T08 supports/);
  }
});

test('photo credit captions require an explicit exception',()=>{
  const sources={pool:{path:'pool.jpg'}};
  const slide={id:'photos',layout:'T02',title:'The pool',photos:['pool','pool'],items:['One','Two'],details:['Photo credit: A','Photo: B']};
  assert.throws(()=>validateDeck({slides:[slide],sources}),/final O01 Sources/);
  assert.doesNotThrow(()=>validateDeck({slides:[{...slide,creditsOnSlide:true}],sources}));
});

test('ranking text uses uniform role sizes and single-column tables have no raised outline',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'slide-copy-layout-'));
  try {
    const output=join(folder,'test.pptx');
    await renderDeck({slides:[
      {id:'dates',layout:'T05',title:'Milestones',entries:[['1 February 2027','Board approval'],['10 February','Print order'],['24 February','Volunteers briefed'],['5 March','Exhibition setup'],['6–7 March','Event']]},
      {id:'single',layout:'T06',title:'Budget',note:'Total • planning',headers:['Budget'],rows:[['Venue','£500']]},
      {id:'compare',layout:'T06',title:'Budget',note:'Total • planning',headers:['2025','2026'],rows:[['Venue','£400','£500']]},
    ]},{output});
    const inspect=`
import json,sys,zipfile,xml.etree.ElementTree as E
ns={'p':'http://schemas.openxmlformats.org/presentationml/2006/main','a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
with zipfile.ZipFile(sys.argv[1]) as z:
    slides=[E.fromstring(z.read(f'ppt/slides/slide{i}.xml')) for i in range(1,4)]
    texts={r.find('a:t',ns).text:r.find('a:rPr',ns).get('sz') for r in slides[0].findall('.//a:r',ns) if r.find('a:t',ns) is not None}
    assert len({texts[t] for t in ['1 February 2027','10 February','24 February','5 March','6–7 March']})==1
    assert len({texts[t] for t in ['Board approval','Print order','Volunteers briefed','Exhibition setup','Event']})==1
    assert any(t.text=='Total · planning' for t in slides[1].findall('.//a:t',ns))
    assert len(slides[2].findall('.//p:sp',ns))==len(slides[1].findall('.//p:sp',ns)), 'No extra shapes for the raised header or focus outline'
    single=slides[1].find('.//a:tbl',ns)
    compare=slides[2].find('.//a:tbl',ns)
    assert len(single.findall('a:tr',ns))==2
    rows=compare.findall('a:tr',ns)
    assert len(rows)==3
    anchor=rows[0].findall('a:tc',ns)[2]
    covered=rows[1].findall('a:tc',ns)[2]
    assert anchor.get('rowSpan')=='2' and covered.get('vMerge')=='1'
    assert ''.join(t.text or '' for t in anchor.findall('.//a:t',ns))=='2026'
    assert not covered.findall('.//a:t',ns)
    assert anchor.find('a:tcPr/a:lnB',ns).get('w')=='0'
    assert covered.find('a:tcPr/a:lnT',ns).get('w')=='0'
    assert rows[0].get('h')=='190500'
`;
    execFileSync('python3',['-c',inspect,output]);
  } finally {await rm(folder,{recursive:true,force:true});}
});

const cli=fileURLToPath(new URL('./render.mjs',import.meta.url));
const checker=fileURLToPath(new URL('./check-pptx.py',import.meta.url));
const runChecked=(input,output,...flags)=>execFileSync(process.execPath,[cli,input,output,'--check',...flags],
  {encoding:'utf8',stdio:'pipe'});

test('checked export blocks loss, overflow and collisions without replacing a delivery',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'slides-guard-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const input=join(folder,'deck.json'),output=join(folder,'deck.pptx');
  const cover={id:'start',layout:'C01',text:'Ocean'};
  await writeFile(output,'original');
  for(const [change,pattern] of [
    [{caption:'lost'},/unsupported field caption/],
    [{text:'見出し'.repeat(60)},/overflow/],
    [{text:'A long title '.repeat(40)},/overflow/],
    [{subtitle:'Ocean',calibration:{subtitleGap:-80}},/overlapping text/],
  ]) {
    await writeFile(input,JSON.stringify({slides:[{...cover,...change}]}));
    assert.throws(()=>runChecked(input,output),pattern);
    assert.equal(await readFile(output,'utf8'),'original');
  }
  assert.deepEqual((await readdir(folder)).sort(),['deck.json','deck.pptx']);
});

test('checked gallery exports only flagged previews and verifies saved copy and theme',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'slides-gallery-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const input=join(folder,'gallery.json'),output=join(folder,'deck.pptx'),review=join(folder,'review');
  const deck=structuredClone(source); deck.language='ja';
  for(const item of Object.values(deck.sources)) {
    if(item.path) item.path=fileURLToPath(new URL('../gallery/source/'+item.path,import.meta.url));
  }
  await writeFile(input,JSON.stringify(deck));
  const log=runChecked(input,output,'--review-dir',review);
  const flagged=Array.from(log.matchAll(/^REVIEW ([\w-]+):/gm),m=>m[1]+'.png');
  assert.ok(flagged.includes('T01.png') && flagged.includes('O01.png'));
  assert.ok(!flagged.includes('C01.png'));
  assert.deepEqual((await readdir(review)).sort(),flagged.sort());
  const broken=join(folder,'broken.pptx');
  execFileSync('python3',['-c',`
from zipfile import ZipFile
import sys
with ZipFile(sys.argv[1]) as src, ZipFile(sys.argv[2],'w') as dst:
    for name in src.namelist():
        data=src.read(name)
        if name=='ppt/slides/slide1.xml':
            data=data.replace(b'Yu Gothic',b'Bad Font').replace(b'333333',b'ff00ff').replace('フリーダイビング'.encode(),b'')
        dst.writestr(name,data)
`,output,broken]);
  assert.throws(()=>execFileSync('python3',[checker,broken,'--source',input,'--digest','invalid'],{stdio:'pipe'}),error=>{
    for(const message of ['missing text','unexpected font','unexpected colour','Saved text differs'])
      assert.match(error.stderr.toString(),new RegExp(message));
    return true;
  });
});

test('all failing slides are reported together for a single revision',()=>{
  assert.throws(()=>validateDeck({sources:{},slides:[
    {id:'one',layout:'T13'}, {id:'two',layout:'O01',items:['unknown']},
  ]}),/Slide one.*\nSlide two/);
});

test('compact input expands chart coordinates without altering full gallery objects',()=>{
  assert.deepEqual(expandDeck(source),source);
  const {slides}=expandDeck([
    ['T10','Loans','Twice as many','Month','Trips',[10,20]],
    ['T13','Length','Short trips','Hours','Count',[0,2,[10,7,3]]],
    ['C01','自転車',null,'2026-12-24'],
  ]);
  assert.deepEqual(slides[0].datasets,[{label:'Trips',points:[[1,10],[2,20]]}]);
  assert.deepEqual(slides[1].bins,[[0,2,10],[2,4,7],[4,6,3]]);
  assert.deepEqual(slides[2],{id:'s03',layout:'C01',text:'自転車',date:'2026-12-24'});
  assert.throws(()=>expandDeck([['D03','A','dark','lost']]),/expected D03/);
  assert.throws(()=>expandDeck([['toString','A']]),/unknown layout/);
});

test('quick export retains failed source, protects existing work and supports checked retries',async t=>{
  const root=await mkdtemp(join(tmpdir(),'quick-slides-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'new deck');
  const quick=rows=>execFileSync(process.execPath,[cli,'--quick',dir],{input:JSON.stringify(rows),encoding:'utf8',stdio:'pipe'});
  assert.throws(()=>quick([['C01','Long title '.repeat(40)]]),/overflow/);
  const input=join(dir,'source','deck.json');
  const saved=JSON.parse(await readFile(input,'utf8'));
  assert.equal(saved.slides[0].id,'s01');
  assert.throws(()=>quick([['C01','Replace']]),/EEXIST/);
  saved.slides[0].text='Night trains';
  await writeFile(input,JSON.stringify(saved));
  const log=execFileSync(process.execPath,[cli,'--finish',dir],{encoding:'utf8'});
  assert.match(log,/PASS deck.pptx/);
  assert.match(log,/s01 C01 .*Night trains/);
  assert.ok((await readFile(join(dir,'source','regenerate.sh'),'utf8')).includes('--check'));
});

test('short histograms infer only the count axis and preserve the note',()=>{
  const {slides}=expandDeck([['T13','時間','短時間が多い','時間',[0,1,[6,3,1]],'仮のデータ']]);
  assert.equal(slides[0].yLabel,'件数');
  assert.equal(slides[0].note,'仮のデータ');
  assert.deepEqual(slides[0].bins,[[0,1,6],[1,2,3],[2,3,1]]);
});

test('first export preserves long labels, a full week and corner headings',async t=>{
  const root=await mkdtemp(join(tmpdir(),'slides-first-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'deck');
  const week=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,i)=>[day,i+1]);
  const rows=[
    ['T08','Purpose','Work leads',[['Commute',45],['Leisure',30],['Errands',25]],'pie'],
    ['T09','Week','Sunday leads',week,'Rides'],
    ['T14','Rollout','Three hubs',[['Spring','Open one staffed hub'],['Summer','Add school hub'],['Autumn','Open market hub'],['Winter','Review service']]],
    ['T15','Borrow','Next steps',['Add weekend capacity','Extend evening returns','Track repair turnaround']],
    ['T06','Plans','Annual fees',[['Plan','Fee','Days'],['Basic','£20',3],['Plus','£35',7]]],
  ];
  const log=execFileSync(process.execPath,[cli,'--quick',dir],{input:JSON.stringify(rows),encoding:'utf8',stdio:'pipe'});
  assert.match(log,/PASS deck.pptx: 5 slides/);
  assert.match(log,/REVIEW s05/);
  const {slides}=JSON.parse(await readFile(join(dir,'source','deck.json'),'utf8'));
  assert.deepEqual(slides[1].series,week);
  assert.equal(slides[4].rowHeader,'Plan');
  assert.deepEqual(slides[4].headers,['Fee','Days']);
  assert.equal(slides[4].note,'Annual fees');
  assert.throws(()=>validateDeck({slides:[{...slides[1],series:[...week,['Extra',8]]}],sources:{}}),/1–7/);
  await assert.rejects(renderDeck({slides:[{...slides[0],series:[['Extremely long category name '.repeat(6),1]]}]}),/Pie labels too wide/);
});

test('chart arithmetic is reported without changing inputs or inventing growth from zero',()=>{
  const {slides}=expandDeck([
    ['T10','Trend','Up','Month','Loans',[500,600,900]],
    ['T10','Launch','First loans','Month','Loans',[0,20]],
    ['T12','Mix','Trips','Trips',['City','Cargo'],[['North',4,3],['South',2,1]]],
    ['T13','Time','Most under two hours','Hours',[0,1,[5,4,1]]],
  ]);
  const before=structuredClone(slides);
  assert.deepEqual(slides.map(chartSummary),['Loans 500 → 900 (80%), sum 2000','Loans 0 → 20, sum 20','sum 10, rows 7/3, City 6, Cargo 4','Count sum 10 · Peak interval 0–1 · 50% of observations']);
  assert.deepEqual(slides,before);
});

test('a two-line closing statement keeps its full text and is flagged for review',async t=>{
  const root=await mkdtemp(join(tmpdir(),'slides-close-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const copy='Make borrowing a bicycle easy for everyone';
  const dir=join(root,'deck');
  const result=execFileSync(process.execPath,[cli,'--quick',dir],{encoding:'utf8',input:JSON.stringify([['U01',copy,'Our goal']])});
  assert.match(result,/REVIEW s01: wrapping/);
  assert.equal(JSON.parse(await readFile(join(dir,'source','deck.json'),'utf8')).slides[0].text,copy);
});

test('histogram captions distinguish plurality, ties, zero and explicit wording',()=>{
  const caption=(counts,text=null,title='Duration')=>expandDeck([['T13',title,text,'Hours',[0,1,counts]]]).slides[0].text;
  assert.equal(caption([30,80,50,25,15]),'Peak interval 1–2 · 40% of observations');
  assert.equal(caption([4,4,2]),'2 intervals share the peak at 40% each');
  assert.equal(caption([0,0,0]),'No observations');
  assert.equal(caption([1,3,1],null,'時間'),'最多の区間は1–2（全体の60%）');
  assert.equal(caption([1,2,3],'Approved wording'),'Approved wording');
});

test('quick accepts an empty folder and catches a quarter label on a quantity axis',async t=>{
  const root=await mkdtemp(join(tmpdir(),'slides-ready-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const quick=unit=>execFileSync(process.execPath,[cli,'--quick',root],{encoding:'utf8',stdio:'pipe',
    input:JSON.stringify([['T12','By quarter','City leads',unit,['City','Cargo'],[['Q1',70,30],['Q2',80,40]]]])});
  assert.throws(()=>quick('Quarter'),/measured quantity/);
  assert.throws(()=>quick('Loans'),/EEXIST/);
  const path=join(root,'source','deck.json');
  const deck=JSON.parse(await readFile(path,'utf8'));
  deck.slides[0].xLabel='Loans';
  await writeFile(path,JSON.stringify(deck));
  assert.match(execFileSync(process.execPath,[cli,'--finish',root],{encoding:'utf8'}),/PASS/);
});

test('a single count matrix supplies totals, trend, pie and stacked rows',()=>{
  const row=['BREAKDOWN','Year','Trips','Quarter',['A','B'],[[4,6],[3,17]],'Growing'];
  const slides=expandDeck([row]).slides;
  assert.equal(slides[0].value,'30');
  assert.deepEqual(slides[1].datasets[0].points,[[1,10],[2,20]]);
  assert.deepEqual(slides[2].series,[['A',7],['B',23]]);
  assert.deepEqual(slides[3].rows,[['Q1',4,6],['Q2',3,17]]);
  assert.throws(()=>expandDeck([[...row,'ignored']]),/BREAKDOWN/);
  row[5][0][0]=-1;
  assert.throws(()=>expandDeck([row]),/BREAKDOWN/);
});

test('checked outputs reject unsupported claims and conflicting periods',()=>{
  const {slides}=expandDeck([
    ['T10','Trend','Usage climbed 75%','Month','Loans',[8,9,11,12,13,14,15]],
    ['T12','Year','A leads','Loans',['A','B'],[['Q1',70,30]]],
    ['T12','Season','Spring edges ahead','Loans',['A','B'],[['Spring',92,38],['Summer',88,42]]],
    ['T13','Duration','Days','Loans',[0,1,[2,4,1]]],
    ['T07','Impact','Every £1 supports 3 rides','rides per £1','Estimate'],
  ]);
  for(const pattern of [/87.5%/,/monthly sum 28/,/no unique lead/,/duration unit/,/short figure/])
    assert.throws(()=>checkFigures(slides),pattern);
  slides[0].text='Usage climbed 87.5%';
  slides[1].note='A separate sample';
  assert.doesNotThrow(()=>checkFigures(slides.slice(0,2)));
});

test('the requested count survives a failed quick export and checked retry',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'count-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const input=JSON.stringify([['C01','Test'],['U01','Remove this']]);
  assert.throws(()=>execFileSync(process.execPath,[cli,'--quick',dir,'--count','1'],{input,stdio:'pipe'}),/Expected 1 slides, found 2/);
  const path=join(dir,'source','deck.json');
  const deck=JSON.parse(await readFile(path,'utf8'));
  assert.equal(deck.expectedSlides,1);
  assert.deepEqual(await readdir(dir),['source']);
  deck.slides.pop();
  await writeFile(path,JSON.stringify(deck));
  assert.match(execFileSync(process.execPath,[cli,'--finish',dir],{encoding:'utf8'}),/SAVED .*deck.pptx/);
});

test('short trends retain both labels and check quarter totals and duration claims',()=>{
  const {slides}=expandDeck([
    ['T10','Trend','Loans','Quarter',[100,200],'Year one'],
    ['T12','Use','Mixed','Loans',['A','B'],[['Q1',70,20]]],
    ['T13','Most trips fit within an hour','','Hours',[0,1,[8,18,32,26,12,4]]],
    ['T05','Rank','Votes','[["A",4],["B",2]]'],
  ]);
  assert.equal(slides[0].xLabel,'Quarter');
  assert.equal(slides[0].yLabel,'Loans');
  assert.equal(slides[0].note,'Year one');
  assert.equal(slides[0].text,'Loans · 100 → 200');
  assert.deepEqual(slides[3].entries,[['A',4],['B',2]]);
  assert.throws(()=>checkFigures(slides),/quarterly total 100/);
  assert.throws(()=>checkFigures(slides),/cannot contain a majority/);
  slides[1].rows[0][2]=30;
  slides[2].title='Duration';
  assert.doesNotThrow(()=>checkFigures(slides));
});

test('a custom theme keeps text editable and logo data inside the package',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'slides-theme-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const output=join(folder,'deck.pptx'),input=join(folder,'demo.json');
  const deck={theme:{ink:'#143f57',font:'Arial',logo:fileURLToPath(new URL('../assets/check-open.svg',import.meta.url))},
    slides:[{id:'first',layout:'C01',text:'New routes'}]};
  await writeFile(input,JSON.stringify(deck));
  runChecked(input,output);
  const xml=execFileSync('python3',['-c','import sys,zipfile;print(zipfile.ZipFile(sys.argv[1]).read("ppt/slides/slide1.xml").decode())',output]).toString();
  assert.match(xml,/143f57/i);
  assert.match(xml,/New routes/);
  assert.match(xml,/p:pic/);
  await assert.rejects(renderDeck({...deck,branding:'Name'}),/logo/);
});
