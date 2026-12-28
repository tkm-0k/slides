import {createHash} from 'node:crypto';
import {readFile, readdir, stat, writeFile} from 'node:fs/promises';
import {macPreviewFonts} from './office-kit-renderer.mjs';
import {join} from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function openPreviewCache(directory, fonts, source, photos, logo) {
  const manifestPath = join(directory, 'preview-cache.json');
  const manifest = await readFile(manifestPath, 'utf8').then(JSON.parse).catch(() => null);
  const entries = new Map(Object.entries(manifest?.entries ?? {}));
  const inputs = [
    ...(await readdir(new URL('.', import.meta.url))).filter(name => name.endsWith('.mjs')).sort()
      .concat('../package-lock.json', '../assets/check-open.svg')
      .map(name => new URL(name, import.meta.url)),
    ...fonts,
  ];
  const fingerprints = await Promise.all(inputs.map(async path => digest(await readFile(path))));
  const systemFonts = await Promise.all(macPreviewFonts.map(async path => {
    const info = await stat(path).catch(() => null);
    return [path,info?.size,info?.mtimeMs];
  }));
  const rendererKey = digest(JSON.stringify([process.platform, process.arch, process.version, source.theme, logo && digest(logo), fingerprints, systemFonts]));
  const photoKeys = new Map(Object.entries(photos).map(([id, {blob}]) => [id, digest(blob)]));

  function keyFor(page) {
    const slide = source.slides[page - 1];
    if (slide.layout === 'O01') {
      // Citation order, labels, and page ranges can change anywhere in the deck.
      const usage=source.slides.map(({layout,source,sourceIds,photo,photos})=>
        [layout==='U04',source,sourceIds,photo,photos]);
      return digest(JSON.stringify([rendererKey,source.branding,source.language,source.sources,slide,usage]));
    }
    const previous = slide.layout === 'U04' ? source.slides[page - 2] : undefined;
    const imageIds = [slide.photo, ...(slide.photos ?? []), previous?.photo, ...(previous?.photos ?? [])].filter(Boolean);
    const images = imageIds.map(id => [source.sources[id], photos[id]?.focal, photoKeys.get(id)]);
    return digest(JSON.stringify([rendererKey, source.branding, source.language, slide, previous, images]));
  }

  return {
    async get(id, page, path) {
      const entry = entries.get(id);
      if (entry?.key !== keyFor(page)) return false;
      const png = await readFile(path).catch(() => null);
      return png !== null && digest(png) === entry.png;
    },
    set(id, page, png) {
      entries.set(id, {key:keyFor(page), png:digest(png)});
    },
    save() {
      const active = new Set(source.slides.map(({id}) => id));
      const current = Object.fromEntries([...entries].filter(([id]) => active.has(id)));
      return writeFile(manifestPath, JSON.stringify({entries:current}));
    },
  };
}
