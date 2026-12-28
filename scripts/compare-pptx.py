"""Read source pages in relationship order and audit a translated/redesigned deck."""
import argparse
import json
import posixpath
import re
import unicodedata
from collections import Counter
from xml.etree import ElementTree as ET
from zipfile import ZipFile

def pages(filename):
    with ZipFile(filename) as archive:
        def xml(path):
            return ET.fromstring(archive.read(path))
        rels = {el.get('Id'):el.get('Target') for el in xml('ppt/_rels/presentation.xml.rels')}
        for i,node in enumerate(xml('ppt/presentation.xml').findall('{*}sldIdLst/{*}sldId'),1):
            ref = next(v for k,v in node.attrib.items() if k.endswith('}id'))
            path = posixpath.normpath(posixpath.join('ppt',rels[ref])).lstrip('/')
            tree = xml(path)
            lines = [''.join(t.text or '' for t in p.findall('.//{*}t')).strip() for p in tree.findall('.//{*}p')]
            folder,base=posixpath.split(path)
            rel=folder+'/_rels/'+base+'.rels'
            active={v for el in tree.findall('.//{*}hlinkClick') for k,v in el.attrib.items() if k.endswith('}id')}
            urls=[r.get('Target') for r in xml(rel) if r.get('Id') in active and
                  r.get('TargetMode')=='External' and r.get('Target','').startswith(('https://','http://'))] if rel in archive.namelist() else []
            body=unicodedata.normalize('NFKC',' '.join(lines))
            body=re.sub(r'https?://\S+','',body)
            body=re.sub(r'(?<=\d),(?=\d{3}\b)','',body)
            # Preserve signs and percent units. A hyphen between digits
            # still separates a date or range, rather than negating a number.
            body=body.replace('−','-')
            nums=[value.replace(' ','').lstrip('+') for value in
                  re.findall(r'(?:(?<![\w])[+-])?\d+(?:\.\d+)?(?: *%)?',body)]
            yield dict(page=i,text=' | '.join(s for s in lines if s),numbers=nums,urls=urls)

def compare(before,after):
    issues=[]
    if len(before)!=len(after):
        issues.append(f'Page count: {len(before)} -> {len(after)}')
    for old,new in zip(before,after):
        k=old['page']
        for field in ['numbers','urls']:
            norm=lambda v:v.rstrip('/') if field=='urls' else v
            left=Counter(map(norm,old[field]))
            right=Counter(map(norm,new[field]))
            for label,delta in [('missing',left-right),('added',right-left)]:
                if delta:
                    issues.append(f'Page {k}: {label} {field} {list(delta.elements())}')
        if old['text'] and not new['text']:
            issues.append(f'Page {k}: empty text')
    return issues

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('output',nargs='?')
    parser.add_argument('--strict',action='store_true')
    args=parser.parse_args()
    original=list(pages(args.source))
    if not args.output:
        for row in original:
            print(json.dumps(row,ensure_ascii=False))
    else:
        revised=list(pages(args.output))
        issues=compare(original,revised)
        print(f'Compared {len(original)} source pages in presentation order. Verify meaning manually.')
        for issue in issues:
            print('COMPARE',issue)
        if len(original)!=len(revised) or (args.strict and issues):
            raise SystemExit(1)
