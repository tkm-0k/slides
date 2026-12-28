import {cropBounds} from './workflow.mjs';
import * as kit from '@office-kit/pptx';
import { savePresentationToFile } from '@office-kit/pptx/node';
import { existsSync } from 'node:fs';

export const macPreviewFonts = [
  '/System/Library/Fonts/HelveticaNeue.ttc',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
];

const needsSystemFonts = value => /[^\x00-\x7f\u00a0-\u00ff\u2010-\u2027\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/u.test(String(value));

const emu = pixels => Math.round(pixels * 9525);
const frame = ({left,top,width,height}) => ({x:emu(left),y:emu(top),w:emu(width),h:emu(height)});
const noInsets = {left:0,top:0,right:0,bottom:0};
const cellInsets = {left:91440,top:45720,right:91440,bottom:45720};

function textFormat({typeface,fontSize,bold,color}) {
  return {font:typeface,fontEastAsian:typeface,fontComplexScript:typeface,size:fontSize*.75,bold,color};
}

function pathCommand(command) {
  if (command.moveTo) return {kind:'moveTo',pt:{x:emu(command.moveTo.x),y:emu(command.moveTo.y)}};
  if (command.lineTo) return {kind:'lnTo',pt:{x:emu(command.lineTo.x),y:emu(command.lineTo.y)}};
  if (command.close) return {kind:'close'};
  throw new Error('Unsupported custom path command');
}

function distribute(total,count) {
  return Array.from({length:count},(_,i)=>Math.round((i+1)*total/count)-Math.round(i*total/count));
}

export function createOfficeKitRenderer({width,height,fonts}) {
  const deck = kit.createPresentation();
  kit.setSlideSize(deck,{width:emu(width),height:emu(height),type:'screen16x9'});
  kit.setPresentationTheme(deck,{hyperlink:'#0563C1',followedHyperlink:'#0563C1'});
  const pictures = new Map();
  let previewContext;
  const systemFontSlides = new Set();
  const slideCharacters = new Map();
  const glyphCoverage = new Map();
  const explicitFonts = process.platform === 'darwin' && fonts.length >= 2 && macPreviewFonts.every(existsSync)
    ? macPreviewFonts : [];
  function trackText(slide,value) {
    if (!explicitFonts.length || systemFontSlides.has(slide)) return;
    value=String(value);
    if (needsSystemFonts(value)) {
      systemFontSlides.add(slide);
      return;
    }
    for (const character of value) {
      if (character.codePointAt(0)<128) continue;
      if (!slideCharacters.has(slide)) slideCharacters.set(slide,new Set());
      slideCharacters.get(slide).add(character);
    }
  }
  function hasMissingGlyph(slide,measureText) {
    for (const character of slideCharacters.get(slide) ?? []) {
      if (!glyphCoverage.has(character)) {
        const spec={family:'Yu Gothic',sizePx:16,bold:true,italic:false,letterSpacingPx:0};
        glyphCoverage.set(character,!measureText(character,spec).approximate);
      }
      if (!glyphCoverage.get(character)) return true;
    }
    return false;
  }
  async function getPreviewContext() {
    if (!previewContext) {
      const {buildFontkitMeasurer,renderSlideToImage,auditTextLayout,substituteFamily} = await import('@office-kit/pptx-preview/node');
      const fontFiles = [...fonts].sort((a,b)=>Number(a.endsWith('-Bold.otf'))-Number(b.endsWith('-Bold.otf')));
      const measureText = buildFontkitMeasurer({fonts:fontFiles.map(source=>({
        family:'Yu Gothic',source,bold:source.endsWith('-Bold.otf'),
      }))});
      previewContext = {renderSlideToImage,auditTextLayout,fontFiles,measureText,substituteFamily};
    }
    return previewContext;
  }
  return {
    addSlide: () => kit.addBlankSlide(deck),
    setBackground: kit.setSlideBackground,
    addShape(slide,{geometry,position,fill,line,customPaths}) {
      const shape = kit.addSlideShape(slide,{preset:geometry==='custom'?'rect':geometry,...frame(position)});
      if (customPaths) {
        kit.setShapeCustomGeometry(shape,{paths:customPaths.map(path=>({
          w:emu(path.width),h:emu(path.height),commands:path.commands.map(pathCommand),
        }))});
      }
      if (fill==='none') {
        kit.setShapeNoFill(shape);
      } else {
        const [color,opacity='100'] = fill.split('/');
        kit.setShapeFill(shape,{color,opacity:Number(opacity)/100});
      }
      if (line.fill==='none') kit.setShapeNoStroke(shape);
      else kit.setShapeStroke(shape,{color:line.fill,widthEmu:emu(line.width)});
    },
    addText(slide,{value,url,position,style}) {
      trackText(slide,value);
      const shape = kit.addSlideTextBox(slide,{...frame(position),text:value});
      if (value.includes('\n')) kit.setShapeText(shape,value);
      kit.setShapeTextFormat(shape,textFormat(style));
      kit.setShapeAlignment(shape,style.alignment);
      kit.setShapeTextAnchor(shape,'center');
      kit.setShapeTextMargins(shape,noInsets);
      if (style.wrap==='none') kit.setShapeTextWrap(shape,'none');
      if (url) kit.setShapeRunHyperlink(shape,0,0,url);
    },
    addImage(slide,{blob,alt,fit,position,focal},imageRatio) {
      const bounds = frame(position);
      const original = pictures.get(blob);
      // Office Kit allocates a media part for each addSlideImage call.
      // Copy the picture to share its bytes while keeping each object editable.
      const shape = original ? kit.copyShape(slide,original.shape) : kit.addSlideImage(slide,blob,bounds);
      if (original) {
        kit.setShapeBounds(shape,bounds);
        kit.renameShape(shape,`Picture ${kit.getShapeId(shape)}`);
      } else {
        pictures.set(blob,{shape,alt,fit});
      }
      if (alt !== (original?.alt ?? '')) kit.setShapeDescription(shape,alt);
      if (fit==='cover') {
        const frameRatio = position.width/position.height;
        kit.setShapeImageCrop(shape,cropBounds(frameRatio,imageRatio,focal));
      } else if (original?.fit==='cover') kit.setShapeImageCrop(shape,null);
    },
    addTable(slide,{position,cells,border,rowHeights,colWidths,merges=[]}) {
      const size = frame(position);
      const rows = cells.map(row=>row.map(cell=>String(cell.value)));
      for (const row of rows) for (const value of row) trackText(slide,value);
      let rowOffset=0;
      const heights=rowHeights?rowHeights.map(height=>{
        const previous=emu(rowOffset);
        rowOffset+=height;
        return emu(rowOffset)-previous;
      }):distribute(size.h,rows.length);
      const table = kit.addSlideTable(slide,{
        ...size,rows,firstRow:false,bandRow:false,
        colWidths:colWidths?colWidths.map((w,i)=>emu(colWidths.slice(0,i+1).reduce((a,b)=>a+b,0))-emu(colWidths.slice(0,i).reduce((a,b)=>a+b,0))):distribute(size.w,rows[0].length),rowHeights:heights,
      });
      const edge = spec=>({color:spec.fill,widthEmu:emu(spec.width),dash:'solid'});
      cells.forEach((row,i)=>row.forEach(({fill,style,borders={},emptyCap=false},j)=>{
        const cell = kit.getTableCell(table,i,j);
        kit.setTableCellTextFormat(cell,textFormat(style));
        kit.setTableCellFill(cell,fill);
        kit.setTableCellAlignment(cell,style.alignment);
        kit.setTableCellAnchor(cell,'center');
        kit.setTableCellMargins(cell,emptyCap?noInsets:cellInsets);
        kit.setTableCellBorders(cell,Object.fromEntries(['top','right','bottom','left'].map(side=>[side,edge(borders[side]??border)])));
      }));
      for(const merge of merges) kit.mergeTableCells(table,merge,{coveredText:'drop'});
    },
    save: output => savePresentationToFile(deck,output),
    async emphasisMeasurer() {
      const {measureText,substituteFamily}=await getPreviewContext();
      return (value,size,font)=>measureText(value,{family:substituteFamily(font),sizePx:size,bold:true,italic:false,letterSpacingPx:0}).widthPx;
    },
    async auditText() {
      const {auditTextLayout,measureText} = await getPreviewContext();
      return auditTextLayout(deck,{measureText,tolerancePx:4,reportBadWraps:true});
    },
    async preview(slide,{forceSystemFonts=false}={}) {
      const {renderSlideToImage,fontFiles,measureText} = await getPreviewContext();
      const useSystemFonts = forceSystemFonts || !explicitFonts.length || systemFontSlides.has(slide) || hasMissingGlyph(slide,measureText);
      return renderSlideToImage(deck,slide,{
        width,measureText,
        fontFiles:useSystemFonts ? fontFiles : [...fontFiles,...explicitFonts],
        loadSystemFonts:useSystemFonts,
      });
    },
  };
}
