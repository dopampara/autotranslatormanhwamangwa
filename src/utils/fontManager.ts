import type {
  ChapterPage,
  ModelId,
  NormalizedBox,
  TargetLang,
  BlockType,
} from '../types';
import { renderPageToCanvas } from './canvasRenderer';
import { normalizedToPixelRect } from './geometry';
import {
  buildGoogleFontCssUrl,
  sanitizeFontFamily,
  type FontLibraryItem,
} from './fontUtils';

const loadedFamilies = new Set<string>([
  'Montserrat',
  'Comfortaa',
  'Roboto Condensed',
  'Bad Script',
  'Caveat',
]);

/**
 * Dynamically injects a Google Fonts stylesheet and waits until the font is ready for Canvas rendering.
 */
export async function loadAndRegisterFont(family: string, customCssUrl?: string): Promise<boolean> {
  const clean = sanitizeFontFamily(family);
  if (!clean) return false;

  const linkId = `inkshift-font-${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const href = customCssUrl || buildGoogleFontCssUrl(clean);

  if (!document.getElementById(linkId)) {
    const link = document.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }

  try {
    if (document.fonts) {
      await Promise.allSettled([
        document.fonts.load(`400 24px "${clean}"`),
        document.fonts.load(`700 24px "${clean}"`),
      ]);
      await document.fonts.ready;
    }
    loadedFamilies.add(clean);
    return true;
  } catch {
    return false;
  }
}

export async function preloadFontLibrary(fonts: FontLibraryItem[]): Promise<void> {
  const custom = fonts.filter((f) => f.source !== 'builtin');
  await Promise.allSettled(custom.map((f) => loadAndRegisterFont(f.family)));
}

export function isFontLoaded(family: string): boolean {
  return loadedFamilies.has(sanitizeFontFamily(family));
}

/**
 * Crop a specific speech bubble / SFX region from the RAW original scan as base64 JPEG
 * so Gemini can visually inspect the original lettering style and match similar fonts.
 */
export async function cropBlockImageBase64(
  page: ChapterPage,
  box: NormalizedBox
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const fullCanvas = document.createElement('canvas');
  const dims = await renderPageToCanvas(fullCanvas, {
    page,
    viewMode: 'original',
    targetWidth: 1000,
  });

  const rect = normalizedToPixelRect(box, dims.width, dims.height);
  const padX = Math.max(16, rect.width * 0.14);
  const padY = Math.max(16, rect.height * 0.18);

  const sx = Math.max(0, Math.floor(rect.x - padX));
  const sy = Math.max(0, Math.floor(rect.y - padY));
  const sw = Math.min(dims.width - sx, Math.ceil(rect.width + padX * 2));
  const sh = Math.min(dims.height - sy, Math.ceil(rect.height + padY * 2));

  const cropCanvas = document.createElement('canvas');
  const targetW = Math.max(120, Math.min(640, sw));
  const targetH = Math.max(60, Math.round((sh / Math.max(1, sw)) * targetW));
  cropCanvas.width = targetW;
  cropCanvas.height = targetH;

  const ctx = cropCanvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
  }

  const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.92);
  return {
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    mimeType: 'image/jpeg',
  };
}

export interface FontMatchCandidate {
  family: string;
  category: 'comic' | 'sans' | 'serif' | 'handwriting' | 'display';
  reason: string;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  hasCyrillic: boolean;
  cssUrl: string;
  sourceUrl: string;
}

export interface MatchFontResponse {
  modelUsed: ModelId;
  visualAnalysis: string;
  matches: FontMatchCandidate[];
  sources: Array<{ url: string; title?: string }>;
}

export async function requestAiFontMatch(params: {
  page: ChapterPage;
  box: NormalizedBox;
  blockType: BlockType;
  originalText: string;
  translatedText: string;
  targetLang: TargetLang;
  modelId: ModelId;
}): Promise<MatchFontResponse> {
  const { base64, mimeType } = await cropBlockImageBase64(params.page, params.box);
  const response = await fetch('/api/match-font', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
      blockType: params.blockType,
      originalText: params.originalText,
      translatedText: params.translatedText,
      targetLang: params.targetLang,
      modelId: params.modelId,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<MatchFontResponse> & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || `Ошибка подбора шрифта (${response.status})`);
  }
  return {
    modelUsed: data.modelUsed || params.modelId,
    visualAnalysis: data.visualAnalysis || '',
    matches: Array.isArray(data.matches) ? data.matches : [],
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export async function verifyAndAddGoogleFont(family: string): Promise<{
  family: string;
  hasCyrillic: boolean;
  cssUrl: string;
}> {
  const response = await fetch('/api/verify-font', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ family }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    family?: string;
    hasCyrillic?: boolean;
    cssUrl?: string;
    error?: string;
  };
  if (!response.ok || !data.family) {
    throw new Error(data.error || `Шрифт «${family}» не найден.`);
  }
  await loadAndRegisterFont(data.family, data.cssUrl);
  return {
    family: data.family,
    hasCyrillic: Boolean(data.hasCyrillic),
    cssUrl: data.cssUrl || buildGoogleFontCssUrl(data.family),
  };
}

export function triggerFontFileDownload(family: string) {
  const safe = sanitizeFontFamily(family);
  if (!safe) return;
  const url = `/api/font-download?family=${encodeURIComponent(safe)}`;
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safe.replace(/\s+/g, '_')}.ttf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
