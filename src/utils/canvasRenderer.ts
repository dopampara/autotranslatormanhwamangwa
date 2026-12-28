import type {
  BrushStroke,
  ChapterPage,
  DemoBubbleOverlay,
  TextBlock,
  ViewMode,
} from '../types';
import { COMIC_FONTS } from '../types';
import { normalizedToPixelRect, rgbToHex } from './geometry';
import { findOptimalFontSize, wrapTextLines } from './typesetting';
import { inpaintTextOnlyRegion } from './inpaint';

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  const existing = imageCache.get(src);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      imageCache.delete(src);
      reject(err);
    };
    img.src = src;
  });

  imageCache.set(src, promise);
  return promise;
}

export function getFontCss(fontId: string): string {
  const found = COMIC_FONTS.find((f) => f.id === fontId);
  return found ? found.css : `"${fontId}", "Montserrat", sans-serif`;
}

/**
 * Draw realistic comic speech bubbles / narration boxes / SFX onto an offscreen canvas
 * so demo pages showcase authentic Korean/Japanese raw scans in Original mode.
 */
export function drawDemoBubble(
  ctx: CanvasRenderingContext2D,
  bubble: DemoBubbleOverlay,
  width: number,
  height: number
) {
  const rect = normalizedToPixelRect(bubble.box, width, height);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;

  ctx.save();

  if (bubble.shape === 'sfx') {
    ctx.translate(cx, cy);
    if (bubble.rotation) ctx.rotate((bubble.rotation * Math.PI) / 180);
    const scaledSize = Math.max(18, (bubble.fontSize / 900) * width);
    ctx.font = `800 ${scaledSize}px ${bubble.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, scaledSize * 0.22);
    ctx.strokeStyle = bubble.borderColor;
    ctx.strokeText(bubble.text, 0, 0);
    ctx.fillStyle = bubble.textColor;
    ctx.fillText(bubble.text, 0, 0);
    ctx.restore();
    return;
  }

  // Optional tail behind bubble body
  if (bubble.tail && bubble.shape === 'ellipse') {
    const tx = (bubble.tail.x / 1000) * width;
    const ty = (bubble.tail.y / 1000) * height;
    const dx = tx - cx;
    const dy = ty - cy;
    const angle = Math.atan2(dy, dx);
    const baseAngle1 = angle + 0.34;
    const baseAngle2 = angle - 0.34;
    const rx = rect.width / 2;
    const ry = rect.height / 2;

    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(baseAngle1) * rx * 0.72, cy + Math.sin(baseAngle1) * ry * 0.72);
    ctx.lineTo(tx, ty);
    ctx.lineTo(cx + Math.cos(baseAngle2) * rx * 0.72, cy + Math.sin(baseAngle2) * ry * 0.72);
    ctx.closePath();
    ctx.fillStyle = bubble.bgColor;
    ctx.fill();
    ctx.lineWidth = Math.max(2.5, width * 0.0038);
    ctx.strokeStyle = bubble.borderColor;
    ctx.stroke();
  }

  ctx.beginPath();
  if (bubble.shape === 'ellipse') {
    ctx.ellipse(cx, cy, rect.width / 2, rect.height / 2, 0, 0, Math.PI * 2);
  } else if (bubble.shape === 'burst') {
    const spikes = 16;
    const rx = rect.width / 2;
    const ry = rect.height / 2;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i * Math.PI) / spikes;
      const factor = i % 2 === 0 ? 1.06 : 0.86;
      const px = cx + Math.cos(a) * rx * factor;
      const py = cy + Math.sin(a) * ry * factor;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  } else {
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, Math.max(4, width * 0.006));
  }

  ctx.fillStyle = bubble.bgColor;
  ctx.fill();
  ctx.lineWidth = Math.max(2.5, width * 0.0038);
  ctx.strokeStyle = bubble.borderColor;
  ctx.stroke();

  // Cover tail seam inside ellipse
  if (bubble.tail && bubble.shape === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(2, rect.width / 2 - 2), Math.max(2, rect.height / 2 - 2), 0, 0, Math.PI * 2);
    ctx.fillStyle = bubble.bgColor;
    ctx.fill();
  }

  // Raw source text inside bubble
  const scaledFontSize = Math.max(12, (bubble.fontSize / 900) * width);
  ctx.fillStyle = bubble.textColor;
  ctx.font = `700 ${scaledFontSize}px ${bubble.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = bubble.text.split('\n');
  const lineH = scaledFontSize * 1.28;
  const startY = cy - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, cx, startY + i * lineH);
  });

  ctx.restore();
}

/**
 * Sample median border RGB color around a text box so auto-clean matches bubble interior accurately.
 */
export function sampleBackgroundColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number
): string {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const pad = Math.max(3, Math.round(Math.min(w, h) * 0.08));
  const x0 = Math.max(0, Math.round(x - pad));
  const y0 = Math.max(0, Math.round(y - pad));
  const x1 = Math.min(canvasW - 1, Math.round(x + w + pad));
  const y1 = Math.min(canvasH - 1, Math.round(y + h + pad));

  const sampleStep = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 18));

  const samplePoint = (px: number, py: number) => {
    const data = ctx.getImageData(px, py, 1, 1).data;
    if (data[3] < 10) return;
    rs.push(data[0]);
    gs.push(data[1]);
    bs.push(data[2]);
  };

  try {
    for (let px = x0; px <= x1; px += sampleStep) {
      samplePoint(px, y0);
      samplePoint(px, y1);
    }
    for (let py = y0; py <= y1; py += sampleStep) {
      samplePoint(x0, py);
      samplePoint(x1, py);
    }
  } catch {
    return '#FFFFFF';
  }

  if (rs.length === 0) return '#FFFFFF';
  const median = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  return rgbToHex(median(rs), median(gs), median(bs));
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, radius));
}

function applyCleanRegion(
  ctx: CanvasRenderingContext2D,
  block: TextBlock,
  width: number,
  height: number,
  demoCleanPlate?: HTMLImageElement
) {
  if (!block.clean.enabled) return;

  const rect = normalizedToPixelRect(block.box, width, height);
  const scale = width / 900;
  const pad = block.clean.padding * scale;
  const x = rect.x - pad;
  const y = rect.y - pad;
  const w = rect.width + pad * 2;
  const h = rect.height + pad * 2;

  if (block.clean.mode === 'inpaint') {
    // Erase ONLY text glyphs/outlines directly in a local context-padded pixel buffer (fast & sharp)
    const rx = Math.max(0, Math.floor(x));
    const ry = Math.max(0, Math.floor(y));
    const rw = Math.min(width - rx, Math.ceil(w));
    const rh = Math.min(height - ry, Math.ceil(h));
    if (rw >= 4 && rh >= 4) {
      const ctxMargin = Math.max(36, Math.round(56 * scale));
      const sx = Math.max(0, rx - ctxMargin);
      const sy = Math.max(0, ry - ctxMargin);
      const sx1 = Math.min(width, rx + rw + ctxMargin);
      const sy1 = Math.min(height, ry + rh + ctxMargin);
      const sw = sx1 - sx;
      const sh = sy1 - sy;

      const patch = ctx.getImageData(sx, sy, sw, sh);
      const strength = Math.max(0.6, Math.min(1.6, block.clean.strength ?? 1));
      const smoothPasses =
        block.clean.feather <= 4 ? 0 : Math.min(3, Math.round((block.clean.feather - 3) / 5));

      inpaintTextOnlyRegion(
        patch.data,
        sw,
        sh,
        { x: rx - sx, y: ry - sy, width: rw, height: rh },
        {
          borderWidth: Math.max(2, Math.round(3 * scale)),
          dilateRadius: Math.max(2, Math.round((block.type === 'sfx' ? 2.5 : 2) * scale)),
          sensitivity: 1 / strength,
          smoothPasses,
          isSfx: block.type === 'sfx' || block.type === 'sign',
          scale,
        }
      );
      ctx.putImageData(patch, sx, sy);
    }
    return;
  }

  // For demo SFX in non-inpaint modes, seamlessly reveal clean plate when available
  if (demoCleanPlate && block.type === 'sfx' && block.clean.mode !== 'none') {
    ctx.save();
    drawRoundedRectPath(ctx, x - 10 * scale, y - 10 * scale, w + 20 * scale, h + 20 * scale, 12 * scale);
    ctx.clip();
    ctx.drawImage(demoCleanPlate, 0, 0, width, height);
    ctx.restore();
    return;
  }

  if (block.clean.mode === 'none') return;

  ctx.save();

  if (block.clean.shape === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, Math.max(2, w / 2), Math.max(2, h / 2), 0, 0, Math.PI * 2);
  } else {
    drawRoundedRectPath(ctx, x, y, w, h, block.clean.borderRadius * scale);
  }

  if (block.clean.mode === 'blur') {
    ctx.clip();
    ctx.filter = `blur(${Math.max(4, Math.round(10 * scale))}px)`;
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.filter = 'none';
    ctx.restore();
    return;
  }

  const fillColor =
    block.clean.mode === 'auto'
      ? sampleBackgroundColor(ctx, rect.x, rect.y, rect.width, rect.height, width, height)
      : block.clean.fillColor;

  if (block.clean.feather > 0) {
    ctx.shadowColor = fillColor;
    ctx.shadowBlur = block.clean.feather * scale * 2;
  }

  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();
}

function drawBrushStroke(
  ctx: CanvasRenderingContext2D,
  stroke: BrushStroke,
  width: number,
  height: number
) {
  if (stroke.points.length === 0) return;
  const pxSize = Math.max(2, (stroke.size / 1000) * width);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = pxSize;
  if (stroke.feather > 0) {
    ctx.shadowColor = stroke.color;
    ctx.shadowBlur = pxSize * stroke.feather * 0.6;
  }

  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    ctx.beginPath();
    ctx.arc((p.x / 1000) * width, (p.y / 1000) * height, pxSize / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    stroke.points.forEach((p, idx) => {
      const x = (p.x / 1000) * width;
      const y = (p.y / 1000) * height;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  ctx.restore();
}

function drawBlockText(
  ctx: CanvasRenderingContext2D,
  block: TextBlock,
  width: number,
  height: number
) {
  const rawText = block.translatedText || '';
  if (!rawText.trim()) return;

  const text = block.style.uppercase ? rawText.toUpperCase() : rawText;
  const rect = normalizedToPixelRect(block.box, width, height);
  const scale = width / 900;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;

  const fontCss = getFontCss(block.style.fontFamily);
  const weight = block.style.bold ? 700 : 500;
  const italic = block.style.italic ? 'italic ' : '';

  const applyFont = (pxSize: number) => {
    ctx.font = `${italic}${weight} ${pxSize}px ${fontCss}`;
    if ('letterSpacing' in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
        `${block.style.letterSpacing * scale}px`;
    }
  };

  let renderSize = block.style.fontSize * scale;
  if (block.autoFit) {
    renderSize = findOptimalFontSize({
      text,
      boxWidth: rect.width,
      boxHeight: rect.height,
      lineHeight: block.style.lineHeight,
      minFontSize: Math.max(10, 10 * scale),
      maxFontSize: Math.max(14, 64 * scale),
      measureWidthAtSize: (str, size) => {
        applyFont(size);
        return ctx.measureText(str).width;
      },
    });
  }

  applyFont(renderSize);

  const lines = wrapTextLines(text, rect.width * 0.94, (str) => ctx.measureText(str).width);
  const lineH = renderSize * block.style.lineHeight;
  const totalH = lines.length * lineH;

  ctx.save();
  ctx.translate(cx, cy);
  if (block.style.rotation) {
    ctx.rotate((block.style.rotation * Math.PI) / 180);
  }

  ctx.textBaseline = 'middle';
  ctx.textAlign = block.style.align;

  let textX = 0;
  if (block.style.align === 'left') textX = -rect.width * 0.45;
  if (block.style.align === 'right') textX = rect.width * 0.45;

  const startY = -totalH / 2 + lineH / 2;

  lines.forEach((line, i) => {
    const ly = startY + i * lineH;
    if (block.style.strokeEnabled && block.style.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = block.style.strokeWidth * scale * 2;
      ctx.strokeStyle = block.style.strokeColor;
      ctx.strokeText(line, textX, ly);
    }
    ctx.fillStyle = block.style.color;
    ctx.fillText(line, textX, ly);
  });

  ctx.restore();
}

export interface RenderPageOptions {
  page: ChapterPage;
  viewMode: ViewMode;
  targetWidth?: number;
  draftStroke?: BrushStroke | null;
}

/**
 * Renders a chapter page into an HTMLCanvasElement according to viewMode:
 * - 'original': base artwork (+ demo raw source bubbles if demo page)
 * - 'cleaned': base artwork + bubble cleaning + manual brush strokes (no translated text)
 * - 'translated': base artwork + cleaning + manual brush strokes + Russian typography
 */
export async function renderPageToCanvas(
  canvas: HTMLCanvasElement,
  options: RenderPageOptions
): Promise<{ width: number; height: number }> {
  const { page, viewMode, draftStroke } = options;
  const imgSrc = page.cleanPlateUrl || page.imageUrl;
  const img = await loadImage(imgSrc);

  const naturalW = img.naturalWidth || page.width || 900;
  const naturalH = img.naturalHeight || page.height || 1200;
  const outW = options.targetWidth ? Math.min(naturalW, options.targetWidth) : naturalW;
  const outH = Math.round((naturalH / naturalW) * outW);

  if (canvas.width !== outW || canvas.height !== outH) {
    canvas.width = outW;
    canvas.height = outH;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { width: outW, height: outH };

  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  // If this is a demo page with synthesized raw speech bubbles, render them onto the plate
  const isDemo = Boolean(page.demoRawBubbles && page.demoRawBubbles.length > 0);
  if (isDemo && page.demoRawBubbles) {
    for (const bubble of page.demoRawBubbles) {
      drawDemoBubble(ctx, bubble, outW, outH);
    }
  }

  if (viewMode === 'original') {
    return { width: outW, height: outH };
  }

  // Apply automatic/manual cleaning for each block
  const demoPlateImg = isDemo && page.cleanPlateUrl ? img : undefined;
  for (const block of page.blocks) {
    applyCleanRegion(ctx, block, outW, outH, demoPlateImg);
  }

  // Apply user's manual brush strokes
  for (const stroke of page.brushStrokes) {
    drawBrushStroke(ctx, stroke, outW, outH);
  }
  if (draftStroke) {
    drawBrushStroke(ctx, draftStroke, outW, outH);
  }

  if (viewMode === 'cleaned') {
    return { width: outW, height: outH };
  }

  // Render translated Russian typography
  for (const block of page.blocks) {
    drawBlockText(ctx, block, outW, outH);
  }

  return { width: outW, height: outH };
}

/**
 * Generates a base64 encoded raw image of the page (including demo bubbles if any)
 * to send directly to Gemini Vision OCR/Translation API.
 */
export async function exportRawPageBase64(page: ChapterPage): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const offscreen = document.createElement('canvas');
  await renderPageToCanvas(offscreen, { page, viewMode: 'original', targetWidth: 1200 });
  const dataUrl = offscreen.toDataURL('image/jpeg', 0.9);
  const commaIdx = dataUrl.indexOf(',');
  return {
    base64: dataUrl.slice(commaIdx + 1),
    mimeType: 'image/jpeg',
  };
}
