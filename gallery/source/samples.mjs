import { readFile } from 'node:fs/promises';

const {cover,groups,...metadata} = JSON.parse(await readFile(new URL('samples.json',import.meta.url)));
const covers = [
  ['',[]],
  ['-S',['subtitle']],
  ['-D',['date']],
  ['-SD',['subtitle','date']],
];
const japaneseCovers = Object.entries(cover.variants).flatMap(([id,variant]) =>
  covers.map(([suffix,fields])=>({
    id:id+suffix, layout:id.split('-')[0], language:'ja', ...variant, text:cover.ja.text,
    ...Object.fromEntries(fields.map(field=>[field,cover.ja[field]??cover[field]])),
  })));
const englishCovers = ['C01','C02'].map(id=>({
  id:id+'-SD-EN', layout:id, language:'en', ...cover.variants[id], ...cover.en, date:cover.date,
}));

const examples = language=>groups.flatMap(group=>{
  const variants = Object.entries(group.variants);
  const selected = language==='ja' ? variants : variants.filter(([id])=>
    (group.englishVariants??[variants[0][0]]).includes(id));
  return selected.map(([id,{ja,en,...style}])=>({
    id:language==='en'?id+'-EN':id, layout:group.layout, language,
    ...group.base, ...group[language], ...style, ...(language==='ja'?ja:en),
  }));
});

export const source = {
  ...metadata,
  slides:[
    ...japaneseCovers, ...examples('ja'),
    ...englishCovers, ...examples('en'),
    {id:'O01',layout:'O01',title:'出典 / Sources'},
  ],
};
