export interface ScrapedPageCandidate {
  id: string;
  index: number;
  url: string;
  fileName: string;
  sourceKind: 'img' | 'data-attr' | 'srcset' | 'script-json' | 'mangadex' | 'manual';
  selected: boolean;
}

export interface ParsedChapterResult {
  sourceUrl: string;
  siteType: 'mangadex' | 'html' | 'manual';
  seriesTitle: string;
  chapterNumber: string;
  pageTitle: string;
  pages: ScrapedPageCandidate[];
  warning?: string;
}

export interface DownloadHistoryEntry {
  id: string;
  seriesTitle: string;
  chapterNumber: string;
  sourceUrl: string;
  pageCount: number;
  pdfMode: 'original' | 'a4' | 'merged';
  fileName: string;
  createdAt: number;
}

const JUNK_PATH_PATTERNS = [
  /favicon/i,
  /apple-touch-icon/i,
  /\/icons?\//i,
  /\/logo/i,
  /logo[-_.]/i,
  /avatar/i,
  /gravatar/i,
  /emoji/i,
  /smilie/i,
  /sticker/i,
  /banner/i,
  /badge/i,
  /button/i,
  /spinner/i,
  /loading/i,
  /loader/i,
  /placeholder/i,
  /pixel\.gif/i,
  /1x1/i,
  /blank\./i,
  /discord/i,
  /patreon/i,
  /paypal/i,
  /ko-fi/i,
  /telegram/i,
  /doubleclick/i,
  /googlesyndication/i,
  /analytics/i,
  /ads?\//i,
  /\/promo/i,
  /\.svg(\?|$|#)/i,
  /\.ico(\?|$|#)/i,
  /thumb(nail)?s?\/(?:small|mini|xs)/i,
  /cover[-_.]?(small|thumb)/i,
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1)
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (mapped.includes('.')) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  // IPv6 checks
  if (ip.includes(':')) {
    if (ip === '::' || ip === '::1') return true;
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(ip)) return true;
    return false;
  }

  // IPv4 checks
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;

  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

export function validateExternalHttpUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Введите ссылку на главу манхвы.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Некорректная ссылка. Адрес должен начинаться с https:// или http://' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Поддерживаются только ссылки http:// и https://' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Ссылки с встроенным логином/паролем не поддерживаются.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'Доступ к локальным и служебным адресам запрещён.' };
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: 'Доступ к локальным и приватным IP-адресам запрещён.' };
    }
  }

  // Also reject numeric decimal/hex single-label IP tricks (e.g. http://2130706433/)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { ok: false, error: 'Недопустимый формат адреса сайта.' };
  }

  return { ok: true, url: parsed };
}

export function isAllowedImageContentType(rawContentType: string | null | undefined): boolean {
  if (!rawContentType) return false;
  const mime = rawContentType.split(';')[0].trim().toLowerCase();
  return ALLOWED_IMAGE_MIME_TYPES.has(mime);
}

export function parseChapterIdFromMangaDexUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (!/(^|\.)mangadex\.org$/i.test(u.hostname)) return null;
    const match = u.pathname.match(/\/chapter\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

export function extractAttribute(tag: string, attrName: string): string | null {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(regex);
  if (!match) return null;
  const raw = match[1] ?? match[2] ?? match[3] ?? '';
  return decodeHtmlEntities(raw.trim());
}

export function pickBestSrcFromSrcset(srcset: string): string | null {
  const parts = srcset
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let bestUrl = '';
  let bestScore = -1;

  for (const part of parts) {
    const tokens = part.split(/\s+/);
    const url = tokens[0];
    if (!url) continue;
    const descriptor = tokens[1] || '';
    let score = 0;
    if (descriptor.endsWith('w')) {
      score = parseFloat(descriptor) || 0;
    } else if (descriptor.endsWith('x')) {
      score = (parseFloat(descriptor) || 1) * 1000;
    } else {
      score = 1;
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }

  return bestUrl || null;
}

export function unescapeJsonUrl(raw: string): string {
  return raw
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\u003a/gi, ':')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u003f/gi, '?')
    .trim();
}

export function resolveCandidateUrl(raw: string, baseUrl: string): string | null {
  const cleaned = unescapeJsonUrl(decodeHtmlEntities(raw)).trim();
  if (!cleaned) return null;
  if (cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('javascript:')) {
    return null;
  }
  try {
    const resolved = cleaned.startsWith('//')
      ? new URL(`https:${cleaned}`)
      : new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function isLikelyJunkImageUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const full = `${u.hostname}${u.pathname}${u.search}`;
    for (const pattern of JUNK_PATH_PATTERNS) {
      if (pattern.test(full)) return true;
    }
    // Check explicit tiny dimension query params (e.g., ?w=32 or ?size=64)
    const wParam = Number(u.searchParams.get('w') || u.searchParams.get('width') || 0);
    const hParam = Number(u.searchParams.get('h') || u.searchParams.get('height') || 0);
    if ((wParam > 0 && wParam < 200) || (hParam > 0 && hParam < 200)) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function hasImageExtension(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return /\.(jpe?g|png|webp|avif|gif)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function deriveFileNameFromUrl(urlStr: string, index: number, totalDigits = 3): string {
  const pad = String(index + 1).padStart(totalDigits, '0');
  try {
    const u = new URL(urlStr);
    const base = u.pathname.split('/').pop() || '';
    const extMatch = base.match(/\.(jpe?g|png|webp|avif|gif)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
    const stem = base.replace(/\.(jpe?g|png|webp|avif|gif)$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 32);
    return stem ? `${pad}_${stem}.${ext}` : `page_${pad}.${ext}`;
  } catch {
    return `page_${pad}.jpg`;
  }
}

export function extractPageTitleFromHtml(html: string): string {
  const ogMatch = html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["'][^>]*>/i)
    || html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["'][^>]*>/i);
  if (ogMatch && ogMatch[1]) {
    return decodeHtmlEntities(ogMatch[1]).replace(/\s+/g, ' ').trim();
  }
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    return decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim();
  }
  return '';
}

export function detectAntiBotChallenge(html: string, status: number): boolean {
  const lower = html.toLowerCase();
  if ((status === 403 || status === 503 || status === 429) && (
    lower.includes('cloudflare')
    || lower.includes('cf-browser-verification')
    || lower.includes('challenge-platform')
    || lower.includes('ddos-guard')
    || lower.includes('just a moment')
    || lower.includes('attention required')
  )) {
    return true;
  }
  if (lower.includes('__cf_chl_opt') || lower.includes('cf-challenge-running')) {
    return true;
  }
  return false;
}

export function extractImagesFromHtml(
  html: string,
  baseUrl: string,
  options?: { includeUnknownExt?: boolean }
): ScrapedPageCandidate[] {
  const seen = new Set<string>();
  const rawList: Array<{ url: string; sourceKind: ScrapedPageCandidate['sourceKind'] }> = [];

  const pushUrl = (raw: string | null | undefined, sourceKind: ScrapedPageCandidate['sourceKind']) => {
    if (!raw) return;
    const resolved = resolveCandidateUrl(raw, baseUrl);
    if (!resolved) return;
    if (seen.has(resolved)) return;
    if (isLikelyJunkImageUrl(resolved)) return;
    if (!options?.includeUnknownExt && sourceKind === 'script-json' && !hasImageExtension(resolved)) {
      return;
    }
    seen.add(resolved);
    rawList.push({ url: resolved, sourceKind });
  };

  // 1. Parse <img> tags with lazy-loading attributes prioritized over placeholder src
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags) {
    const dataAttrs = [
      'data-full-url',
      'data-original',
      'data-lazy-src',
      'data-src',
      'data-url',
      'data-echo',
      'data-image',
      'data-pagespeed-lazy-src',
    ];
    let foundLazy = false;
    for (const attr of dataAttrs) {
      const val = extractAttribute(tag, attr);
      if (val && !val.startsWith('data:')) {
        pushUrl(val, 'data-attr');
        foundLazy = true;
        break;
      }
    }
    if (!foundLazy) {
      const srcset = extractAttribute(tag, 'data-srcset') || extractAttribute(tag, 'srcset');
      if (srcset) {
        const best = pickBestSrcFromSrcset(srcset);
        if (best) {
          pushUrl(best, 'srcset');
          continue;
        }
      }
      const src = extractAttribute(tag, 'src');
      if (src) pushUrl(src, 'img');
    }
  }

  // 2. Parse <source srcset="..."> tags inside <picture>
  const sourceTags = html.match(/<source\b[^>]*>/gi) || [];
  for (const tag of sourceTags) {
    const srcset = extractAttribute(tag, 'data-srcset') || extractAttribute(tag, 'srcset');
    if (srcset) {
      const best = pickBestSrcFromSrcset(srcset);
      if (best) pushUrl(best, 'srcset');
    }
  }

  // 3. Extract image arrays inside inline <script> blocks (e.g., reader JSON, Next.js, ts_reader)
  if (rawList.length < 3) {
    const scripts = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
    const jsonUrlRegex = /https?:\/\/[^"'<>\s\\)]+\.(?:jpe?g|png|webp|avif)(?:\?[^"'<>\s\\)]*)?/gi;
    for (const script of scripts) {
      const normalizedScript = unescapeJsonUrl(script);
      const matches = normalizedScript.match(jsonUrlRegex) || [];
      for (const m of matches) {
        pushUrl(m, 'script-json');
      }
    }
  }

  // Prefer the dominant CDN/image list if there are obvious reader pages vs stray site images
  const digits = Math.max(3, String(rawList.length).length);
  return rawList.map((item, idx) => ({
    id: `scan-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
    index: idx,
    url: item.url,
    fileName: deriveFileNameFromUrl(item.url, idx, digits),
    sourceKind: item.sourceKind,
    selected: true,
  }));
}

export function extractDirectImageUrlsFromText(text: string): ScrapedPageCandidate[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const line of lines) {
    const matches = line.match(/https?:\/\/[^\s"'<>]+/gi);
    if (!matches) continue;
    for (const m of matches) {
      const cleaned = m.replace(/[),.;]+$/, '');
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        urls.push(cleaned);
      }
    }
  }

  const digits = Math.max(3, String(urls.length).length);
  return urls.map((url, idx) => ({
    id: `manual-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
    index: idx,
    url,
    fileName: deriveFileNameFromUrl(url, idx, digits),
    sourceKind: 'manual',
    selected: true,
  }));
}

export function inferChapterMetaFromTitleAndUrl(
  rawTitle: string,
  rawUrl: string
): { seriesTitle: string; chapterNumber: string } {
  const cleanedTitle = rawTitle
    .replace(/\s*[|–—•·]\s*(читать.*|read.*|онлайн.*|online.*|mangadex|remanga|mangalib|webtoons?.*)$/i, '')
    .replace(/\bчитать\s+онлайн\b/gi, '')
    .replace(/\bread\s+online\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Extract chapter number from title (Russian & English patterns)
  let chapterNumber = '';
  const chTitleMatch =
    cleanedTitle.match(/(?:глава|гл\.?|chapter|chap\.?|ch\.?|ep\.?|эпизод)\s*[-:#]?\s*(\d+(?:\.\d+)?)/i)
    || cleanedTitle.match(/#\s*(\d+(?:\.\d+)?)/);
  if (chTitleMatch?.[1]) {
    chapterNumber = chTitleMatch[1];
  } else {
    // Fallback to URL path
    const chUrlMatch = rawUrl.match(/(?:chapter|ch|glava|v\d+[-_]c|ep)[-_/:]?(\d+(?:\.\d+)?)/i);
    if (chUrlMatch?.[1]) {
      chapterNumber = chUrlMatch[1];
    }
  }

  let seriesTitle = cleanedTitle
    .replace(/[-–—:|]?\s*(?:том|vol\.?|volume)\s*\d+\s*/gi, ' ')
    .replace(/[-–—:|]?\s*(?:глава|гл\.?|chapter|chap\.?|ch\.?|ep\.?|эпизод)\s*[-:#]?\s*\d+(?:\.\d+)?.*$/i, '')
    .replace(/[-–—:|]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!seriesTitle) {
    try {
      const u = new URL(rawUrl);
      const slug = u.pathname
        .split('/')
        .filter((seg) => seg && !/^(read|manga|manhwa|chapter|ch|viewer|ru|en|comic|\d+)$/i.test(seg))[0];
      if (slug) {
        seriesTitle = decodeURIComponent(slug).replace(/[-_]+/g, ' ').trim();
      }
    } catch {
      // ignore
    }
  }

  return {
    seriesTitle: seriesTitle || 'Манхва',
    chapterNumber: chapterNumber || '1',
  };
}

export function buildPdfFileName(seriesTitle: string, chapterNumber: string, suffix?: string): string {
  const safeSeries = seriesTitle
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64) || 'manhwa';
  const safeCh = chapterNumber.trim().replace(/[^0-9A-Za-z._-]+/g, '_') || '1';
  const safeSuffix = suffix ? `_${suffix.replace(/[^0-9A-Za-zА-Яа-яЁё_-]+/g, '_')}` : '';
  return `${safeSeries}_ch${safeCh}${safeSuffix}.pdf`;
}

export function parseBatchUrlList(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const validated = validateExternalHttpUrl(trimmed);
    if (validated.ok && !seen.has(validated.url.toString())) {
      seen.add(validated.url.toString());
      result.push(validated.url.toString());
    }
  }
  return result;
}

export function computeSplitHeights(
  width: number,
  height: number,
  maxSliceHeight: number
): Array<{ sy: number; sh: number }> {
  if (height <= maxSliceHeight || maxSliceHeight <= 0 || width <= 0) {
    return [{ sy: 0, sh: height }];
  }
  const slices: Array<{ sy: number; sh: number }> = [];
  let y = 0;
  while (y < height) {
    const remaining = height - y;
    const sh = Math.min(maxSliceHeight, remaining);
    slices.push({ sy: y, sh });
    y += sh;
  }
  return slices;
}
