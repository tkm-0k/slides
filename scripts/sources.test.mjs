import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {renderDeck} from './render.mjs';

const photoCredit={
  title:'Photo title',url:'https://example.com/photo',creator:'A. Photographer',
  license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',
  changes:'Cropped and resized.',
};
const deck=(sources,slides=[
  {id:'first',layout:'U01',text:'Field observations',source:'photo'},
  {id:'second',layout:'U01',text:'More observations',sourceIds:Object.keys(sources)},
])=>({sources,slides:[...slides,{id:'references',layout:'O01'}]});

test('sources keep editable titles, creators, licenses and modifications, with the correct links',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'slide-source-test-'));
  try {
    const output=join(dir,'references.pptx');
    const warnings=[];
    await renderDeck(deck({
      photo:photoCredit,
      notes:{title:'Unpublished field notes'},
      report:{title:'Full report title',citationTitle:'Report label',url:'https://example.com/report'},
    }),{output,onLayoutWarning:message=>warnings.push(message)});
    assert.deepEqual(warnings,[]);
    const verify=`
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile
ns = {'p':'http://schemas.openxmlformats.org/presentationml/2006/main',
      'a':'http://schemas.openxmlformats.org/drawingml/2006/main',
      'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
with ZipFile(sys.argv[1]) as archive:
    slide = ET.fromstring(archive.read('ppt/slides/slide3.xml'))
    rels = ET.fromstring(archive.read('ppt/slides/_rels/slide3.xml.rels'))
links = {r.get('Id'):r.get('Target') for r in rels
         if r.get('Type').endswith('/hyperlink') and r.get('TargetMode') == 'External'}
expected = [
    ('[1 - 2]', None),
    ('Photo title', 'https://example.com/photo'),
    ('Creator: A. Photographer', None),
    ('License: CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'),
    ('Changes: Cropped and resized.', None),
    ('[2]', None),
    ('Unpublished field notes', None),
    ('[2]', None),
    ('Report label', 'https://example.com/report'),
]
found = []
for shape in slide.findall('.//p:sp', ns):
    value = ''.join(node.text or '' for node in shape.findall('.//a:t', ns))
    if not value or value == 'Sources':
        continue
    click = shape.find('.//a:hlinkClick', ns)
    url = links[click.get('{' + ns['r'] + '}id')] if click is not None else None
    found.append((value, url))
    frame = shape.find('./p:spPr/a:xfrm', ns)
    off, ext = frame.find('a:off', ns), frame.find('a:ext', ns)
    x, y = int(off.get('x')), int(off.get('y'))
    assert x >= 38 * 9525 and x + int(ext.get('cx')) <= 1242 * 9525
    assert y >= 115 * 9525 and y + int(ext.get('cy')) <= 655 * 9525
assert expected == found, found
assert len(links) == 3, links
assert not slide.findall('.//p:pic', ns), 'References must remain editable'
`;
    execFileSync('python3',['-c',verify,output]);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

test('source detail text wraps within available space and overcrowded sources fail',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'slide-source-wrap-test-'));
  try {
    const changes='Cropped and resized with tone adjustments. '.repeat(7).trim();
    const output=join(dir,'references.pptx');
    const warnings=[];
    await renderDeck(deck({photo:{...photoCredit,changes}}),
      {output,onLayoutWarning:message=>warnings.push(message)});
    assert.deepEqual(warnings,[]);
    const verify=`
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile
ns = {'a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
with ZipFile(sys.argv[1]) as archive:
    slide = ET.fromstring(archive.read('ppt/slides/slide3.xml'))
texts = [node.text for node in slide.findall('.//a:t', ns)]
start = next(i for i,t in enumerate(texts) if t.startswith('Changes: '))
lines = texts[start:]
assert len(lines) > 1, lines
assert ' '.join(lines) == 'Changes: ' + sys.argv[2], lines
`;
    execFileSync('python3',['-c',verify,output,changes]);
    await assert.rejects(renderDeck(deck({photo:{...photoCredit,changes:changes.repeat(25)}}),{}),
      /Sources exceed the slide capacity/);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

test('each used source has a title and its optional URLs must be valid HTTP(S)',async()=>{
  for(const url of ['','https://','javascript:alert(1)','file:///private/notes']) {
    await assert.rejects(renderDeck(deck({photo:{...photoCredit,url}}),{}),/Source URL must be an HTTP\(S\) URL/);
    await assert.rejects(renderDeck(deck({photo:{...photoCredit,licenseUrl:url}}),{}),/Source licenseUrl must be an HTTP\(S\) URL/);
  }
  await assert.rejects(renderDeck(deck({photo:{url:'https://example.com'}}),{}),/requires a title/);
});
