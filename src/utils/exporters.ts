import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { ChapterMeta, ChapterPage, GlossaryEntry } from '../types';
import { renderPageToCanvas } from './canvasRenderer';
import {
  buildComicInfoXml,
  buildTranslationScriptText,
  padPageNumber,
  sanitizeFilename,
  serializeProject,
} from './exportFormatters';
import { formatFilenameFromTemplate } from './fontUtils';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Не удалось сформировать изображение.'));
      },
      mime,
      quality
    );
  });
}

export async function exportSinglePagePng(
  page: ChapterPage,
  meta: ChapterMeta,
  filenameTemplate?: string
): Promise<void> {
  if (document.fonts?.ready) await document.fonts.ready;
  const canvas = document.createElement('canvas');
  await renderPageToCanvas(canvas, { page, viewMode: 'translated' });
  const blob = await canvasToBlob(canvas, 'image/png');
  const stem = formatFilenameFromTemplate(filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
  const base = sanitizeFilename(`${stem}_${padPageNumber(page.index, 10)}`);
  triggerDownload(blob, `${base}.png`);
}

export async function exportAllPagesPngZip(
  pages: ChapterPage[],
  meta: ChapterMeta,
  onProgress?: (current: number, total: number) => void,
  filenameTemplate?: string
): Promise<void> {
  if (document.fonts?.ready) await document.fonts.ready;
  const zip = new JSZip();
  const canvas = document.createElement('canvas');

  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i + 1, pages.length);
    await renderPageToCanvas(canvas, { page: pages[i], viewMode: 'translated' });
    const blob = await canvasToBlob(canvas, 'image/png');
    zip.file(`${padPageNumber(i, pages.length)}.png`, blob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const stem = formatFilenameFromTemplate(filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
  const name = sanitizeFilename(`${stem}_PNG`);
  triggerDownload(zipBlob, `${name}.zip`);
}

export async function exportChapterCbz(
  pages: ChapterPage[],
  meta: ChapterMeta,
  onProgress?: (current: number, total: number) => void,
  filenameTemplate?: string
): Promise<void> {
  if (document.fonts?.ready) await document.fonts.ready;
  const zip = new JSZip();
  zip.file('ComicInfo.xml', buildComicInfoXml(meta, pages.length));

  const canvas = document.createElement('canvas');
  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i + 1, pages.length);
    await renderPageToCanvas(canvas, { page: pages[i], viewMode: 'translated' });
    const blob = await canvasToBlob(canvas, 'image/png');
    zip.file(`${padPageNumber(i, pages.length)}.png`, blob);
  }

  const cbzBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const stem = formatFilenameFromTemplate(filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
  const name = sanitizeFilename(stem);
  triggerDownload(cbzBlob, `${name}.cbz`);
}

export interface PdfExportOptions {
  pageSizeMode: 'original' | 'a4';
  quality: number; // 0.6..0.95
  filenameTemplate?: string;
}

export async function exportChapterPdf(
  pages: ChapterPage[],
  meta: ChapterMeta,
  options: PdfExportOptions,
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  if (pages.length === 0) return;
  if (document.fonts?.ready) await document.fonts.ready;

  const canvas = document.createElement('canvas');
  let pdf: jsPDF | null = null;

  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i + 1, pages.length);
    const { width, height } = await renderPageToCanvas(canvas, { page: pages[i], viewMode: 'translated' });
    const dataUrl = canvas.toDataURL('image/jpeg', options.quality);

    if (options.pageSizeMode === 'original') {
      const orientation = width > height ? 'landscape' : 'portrait';
      if (!pdf) {
        pdf = new jsPDF({ orientation, unit: 'px', format: [width, height], hotfixes: ['px_scaling'] });
      } else {
        pdf.addPage([width, height], orientation);
      }
      pdf.addImage(dataUrl, 'JPEG', 0, 0, width, height);
    } else {
      const pageW = 595.28; // A4 pt width
      const pageH = 841.89; // A4 pt height
      if (!pdf) {
        pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      } else {
        pdf.addPage('a4', 'portrait');
      }
      const scale = Math.min(pageW / width, pageH / height);
      const drawW = width * scale;
      const drawH = height * scale;
      const offsetX = (pageW - drawW) / 2;
      const offsetY = (pageH - drawH) / 2;
      pdf.setFillColor(255, 255, 255);
      pdf.rect(0, 0, pageW, pageH, 'F');
      pdf.addImage(dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH);
    }
  }

  if (pdf) {
    const stem = formatFilenameFromTemplate(options.filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
    const name = sanitizeFilename(stem);
    pdf.save(`${name}.pdf`);
  }
}

export function exportScriptTxt(meta: ChapterMeta, pages: ChapterPage[], filenameTemplate?: string) {
  const txt = buildTranslationScriptText(meta, pages);
  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
  const stem = formatFilenameFromTemplate(filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
  const name = sanitizeFilename(`${stem}_script`);
  triggerDownload(blob, `${name}.txt`);
}

export function exportProjectJsonFile(
  meta: ChapterMeta,
  pages: ChapterPage[],
  glossary: GlossaryEntry[],
  filenameTemplate?: string
) {
  const json = serializeProject(meta, pages, glossary);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const stem = formatFilenameFromTemplate(filenameTemplate || '{series}_ch{chapter}', meta.seriesTitle, meta.chapterNumber);
  const name = sanitizeFilename(`${stem}_inkshift`);
  triggerDownload(blob, `${name}.json`);
}

export async function importImagesFromArchive(file: File): Promise<{ fileName: string; dataUrl: string }[]> {
  const zip = await JSZip.loadAsync(file);
  const imageEntries = Object.values(zip.files)
    .filter((entry) => !entry.dir && /\.(png|jpe?g|webp)$/i.test(entry.name) && !entry.name.includes('__MACOSX'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const results: { fileName: string; dataUrl: string }[] = [];
  for (const entry of imageEntries) {
    const ext = entry.name.split('.').pop()?.toLowerCase() || 'png';
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    const base64 = await entry.async('base64');
    results.push({
      fileName: entry.name.split('/').pop() || entry.name,
      dataUrl: `data:${mime};base64,${base64}`,
    });
  }
  return results;
}
