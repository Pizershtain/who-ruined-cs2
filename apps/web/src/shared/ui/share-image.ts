// Keep the report's visible layout (including SVG charts) without sending match data to an image service.
const properties = [
  'display', 'box-sizing', 'flex', 'flex-direction', 'flex-wrap', 'align-items', 'align-self', 'justify-content',
  'justify-items', 'justify-self', 'gap', 'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row',
  'position', 'top', 'left', 'bottom', 'right', 'transform', 'overflow', 'object-fit', 'width', 'height',
  'margin', 'padding', 'border-top', 'border-left', 'border-bottom', 'border-right', 'border-radius', 'border-collapse',
  'border-spacing', 'table-layout', 'background-color', 'color', 'opacity', 'max-width', 'min-width',
  'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration', 'white-space',
  'word-break', 'overflow-wrap', 'vertical-align', 'direction', 'list-style-type', 'fill', 'stroke', 'stroke-width',
  'text-anchor', 'dominant-baseline', 'z-index',
];

export function reservePixels(budget: { remaining: number }, width: number, height: number) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 8192)
    || width * height > budget.remaining) throw new Error('Invalid capture size');
  budget.remaining -= width * height;
}

function imageData(source: HTMLImageElement | HTMLCanvasElement, budget: { remaining: number }): string | undefined {
  if (source instanceof HTMLCanvasElement) {
    reservePixels(budget, source.width, source.height);
    return source.toDataURL();
  }
  if (!source.currentSrc || new URL(source.currentSrc).origin !== location.origin || !source.naturalWidth) return;
  reservePixels(budget, source.naturalWidth, source.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  canvas.getContext('2d')?.drawImage(source, 0, 0);
  return canvas.toDataURL();
}

function snapshot(source: Element, budget: { remaining: number }): Node | null {
  const style = getComputedStyle(source);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' ||
      source.matches('dialog,script,iframe,style,form,input,textarea,select,video,object,embed,[contenteditable],[data-private],[data-share-exclude]')) return null;
  const picture = source instanceof HTMLImageElement || source instanceof HTMLCanvasElement;
  const copy = picture ? new Image() : source.cloneNode(false);
  if (!(copy instanceof HTMLElement || copy instanceof SVGElement)) return null;
  for (const attr of Array.from(copy.attributes)) {
    if (/^(on|style$|class$|href$|xlink:href$|src|value$|title$|alt$|data-|aria-)/i.test(attr.name)) copy.removeAttribute(attr.name);
  }
  for (const name of properties) copy.style.setProperty(name, style.getPropertyValue(name));
  if (style.position === 'sticky') copy.style.position = 'static';
  if (copy instanceof HTMLElement && !picture) {
    copy.style.fontFamily = 'Arial, sans-serif';
    if (source.textContent && !['absolute', 'fixed'].includes(style.position)) {
      copy.style.minHeight = source.querySelector(':scope > [data-share-exclude]') ? style.minHeight : style.height;
      copy.style.height = 'auto';
      if (style.display === 'grid') copy.style.gridTemplateRows = 'auto';
      if (source.matches('button, h1, h2, h3, p, a, strong, label, small, bdi')) copy.style.width = 'auto';
      // Scroll offsets do not survive SVG serialization. Keep all rounds and table columns visible.
      if (source.hasAttribute('data-share-wrap')) Object.assign(copy.style, { flexWrap: 'wrap', overflow: 'visible' });
      if (source.hasAttribute('data-share-expand')) Object.assign(copy.style, { width: '100%', overflow: 'visible' });
    }
  }
  if (picture && copy instanceof HTMLImageElement) {
    const data = imageData(source, budget);
    if (!data) return null;
    copy.src = data;
  } else {
    for (const node of source.childNodes) {
      if (node instanceof Element) {
        const child = snapshot(node, budget);
        if (child) copy.appendChild(child);
      } else if (node.nodeType === Node.TEXT_NODE) copy.appendChild(node.cloneNode());
    }
  }
  return copy;
}

export async function reportImage(block: HTMLElement, context: string): Promise<File> {
  if (block.getElementsByTagName('*').length > 5000) throw new Error('Capture too complex');
  const width = Math.ceil(Math.max(block.getBoundingClientRect().width,
    ...Array.from(block.querySelectorAll('[data-share-expand]'), node => node.scrollWidth + node.getBoundingClientRect().width - node.clientWidth)));
  if (!width || width > 8192 || !block.scrollHeight) throw new Error('Invalid capture size');
  const clone = snapshot(block, { remaining: 14_000_000 });
  if (!(clone instanceof HTMLElement)) throw new Error('Missing capture');
  Object.assign(clone.style, { position: 'relative', margin: '0', transform: 'none', top: '0', left: '0', width: width + 'px', height: 'auto', minHeight: '0' });
  // Reflow using the same fallback font as the isolated SVG. Source heights may clip wrapped names.
  const sandbox = document.createElement('div');
  sandbox.inert = true;
  Object.assign(sandbox.style, { position: 'fixed', inset: '0 auto auto 0', visibility: 'hidden', width: width + 'px' });
  sandbox.attachShadow({ mode: 'closed' }).appendChild(clone);
  document.body.appendChild(sandbox);
  let height: number;
  try {
    height = Math.ceil(Math.max(clone.getBoundingClientRect().height, clone.scrollHeight));
  } finally {
    sandbox.remove();
  }
  if (!height || height > 24000 || width * height > 14_000_000) throw new Error('Invalid capture size');
  const xml = new XMLSerializer().serializeToString(clone);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><foreignObject width="100%" height="100%">' + xml + '</foreignObject></svg>';
  const picture = new Image();
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await picture.decode();
  const canvas = document.createElement('canvas');
  const w = width + 48;
  const h = height + 112;
  const scale = Math.min(2, 8192 / Math.max(w, h), Math.sqrt(14000000 / (w * h)));
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const draw = canvas.getContext('2d');
  if (!draw) throw new Error('Canvas unavailable');
  draw.scale(scale, scale);
  draw.fillStyle = '#140e0b';
  draw.fillRect(0, 0, w, h);
  draw.fillStyle = '#f7c47c';
  draw.font = '800 14px Montserrat, sans-serif';
  draw.fillText('WHO RUINED CS2', 24, 32);
  draw.font = '700 24px Montserrat, sans-serif';
  draw.fillStyle = '#fbf4ec';
  draw.fillText(context, 24, 66, width);
  draw.drawImage(picture, 24, 88);
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('PNG unavailable');
  return new File([png], 'who-ruined-cs2.png', { type: 'image/png' });
}
