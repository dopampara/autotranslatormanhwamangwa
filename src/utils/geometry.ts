import type { NormalizedBox, ReadingDirection, TextBlock } from '../types';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeBox(box: NormalizedBox): NormalizedBox {
  const ymin = clamp(Math.min(box.ymin, box.ymax), 0, 995);
  const xmin = clamp(Math.min(box.xmin, box.xmax), 0, 995);
  const ymax = clamp(Math.max(box.ymin, box.ymax), ymin + 5, 1000);
  const xmax = clamp(Math.max(box.xmin, box.xmax), xmin + 5, 1000);
  return { ymin, xmin, ymax, xmax };
}

export function normalizedToPixelRect(box: NormalizedBox, width: number, height: number): PixelRect {
  const n = normalizeBox(box);
  return {
    x: (n.xmin / 1000) * width,
    y: (n.ymin / 1000) * height,
    width: ((n.xmax - n.xmin) / 1000) * width,
    height: ((n.ymax - n.ymin) / 1000) * height,
  };
}

export function pixelRectToNormalized(rect: PixelRect, width: number, height: number): NormalizedBox {
  if (width <= 0 || height <= 0) {
    return { ymin: 0, xmin: 0, ymax: 100, xmax: 100 };
  }
  return normalizeBox({
    xmin: (rect.x / width) * 1000,
    ymin: (rect.y / height) * 1000,
    xmax: ((rect.x + rect.width) / width) * 1000,
    ymax: ((rect.y + rect.height) / height) * 1000,
  });
}

export function sortBlocksByReadingOrder(
  blocks: TextBlock[],
  direction: ReadingDirection
): TextBlock[] {
  const ROW_TOLERANCE = 90; // ~9% of page height groups horizontal row panels together
  const sorted = [...blocks].sort((a, b) => {
    const aCenterY = (a.box.ymin + a.box.ymax) / 2;
    const bCenterY = (b.box.ymin + b.box.ymax) / 2;
    if (Math.abs(aCenterY - bCenterY) > ROW_TOLERANCE) {
      return aCenterY - bCenterY;
    }
    const aCenterX = (a.box.xmin + a.box.xmax) / 2;
    const bCenterX = (b.box.xmin + b.box.xmax) / 2;
    return direction === 'rtl' ? bCenterX - aCenterX : aCenterX - bCenterX;
  });
  return sorted.map((block, index) => ({ ...block, order: index + 1 }));
}

export function isPointInBox(px: number, py: number, box: NormalizedBox): boolean {
  return px >= box.xmin && px <= box.xmax && py >= box.ymin && py <= box.ymax;
}

export function moveBox(box: NormalizedBox, dxNorm: number, dyNorm: number): NormalizedBox {
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  const xmin = clamp(box.xmin + dxNorm, 0, 1000 - w);
  const ymin = clamp(box.ymin + dyNorm, 0, 1000 - h);
  return { xmin, ymin, xmax: xmin + w, ymax: ymin + h };
}

export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export function resizeBox(
  box: NormalizedBox,
  handle: ResizeHandle,
  dxNorm: number,
  dyNorm: number,
  minSize = 30
): NormalizedBox {
  let { ymin, xmin, ymax, xmax } = box;
  if (handle.includes('n')) ymin = clamp(ymin + dyNorm, 0, ymax - minSize);
  if (handle.includes('s')) ymax = clamp(ymax + dyNorm, ymin + minSize, 1000);
  if (handle.includes('w')) xmin = clamp(xmin + dxNorm, 0, xmax - minSize);
  if (handle.includes('e')) xmax = clamp(xmax + dxNorm, xmin + minSize, 1000);
  return { ymin, xmin, ymax, xmax };
}

export function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}
