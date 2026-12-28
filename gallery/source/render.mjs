import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { renderDeck } from '../../scripts/render.mjs';
import { source } from './samples.mjs';

const localPath = relative => fileURLToPath(new URL(relative,import.meta.url));
const {values} = parseArgs({options:{pptx:{type:'boolean'},output:{type:'string'},previews:{type:'string'}}});
if (values.pptx && values.output) throw new Error('Choose either --pptx or --output.');
if (!values.pptx && !values.output && !values.previews) {
  throw new Error('Choose --pptx, --output FILE, or --previews DIR.');
}
await renderDeck(source,{
  assetDir:localPath('./'),
  output:values.output ? resolve(values.output) : values.pptx ? localPath('../gallery.pptx') : undefined,
  previews:values.previews ? resolve(values.previews) : undefined,
});
