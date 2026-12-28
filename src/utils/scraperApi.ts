import { jsPDF } from 'jspdf';
import {
  buildPdfFileName,
  computeSplitHeights,
  type DownloadHistoryEntry,
  type ParsedChapterResult,
  type ScrapedPageCandidate,
} from './scraperParser';
import { loadImage } from './canvasRenderer';

export interface DownloadedScanItem {
  fileName: string;
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
}

export interface PdfBuildOptions {
  seriesTitle: string;
  chapterNumber: string;
  pageSizeMode: 'original' | 'a4';
  quality: number; // 0.65..0.96
  splitTallWebtoons: boolean;
  maxSliceHeight?: number; // px
  marginPt?: number;
  fileNameOverride?: string;
}

export async function parseChapterUrlApi(url: string, useDataSaver = false): Promise<ParsedChapterResult> {
  const response = await fetch('/api/scrape/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, useDataSaver }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<ParsedChapterResult> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Ошибка сервера при разборе ссылки (HTTP ${response.status}).`);
  }

  return {
    sourceUrl: data.sourceUrl || url,
    siteType: data.siteType || 'html',
    seriesTitle: data.seriesTitle || 'Манхва',
    chapterNumber: data.chapterNumber || '1',
    pageTitle: data.pageTitle || '',
    pages: Array.isArray(data.pages) ? data.pages : [],
    warning: data.warning,
  };
}

export async function downloadScanImageApi(
  url: string,
  referer?: string
): Promise<{ dataUrl: string; mimeType: string; bytes: number }> {
  const response = await fetch('/api/scrape/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, referer }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    dataUrl?: string;
    mimeType?: string;
    bytes?: number;
    error?: string;
  };
  if (!response.ok || !data.dataUrl) {
    throw new Error(data.error || `Не удалось скачать изображение (HTTP ${response.status}).`);
  }
  return {
    dataUrl: data.dataUrl,
    mimeType: data.mimeType || 'image/jpeg',
    bytes: data.bytes || 0,
  };
}

export function buildProxyPreviewUrl(imageUrl: string, referer?: string): string {
  const params = new URLSearchParams({ url: imageUrl });
  if (referer) params.set('referer', referer);
  return `/api/scrape/image-proxy?${params.toString()}`;
}

export async function downloadSelectedScans(
  pages: ScrapedPageCandidate[],
  referer: string | undefined,
  onProgress?: (done: number, total: number, fileName: string) => void,
  concurrency = 3,
  signal?: AbortSignal
): Promise<{ items: DownloadedScanItem[]; failed: Array<{ url: string; fileName: string; reason: string }> }> {
  const results: Array<DownloadedScanItem | null> = new Array(pages.length).fill(null);
  const failed: Array<{ url: string; fileName: string; reason: string }> = [];
  let completed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < pages.length) {
      if (signal?.aborted) break;
      const idx = cursor++;
      const page = pages[idx];
      try {
        const fetched = await downloadScanImageApi(page.url, referer);
        const img = await loadImage(fetched.dataUrl);
        results[idx] = {
          fileName: page.fileName,
          dataUrl: fetched.dataUrl,
          width: img.naturalWidth || 900,
          height: img.naturalHeight || 1200,
          bytes: fetched.bytes,
        };
      } catch (err) {
        failed.push({
          url: page.url,
          fileName: page.fileName,
          reason: err instanceof Error ? err.message : 'Ошибка скачивания',
        });
      } finally {
        completed++;
        onProgress?.(completed, pages.length, page.fileName);
      }
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), pages.length) }, () => worker());
  await Promise.all(workers);

  return {
    items: results.filter((x): x is DownloadedScanItem => x !== null),
    failed,
  };
}

export async function buildAndSavePdfFromScans(
  items: DownloadedScanItem[],
  options: PdfBuildOptions,
  onProgress?: (current: number, total: number) => void
): Promise<{ fileName: string; pageCount: number; pdfPageCount: number }> {
  if (items.length === 0) {
    throw new Error('Нет скачанных страниц для сборки PDF.');
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Браузер не поддерживает обработку изображений на Canvas.');
  }

  const maxSliceHeight = options.maxSliceHeight ?? 3200;
  let pdf: jsPDF | null = null;
  let pdfPageCount = 0;

  for (let i = 0; i < items.length; i++) {
    onProgress?.(i + 1, items.length);
    const item = items[i];
    const img = await loadImage(item.dataUrl);
    const width = img.naturalWidth || item.width || 900;
    const height = img.naturalHeight || item.height || 1200;

    const slices = options.splitTallWebtoons
      ? computeSplitHeights(width, height, maxSliceHeight)
      : [{ sy: 0, sh: height }];

    for (const slice of slices) {
      canvas.width = width;
      canvas.height = slice.sh;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, slice.sh);
      ctx.drawImage(img, 0, slice.sy, width, slice.sh, 0, 0, width, slice.sh);
      const jpegDataUrl = canvas.toDataURL('image/jpeg', options.quality);

      if (options.pageSizeMode === 'original') {
        const orientation = width > slice.sh ? 'landscape' : 'portrait';
        if (!pdf) {
          pdf = new jsPDF({
            orientation,
            unit: 'px',
            format: [width, slice.sh],
            hotfixes: ['px_scaling'],
          });
        } else {
          pdf.addPage([width, slice.sh], orientation);
        }
        pdf.addImage(jpegDataUrl, 'JPEG', 0, 0, width, slice.sh);
      } else {
        const pageW = 595.28; // A4 width pt
        const pageH = 841.89; // A4 height pt
        const margin = Math.max(0, Math.min(40, options.marginPt ?? 0));
        const availW = pageW - margin * 2;
        const availH = pageH - margin * 2;
        if (!pdf) {
          pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
        } else {
          pdf.addPage('a4', 'portrait');
        }
        const scale = Math.min(availW / width, availH / slice.sh);
        const drawW = width * scale;
        const drawH = slice.sh * scale;
        const offsetX = (pageW - drawW) / 2;
        const offsetY = (pageH - drawH) / 2;
        pdf.setFillColor(255, 255, 255);
        pdf.rect(0, 0, pageW, pageH, 'F');
        pdf.addImage(jpegDataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);
      }
      pdfPageCount++;
    }
  }

  if (!pdf) {
    throw new Error('Не удалось создать PDF-документ.');
  }

  pdf.setProperties({
    title: `${options.seriesTitle} — Глава ${options.chapterNumber}`,
    creator: 'InkShift PDF Downloader',
  });

  const fileName = options.fileNameOverride || buildPdfFileName(options.seriesTitle, options.chapterNumber);
  pdf.save(fileName);

  return { fileName, pageCount: items.length, pdfPageCount };
}

const HISTORY_STORAGE_KEY = 'inkshift_pdf_history_v1';

export function loadDownloadHistory(): DownloadHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DownloadHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveDownloadHistory(entries: DownloadHistoryEntry[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(entries.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}
