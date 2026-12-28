import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {renderDeck} from './render.mjs';
import {validateDeck} from './validate-deck.mjs';

const slide = (layout,fields) => ({id:layout.toLowerCase(),layout,title:'Dive log',text:'Example measurements',...fields});
const xy = {
  xLabel:'Time (s)', yLabel:'Depth (m)',
  datasets:[{label:'Dive A',points:[[0,0],[10,-20],[30,0]]}],
  xRange:[0,30],yRange:[-20,0],
};
const examples = [
  slide('T10',{...xy,showValues:true}),
  slide('T11',{...xy,datasets:[{label:'Dive A',points:[[30,0],[0,0],[10,-20]]}]}),
  slide('T12',{xLabel:'Duration (s)',headers:['Descent','Ascent'],rows:[['Dive A',10,20],['Dive B',0,40]],max:50,showTotals:true}),
  slide('T13',{xLabel:'Duration (s)',yLabel:'Dives',bins:[[10,20,2],[20,30,0],[30,40,4]],max:5,showValues:true}),
  slide('T14',{items:[['09:00','Meet'],['09:30','Prepare'],['10:00','Start']]}),
  slide('T15',{items:['Record','Compare','Review']}),
];

function validate(example) {
  validateDeck({slides:[example],sources:{}});
}

test('each new layout accepts valid data and rejects malformed data',()=>{
  examples.forEach(example=>assert.doesNotThrow(()=>validate(example)));
  assert.doesNotThrow(()=>validate({...examples[2],rows:[['A',0.1,0.2]],max:0.3}));
  const invalid = [
    slide('T10',{...xy,datasets:[{label:'Dive',points:[[10,-20],[0,0]]}]}),
    slide('T10',{...xy,datasets:[{label:'Dive',points:[[0,0],[0,-20]]}]}),
    slide('T10',{...xy,yRange:[-10,0]}),
    slide('T11',{...xy,xRange:[30,0]}),
    slide('T11',{...xy,datasets:[{label:'Dive',points:[[NaN,0]]}]}),
    {...examples[2],rows:[['Dive A',10,-1]]},
    {...examples[2],rows:[['Dive A',10]]},
    {...examples[2],max:39},
    {...examples[3],bins:[[10,20,2],[21,31,2],[31,41,4]]},
    {...examples[3],bins:[[10,20,2],[20,40,2],[40,50,4]]},
    {...examples[3],bins:[[10,20,2],[20,30,0.5],[30,40,4]]},
    {...examples[3],max:3},
    {...examples[4],items:[['09:00','Meet'],['09:30']]},
    {...examples[5],items:['Record']},
  ];
  for (const example of invalid) assert.throws(()=>validate(example),Error);
});

test('exported charts are editable and preserve axis labels and numeric positions',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'slide-chart-test-'));
  try {
    const output=join(dir,'chart-example.pptx');
    await renderDeck({slides:examples},{output});
    execFileSync('python3',[fileURLToPath(new URL('./check-pptx.py',import.meta.url)),output,'--slides','6']);
    const verify = `
import math
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile
ns = {'p':'http://schemas.openxmlformats.org/presentationml/2006/main', 'a':'http://schemas.openxmlformats.org/drawingml/2006/main'}
with ZipFile(sys.argv[1]) as archive:
    slides = [ET.fromstring(archive.read(f'ppt/slides/slide{i}.xml')) for i in range(1,7)]
for slide, expected in zip(slides, [
    ['Time (s)', 'Depth (m)', 'Dive A', '-20', '30'],
    ['Time (s)', 'Depth (m)', 'Dive A', '-20', '30'],
    ['Duration (s)', 'Descent', 'Ascent', 'Dive A', '30', '40', '50'],
    ['Duration (s)', 'Dives', '10', '40', '5', '2', '4'],
    ['09:00', '09:30', '10:00', 'Prepare'],
    ['Record', 'Compare', 'Review']
]):
    labels = [node.text for node in slide.findall('.//a:t', ns)]
    assert set(expected) <= set(labels), labels
    assert not slide.findall('.//p:pic', ns), 'A chart or diagram was exported as an image'
    assert slide.findall('.//p:sp', ns), 'No editable shapes'
# Three native points have x positions in the ratio 0, 1/3, 1 and return to surface.
for slide in slides[:2]:
    points = []
    for shape in slide.findall('.//p:sp', ns):
        geom = shape.find('./p:spPr/a:prstGeom', ns)
        if geom is None or geom.get('prst') != 'ellipse':
            continue
        xfrm = shape.find('./p:spPr/a:xfrm', ns)
        off, ext = xfrm.find('a:off', ns), xfrm.find('a:ext', ns)
        points.append((int(off.get('x')) + int(ext.get('cx'))/2,
                       int(off.get('y')) + int(ext.get('cy'))/2))
    # One of the four ellipse markers belongs to the legend and has the smallest y.
    assert len(points) == 4, points
    points.remove(min(points, key=lambda p:p[1]))
    first, middle, last = sorted(points)
    assert math.isclose((middle[0]-first[0])/(last[0]-first[0]), 1/3, abs_tol=1e-5)
    assert first[1] == last[1] and middle[1] > first[1], points
# The horizontal axis title aligns with the common 640px centre across chart types.
for slide, title in zip(slides[:4], ['Time (s)', 'Time (s)', 'Duration (s)', 'Duration (s)']):
    for shape in slide.findall('.//p:sp', ns):
        if ''.join(t.text or '' for t in shape.findall('.//a:t', ns)) != title:
            continue
        transform=shape.find('./p:spPr/a:xfrm', ns)
        off,ext=transform.find('a:off', ns),transform.find('a:ext', ns)
        center=(int(off.get('x'))+int(ext.get('cx'))/2)/9525
        assert math.isclose(center,640,abs_tol=.01), (title,center)
        break
    else:
        raise AssertionError('Axis title not found')
assert slides[0].find('.//a:custGeom', ns) is not None, 'Line has no editable path'
assert slides[1].find('.//a:custGeom', ns) is None, 'Scatter points should not be connected'
`;
    execFileSync('python3',['-c',verify,output]);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
