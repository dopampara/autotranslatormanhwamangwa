import type { ChapterMeta, ChapterPage, GlossaryEntry, ProjectData } from '../types';

export function sanitizeFilename(name: string): string {
  return name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80) || 'chapter';
}

export function padPageNumber(index: number, total: number): string {
  const digits = Math.max(3, String(total).length);
  return String(index + 1).padStart(digits, '0');
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildComicInfoXml(meta: ChapterMeta, pageCount: number): string {
  const mangaFlag = meta.readingDirection === 'rtl' ? 'YesAndRightToLeft' : 'No';
  return `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <Title>${escapeXml(meta.chapterTitle || `Глава ${meta.chapterNumber}`)}</Title>
  <Series>${escapeXml(meta.seriesTitle)}</Series>
  <Number>${escapeXml(meta.chapterNumber)}</Number>
  <PageCount>${pageCount}</PageCount>
  <LanguageISO>${escapeXml(meta.targetLang)}</LanguageISO>
  <Manga>${mangaFlag}</Manga>
  <Notes>Translated with InkShift Studio</Notes>
</ComicInfo>`;
}

export function buildTranslationScriptText(meta: ChapterMeta, pages: ChapterPage[]): string {
  const header = `${meta.seriesTitle} — Глава ${meta.chapterNumber}${meta.chapterTitle ? `: ${meta.chapterTitle}` : ''}\n${'='.repeat(56)}\n\n`;
  const body = pages
    .map((page, idx) => {
      const blocks = [...page.blocks]
        .sort((a, b) => a.order - b.order)
        .map((b) => {
          const orig = b.originalText.replace(/\n/g, ' / ');
          const trans = b.translatedText.replace(/\n/g, ' / ');
          return `  [${b.order}] (${b.type}) ${trans}\n       Оригинал: ${orig}`;
        })
        .join('\n\n');
      return `--- Страница ${idx + 1} (${page.fileName}) ---\n\n${blocks || '  (нет текстовых блоков)'}`;
    })
    .join('\n\n');
  return header + body + '\n';
}

export function serializeProject(
  meta: ChapterMeta,
  pages: ChapterPage[],
  glossary: GlossaryEntry[]
): string {
  const payload: ProjectData = {
    version: 1,
    meta,
    pages,
    glossary,
    savedAt: Date.now(),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectJson(raw: string): ProjectData {
  const data = JSON.parse(raw) as Partial<ProjectData>;
  if (!data || typeof data !== 'object' || !data.meta || !Array.isArray(data.pages)) {
    throw new Error('Неверный формат файла проекта InkShift.');
  }
  return {
    version: Number(data.version || 1),
    meta: data.meta,
    pages: data.pages,
    glossary: Array.isArray(data.glossary) ? data.glossary : [],
    savedAt: typeof data.savedAt === 'number' ? data.savedAt : Date.now(),
  };
}
