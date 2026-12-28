// Build a portable, local catalogue from approved deck sources. Keep every
// credit and crop attached to its exact file. No copies or network access.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,relative,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';

export function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function catalogue(output,inputs) {
  if (!inputs.length) throw Error('Supply reviewed source JSON files');
  const sources=Object.create(null);
  const checks=Object.create(null);
  for(const input of inputs) {
    const data=JSON.parse(await readFile(input,'utf8'));
    for(const [id,row] of Object.entries(data.sources??data)) {
      if(!row.path) continue;
      const path=resolve(dirname(input),row.path);
      const image=await readFile(path);
      const digest=hash(image);
      if(data.checks && data.checks[id]?.sha256!==digest) throw Error('Changed file: '+id);
      const info=await sharp(image).metadata();
      const entry={...row,path:relative(dirname(output),path)};
      let key=id;
      if(Object.hasOwn(sources,key)) {
        const {path:original,...previous}=sources[key];
        const {path:next,...current}=entry;
        if(checks[key].sha256===digest && JSON.stringify(previous)===JSON.stringify(current)) continue;
        let suffix=2;
        while(Object.hasOwn(sources,id+'-'+suffix)) suffix++;
        key=id+'-'+suffix;
      }
      sources[key]=entry;
      checks[key]={sha256:digest,width:info.width,height:info.height,bytes:image.length};
    }
  }
  if(!Object.keys(sources).length) throw Error('No images in approved inputs');
  await writeFile(output,JSON.stringify({sources,checks},null,2)+'\n',{flag:'wx',mode:0o600});
  return {sources,checks};
}

export async function find(input,terms) {
  const data=JSON.parse(await readFile(input,'utf8'));
  const matches=[];
  for(const [id,row] of Object.entries(data.sources??data)) {
    const text=[id,row.title,row.creator,row.url,...(row.tags??[])].join(' ').toLowerCase();
    if(!terms.every(t=>text.includes(t.toLowerCase()))) continue;
    const bytes=await readFile(resolve(dirname(input),row.path));
    if(data.checks && data.checks[id]?.sha256!==hash(bytes)) throw Error('Changed file: '+id);
    matches.push({id,title:row.title,license:row.license,creator:row.creator,url:row.url,
      width:data.checks?.[id]?.width,height:data.checks?.[id]?.height,bytes:bytes.length});
  }
  return matches;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [cmd,file,...args]=process.argv.slice(2);
  if(cmd==='build' && file) console.log(Object.keys((await catalogue(file,args)).sources).length);
  else if(cmd==='find' && file) console.log(JSON.stringify(await find(file,args)));
  else throw Error('build NEW.json SOURCE.json [...] or find CATALOGUE.json [words...]');
}
