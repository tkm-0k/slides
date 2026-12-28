import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {wrapJapanese,tableGeometry,cropBounds,useCatalogue,resolveRow} from './workflow.mjs';
import {expandDeck} from './render.mjs';
import {reviewLayoutSequence} from './validate-deck.mjs';

const file=name=>fileURLToPath(new URL(name,import.meta.url));
const run=(args,deck)=>execFileSync(process.execPath,[file('render.mjs'),...args],{
  input:deck?JSON.stringify(deck):undefined,encoding:'utf8',cwd:tmpdir(),stdio:'pipe',
});
async function scratch(t) {
  const root=await mkdtemp(join(tmpdir(),'slides-workflow-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
test('Japanese copy is preserved and wraps at punctuation; table width follows content',()=>{
  const s='4週目に24人以上が提出したら、継続を検討する';
  const text=wrapJapanese(s,17,x=>x.length);
  assert.equal(text,s.replace('、','、\n'));
  assert.equal(wrapJapanese(text,8,x=>x.length),text);
  const g=tableGeometry([['a','b','long analysis'],['1','2','3']],t=>t.length*35);
  assert.ok(g.cols[2]>g.cols[1]);
  assert.ok(Math.abs(g.cols.reduce((a,b)=>a+b)-g.width)<.001);
});
test('automatic composition respects intent and fixed layouts',()=>{
  const auto=(title,items)=>resolveRow(['auto',title,'要点',items])[0];
  assert.equal(auto('流れ',['仮説','検証']),'T15');
  assert.equal(auto('変化',[['4月','開校'],['6月','発表']]),'T14');
  assert.equal(auto('売上',[['A',5],['B',7]]),'T08');
  assert.equal(auto('比較',[['朝','晴れ'],['夜','曇り']]),'T06');
  assert.equal(expandDeck([['contrast',['前','後']]]).slides[0].layout,'U06');
  assert.equal(resolveRow(['T04','流れ','結論',['A','B']])[0],'T04');
  assert.match(reviewLayoutSequence(Array.from({length:3},()=>({layout:'T01',photo:'x'}))).join(' '),/three times.*T02/);
});
test('focal crop stays inside the source and repeated previews require explicit acknowledgement',async t=>{
  assert.deepEqual(cropBounds(1,2,[1,.5]),{left:.5,right:0,top:0,bottom:0});
  assert.equal(cropBounds(1,2).left,.25);
  assert.throws(()=>cropBounds(1,2,[2,0]),/Invalid/);
  const root=await scratch(t),dir=join(root,'deck');
  const catalogue=join(root,'photos.json');
  await writeFile(catalogue,JSON.stringify({x:{path:file('../gallery/source/assets/pool.jpg'),title:'Photo',creator:'Author',focal:[.2,.5]},unused:{path:'missing'}}));
  const raw=[['C02','表紙','x','dark'],['U01','本文'],['O01','出典']];
  const first=run(['--quick',dir,'--catalogue',catalogue],raw);
  assert.match(first,/REVIEW s01/);
  assert.match(run(['--finish',dir]),/REVIEW s01/);
  const path=join(dir,'source/deck.json');
  const deck=JSON.parse(await readFile(path,'utf8'));
  assert.deepEqual(Object.keys(deck.sources),['x']);
  deck.slides[1].text='本文の修正';
  await writeFile(path,JSON.stringify(deck));
  const out=run(['--finish',dir,'--reviewed','s01,s03']);
  assert.match(out,/UNCHANGED s01/);
  assert.match(out,/UNCHANGED s03/);
  deck.sources.x.focal='attention';
  await writeFile(path,JSON.stringify(deck));
  assert.match(run(['--finish',dir,'--reviewed','s01,s03']),/REVIEW s01/);
  await assert.rejects(useCatalogue({slides:[{photo:'unknown'}]},catalogue),/Unknown/);
});
test('redesign retains an intermediate linked sources page; compare detects page-wise changes',async t=>{
  const root=await scratch(t),dir=join(root,'redesign'),other=join(root,'changed');
  const s={preserveOrder:true,sources:{r:{url:'https://example.com/data',title:'Data'}},
    slides:[['C01','Report 2024'],['O01','Sources',['r']],['U01','Thank you']]};
  const original=join(dir,'deck.pptx');
  run(['--quick',dir],s);
  const inspect=(...args)=>execFileSync('python3',[file('compare-pptx.py'),...args],{encoding:'utf8'});
  const rows=inspect(original).trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(rows[1].urls,['https://example.com/data']);
  assert.deepEqual(rows[0].numbers,['2024']);
  s.slides[0][1]='Report 2025';
  s.sources.r.url='https://example.com/revised';
  delete s.preserveOrder;
  const changes=run(['--quick',other,'--original',original],s);
  assert.match(changes,/Page 1: missing numbers.*2024/);
  assert.match(changes,/Page 2: missing urls/);
  assert.throws(()=>inspect(original,join(other,'deck.pptx'),'--strict'));
});

import {photoCopy,defaultRow} from './workflow.mjs';
test('long photo headings preserve every character and existing sub',()=>{
 const copy='水面の光を見る。海では遠くの人の小ささから水の広がりが見えてくる。';
 const [h,b]=photoCopy(copy,'補足',(s,n)=>s.length*n);
 assert.equal(h,'水面の光を見る。');
 assert.equal((h+b).replaceAll('\n',''),copy+'補足');
});
test('ordinary content infers layout and keeps source references',()=>{
 const rows=expandDeck(['問い',['手順','まとめ',['記録','確認']],{title:'比較',items:[['赤',3],['青',5]],text:'差',sourceIds:['a']},{title:'海',text:'光',photo:'a'}]).slides;
 assert.deepEqual(rows.map(x=>x.layout),['U01','T15','T08','T01']);
 assert.deepEqual(rows[2].sourceIds,['a']);
});
test('explicit layout and compact items',()=>{
 assert.deepEqual(defaultRow(['U06','前','後']),['U06',['前','後']]);
 assert.deepEqual(defaultRow(['T04','手順','結果','一','二']),['T04','手順','結果',['一','二']]);
});
import {photoFocus} from './render.mjs';
import sharp from 'sharp';
test('default crop finds an off-centre region and honours manual crops',async()=>{
 const blob=await sharp(Buffer.from('<svg width="1200" height="600"><rect width="1200" height="600" fill="gray"/><circle cx="270" cy="280" r="75" fill="red"/></svg>')).jpeg().toBuffer();
 const [x,y]=await photoFocus(blob);
 assert.ok(x<.4&&x>.05&&y>.2&&y<.75,[x,y].join(','));
 assert.deepEqual(await photoFocus(blob,'center'),[.5,.5]);
 assert.deepEqual(await photoFocus(blob,[.8,.3]),[.8,.3]);
});
test('short Japanese statements and photo captions keep their fields',()=>{
  const slides=expandDeck([['一言'],['問い','なぜだろう？'],['T02','二つ',['a','b'],['左','右'],'比較','説明1','説明2']]).slides;
  assert.equal(slides[0].text,'一言');
  assert.equal(slides[1].lead,'問い');
  assert.equal(slides[1].text,'なぜだろう？');
  assert.deepEqual(slides[2].details,['説明1','説明2']);
});
test('centre default passes the packaged file check and long statements fit',async t=>{
 const dir=join(await scratch(t),'checked');
 const sources=Object.fromEntries(Array.from({length:10},(_,i)=>['x'+i,{title:'出典 '+i,url:'https://example.org/'+i}]));
 const slides=[['授業に出た日','呼吸器を使わず、息を止めて水に潜る活動。競技としても、水中世界を楽しむ手段としても親しまれている。'],['O01','文献',Object.keys(sources)]];
 assert.match(run(['--quick',dir],{focal:'center',slides,sources}),/SAVED/);
});

test('balance preserves fixed pages, explicit designs, references and text order',()=>{
  const row={layout:'T04',title:'テーマ',items:['事実','理由'],text:'結論',sourceIds:['ref']};
  const rows=[row,{...row,fixed:true},row,row,row,row,row];
  assert.ok(expandDeck(rows).slides.every(s=>s.layout==='T04'));
  const result=expandDeck(rows,{autoLayout:true});
  assert.equal(result.slides[1].layout,'T04');
  assert.ok(result.slides.some(s=>s.mode==='prose'));
  assert.deepEqual(expandDeck(result),result);
  for(const s of result.slides){
    assert.deepEqual(s.sourceIds,['ref']);
    assert.deepEqual([s.title??s.lead,...(s.items??s.paragraphs),s.text],['テーマ','事実','理由','結論']);
  }
  assert.ok(!reviewLayoutSequence(result.slides).some(s=>s.includes('repeat the list-led')));
  assert.equal(rows[1].fixed,true);
});
test('implicit and protected rows, short statements, oversized text and explicit styling',()=>{
  const a=['テーマ',['一','二']];
  assert.equal(expandDeck([a,a,a]).slides[1].mode,'prose');
  assert.equal(expandDeck(['問い','転機','結論']).slides[1].layout,'D03');
  for(const row of [{layout:'T03',title:'題',items:['あ'.repeat(55)]},{layout:'T03',mode:'number',title:'題',items:['一','二']},{layout:'T03',fixed:true,title:'題',items:['一','二']}]){
    assert.ok(expandDeck([row,row,row],{autoLayout:true}).slides.every(s=>s.layout==='T03'));
  }
});
test('quick to finish retains adjusted layouts and text',async t=>{
 const dir=join(await scratch(t),'deck');
 const row=['T04','テーマ','主張',['根拠A','根拠B','根拠C']];
 run(['--quick',dir,'--auto-layout'],[row,row,row]);
 const recipe=join(dir,'source/deck.json');
 const raw=await readFile(recipe,'utf8');
 assert.equal(JSON.parse(raw).slides[1].mode,'prose');
 run(['--finish',dir]);
 assert.equal(await readFile(recipe,'utf8'),raw);
});
test('compact English statements preserve fields and invalid layout codes remain errors',()=>{
  const deck=expandDeck([['Observation'],['Today','We saw three dolphins.']]);
  assert.equal(deck.slides[0].text,'Observation');
  assert.equal(deck.slides[1].lead,'Today');
  assert.equal(deck.slides[1].text,'We saw three dolphins.');
  assert.throws(()=>expandDeck([['T99','x'],['C00','y']]),/Row 1: unknown layout T99\nRow 2: unknown layout C00/);
});
test('unselected photo paths are not read, selected missing photos still fail',async t=>{
  const root=await scratch(t);
  const sources={extra:{title:'Unused',path:join(root,'missing.jpg')}};
  assert.match(run(['--quick',join(root,'plain')],{sources,slides:['One finding']}),/SAVED/);
  assert.throws(()=>run(['--quick',join(root,'photo')],{sources,slides:[['C02','Cover','extra','dark']]}),/ENOENT/);
});

test('finish guards approved fields and strict originals before replacing a delivery',async t=>{
  const root=await scratch(t),dir=join(root,'deck');
  const baseline=join(root,'approved.json'),original=join(root,'original.pptx');
  const input=join(dir,'source/deck.json'),output=join(dir,'deck.pptx');
  assert.match(run(['--fields']),/^BREAKDOWN title unit period headers matrix insight$/m);
  run(['--quick',dir],[['C01','Change 10%']]);
  const previous=await readFile(output);
  await writeFile(original,previous);
  await writeFile(baseline,JSON.stringify({s01:{text:'Change 10%'}}));
  run(['--finish',dir,'--protect-copy',baseline,'--strict-original','--original',original]);
  const saved=await readFile(output);
  const source=JSON.parse(await readFile(input,'utf8'));
  source.slides[0].text='Change -10';
  await writeFile(input,JSON.stringify(source));
  const fails=(args,pattern)=>assert.throws(()=>run(['--finish',dir,...args]),error=>{
    assert.doesNotMatch(error.stdout,/^SAVED /m);
    assert.match(error.stderr,pattern);
    return true;
  });
  fails(['--protect-copy',baseline],/Protected copy differs: s01\.text/);
  fails(['--strict-original','--original',original],/COMPARE Page 1: missing numbers.*10%/);
  assert.deepEqual(await readFile(output),saved);
  const result=run(['--finish',dir,'--original',original]);
  assert.match(result,/COMPARE Page 1: added numbers.*-10/);
});

test('finish requires a written recipe and lists pending preview files',async t=>{
  const root=await scratch(t),dir=join(root,'deck');
  const initial=run(['--quick',dir],[['T06','Plans',['Fee'],[['Basic','£5']]]]);
  assert.match(initial,/Unconfirmed image: .*review\/s01\.png/);
  assert.match(initial,/Regeneration script: [^\n]+\nSAVED /);
  const recipe=join(dir,'source/regenerate.sh'),output=join(dir,'deck.pptx');
  const before=await readFile(output);
  await rm(recipe);
  await mkdir(recipe);
  assert.throws(()=>run(['--finish',dir]),error=>{
    assert.doesNotMatch(error.stdout,/^SAVED /m);
    assert.match(error.stderr,/EISDIR/);
    return true;
  });
  assert.deepEqual(await readFile(output),before);
});
