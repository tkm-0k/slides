import sharp from 'sharp';
import {join} from 'node:path';

// Keep the original PNGs available for inspection at full size.
export async function writeReviewSheet(directory, slides, path) {
  const columns = Math.min(slides.length, 3);
  const width = 384;
  const height = 216;
  const gutter = 12;
  const labelHeight = 26;
  const tileHeight = height + labelHeight + gutter;
  const tiles = await Promise.all(slides.map(async ({id, page}, index) => {
    const left = gutter + (index % columns) * (width + gutter);
    const top = gutter + Math.floor(index / columns) * tileHeight;
    const input = await sharp(join(directory, `${id}.png`)).resize(width, height).png().toBuffer();
    const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${labelHeight}">
      <text x="2" y="18" fill="#333" font-family="sans-serif" font-size="13">${page}  ${id}</text>
    </svg>`);
    return [{input, left, top}, {input:label, left, top:top + height}];
  }));
  await sharp({create:{
    width:columns * (width + gutter) + gutter,
    height:Math.ceil(slides.length / columns) * tileHeight + gutter,
    channels:3,
    background:'#f1f1f1',
  }}).composite(tiles.flat()).png().toFile(path);
}
