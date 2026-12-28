import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {catalogue,find} from './photo-library.mjs';
import {useCatalogue} from './workflow.mjs';

test('catalogue retains credits, focal point, and rejects changed media',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'slide-catalogue-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'photo.jpg'),src=join(dir,'in.json'),out=join(dir,'out.json');
  await copyFile(new URL('../gallery/source/assets/pool.jpg',import.meta.url),file);
  const row={title:'Pool',path:'photo.jpg',creator:'Photographer',license:'Test',focal:[.2,.7]};
  await writeFile(src,JSON.stringify({sources:{sea:row}}));
  const c=await catalogue(out,[src,src]);
  assert.deepEqual(Object.keys(c.sources),['sea']);
  assert.ok(c.checks.sea.width>0);
  assert.equal((await find(out,['pool'])).length,1);
  const d=()=>({slides:[{photo:'sea'}]});
  const deck=await useCatalogue(d(),out);
  assert.deepEqual(deck.sources.sea,{...row,path:file});
  await assert.rejects(catalogue(out,[src]),/EEXIST/);
  await writeFile(file,'changed');
  await assert.rejects(useCatalogue(d(),out),/Changed/);
});
