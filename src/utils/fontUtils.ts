export interface AppSettings {
  autoMatchFontsOnScan: boolean;
  useGlossaryOnTranslate: boolean;
  translateSfxByDefault: boolean;
  defaultCleanMode: 'inpaint' | 'auto' | 'solid' | 'blur' | 'none';
  defaultCleanPadding: number;
  defaultCleanFeather: number;
  defaultDialogueFont: string;
  defaultNarrationFont: string;
  defaultSfxFont: string;
  defaultAutoFit: boolean;
  defaultUppercase: boolean;
  defaultLineHeight: number;
  defaultExportFormat: 'pdf' | 'cbz' | 'png-zip' | 'png-current';
  defaultPdfPageSize: 'original' | 'a4';
  defaultPdfQuality: number;
  filenameTemplate: string;
  showCanvasGrid: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  autoMatchFontsOnScan: false,
  useGlossaryOnTranslate: true,
  translateSfxByDefault: true,
  defaultCleanMode: 'inpaint',
  defaultCleanPadding: 12,
  defaultCleanFeather: 4,
  defaultDialogueFont: 'Montserrat',
  defaultNarrationFont: 'Comfortaa',
  defaultSfxFont: 'Montserrat',
  defaultAutoFit: true,
  defaultUppercase: true,
  defaultLineHeight: 1.18,
  defaultExportFormat: 'pdf',
  defaultPdfPageSize: 'original',
  defaultPdfQuality: 0.9,
  filenameTemplate: '{series}_ch{chapter}',
  showCanvasGrid: true,
};

export interface FontLibraryItem {
  id: string;
  family: string;
  label: string;
  category: 'comic' | 'sans' | 'serif' | 'handwriting' | 'display';
  source: 'builtin' | 'ai' | 'manual';
  reason?: string;
  hasCyrillic: boolean;
  addedAt?: number;
  sourceUrl?: string;
}

export const BUILTIN_FONTS: FontLibraryItem[] = [
  {
    id: 'Montserrat',
    family: 'Montserrat',
    label: 'Montserrat (Комикс / Классика)',
    category: 'comic',
    source: 'builtin',
    hasCyrillic: true,
  },
  {
    id: 'Comfortaa',
    family: 'Comfortaa',
    label: 'Comfortaa (Мягкий / Диалоги)',
    category: 'sans',
    source: 'builtin',
    hasCyrillic: true,
  },
  {
    id: 'Roboto Condensed',
    family: 'Roboto Condensed',
    label: 'Roboto Condensed (Узкий / Баблы)',
    category: 'comic',
    source: 'builtin',
    hasCyrillic: true,
  },
  {
    id: 'Bad Script',
    family: 'Bad Script',
    label: 'Bad Script (Рукописный / Мысли)',
    category: 'handwriting',
    source: 'builtin',
    hasCyrillic: true,
  },
  {
    id: 'Caveat',
    family: 'Caveat',
    label: 'Caveat (Живой / Звуки и заметки)',
    category: 'handwriting',
    source: 'builtin',
    hasCyrillic: true,
  },
];

export function sanitizeFontFamily(raw: string): string {
  return raw
    .trim()
    .replace(/['"`<>\\;{}()]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

export function buildGoogleFontCssUrl(family: string): string {
  const safe = sanitizeFontFamily(family);
  const encoded = encodeURIComponent(safe).replace(/%20/g, '+');
  return `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,700;1,400;1,700&subset=cyrillic,latin&display=swap`;
}

export function buildGoogleFontSimpleCssUrl(family: string): string {
  const safe = sanitizeFontFamily(family);
  const encoded = encodeURIComponent(safe).replace(/%20/g, '+');
  return `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`;
}

export function hasCyrillicUnicodeRange(cssText: string): boolean {
  // Google Fonts annotates Cyrillic blocks with /* cyrillic */ or unicode-range containing U+0400..04FF / U+0301
  return /\/\*\s*cyrillic(?:-ext)?\s*\*\//i.test(cssText) || /U\+0400|U\+0401|U\+0301|U\+04[0-9A-F]{2}/i.test(cssText);
}

/**
 * Safely extract a JSON object from an LLM text response that may include markdown fences or prose.
 */
export function extractJsonObject<T = Record<string, unknown>>(text: string): T | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Direct parse
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // continue
  }

  // Code fence ```json ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as T;
    } catch {
      // continue
    }
  }

  // First balanced {...} block
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as T;
    } catch {
      return null;
    }
  }

  return null;
}

export function mergeFontLibraries(
  base: FontLibraryItem[],
  incoming: FontLibraryItem[]
): FontLibraryItem[] {
  const map = new Map<string, FontLibraryItem>();
  for (const item of base) {
    map.set(item.family.toLowerCase(), item);
  }
  for (const item of incoming) {
    const key = item.family.toLowerCase();
    if (!map.has(key)) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

export function formatFilenameFromTemplate(
  template: string,
  seriesTitle: string,
  chapterNumber: string
): string {
  const cleanSeries = (seriesTitle || 'chapter').trim();
  const cleanChap = (chapterNumber || '01').trim();
  const raw = (template || '{series}_ch{chapter}')
    .replace(/\{series\}/gi, cleanSeries)
    .replace(/\{chapter\}/gi, cleanChap);
  return raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80) || 'chapter';
}

export function filterBlocksBySfxPreference<T extends { type: string }>(
  blocks: T[],
  translateSfx: boolean
): T[] {
  if (translateSfx) return blocks;
  return blocks.filter((b) => b.type !== 'sfx');
}
