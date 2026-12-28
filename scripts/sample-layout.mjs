import { source } from '../gallery/source/samples.mjs';

const selectors = process.argv.slice(2);
if (selectors.includes('--help')) {
  console.log('Usage: node scripts/sample-layout.mjs [LAYOUT or SAMPLE_ID ...]\nWith no arguments, list sample IDs and page numbers.');
} else if (!selectors.length) {
  for (const [index, {id, layout}] of source.slides.entries()) {
    console.log(`${index + 1}\t${layout}\t${id}`);
  }
} else {
  for (const selector of selectors) {
    if (!source.slides.some(slide => slide.id === selector || slide.layout === selector)) {
      throw new Error(`Unknown layout or sample ID: ${selector}`);
    }
  }
  const examples = source.slides.filter(slide => selectors.includes(slide.id) || selectors.includes(slide.layout));
  const sources = new Set(examples.flatMap(slide => [slide.source, ...(slide.sourceIds ?? []), slide.photo, ...(slide.photos ?? [])]));
  console.log(JSON.stringify({
    sources: Object.fromEntries(Object.entries(source.sources).filter(([id]) => sources.has(id))),
    slides: examples.map(({name, use, ...slide}) => slide),
  }, null, 2));
}
