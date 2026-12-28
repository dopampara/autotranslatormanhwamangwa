import { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FileCode2,
  FileImage,
  FileText,
  Loader2,
  X,
} from 'lucide-react';
import type { ChapterMeta, ChapterPage, GlossaryEntry } from '../types';
import {
  exportAllPagesPngZip,
  exportChapterCbz,
  exportChapterPdf,
  exportProjectJsonFile,
  exportScriptTxt,
  exportSinglePagePng,
} from '../utils/exporters';
import type { AppSettings } from '../utils/fontUtils';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  meta: ChapterMeta;
  pages: ChapterPage[];
  activePage: ChapterPage | null;
  glossary: GlossaryEntry[];
  settings?: AppSettings;
}

type ExportFormat = 'pdf' | 'cbz' | 'png-zip' | 'png-current' | 'txt' | 'json';

export function ExportModal({
  isOpen,
  onClose,
  meta,
  pages,
  activePage,
  glossary,
  settings,
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>(settings?.defaultExportFormat || 'pdf');
  const [pdfPageSize, setPdfPageSize] = useState<'original' | 'a4'>(settings?.defaultPdfPageSize || 'original');
  const [pdfQuality, setPdfQuality] = useState(settings?.defaultPdfQuality ?? 0.9);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && settings) {
      setFormat(settings.defaultExportFormat);
      setPdfPageSize(settings.defaultPdfPageSize);
      setPdfQuality(settings.defaultPdfQuality);
      setDoneMsg(null);
      setErrorMsg(null);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleExport = async () => {
    setExporting(true);
    setErrorMsg(null);
    setDoneMsg(null);
    setProgress(null);

    try {
      const tpl = settings?.filenameTemplate;
      if (format === 'pdf') {
        await exportChapterPdf(
          pages,
          meta,
          { pageSizeMode: pdfPageSize, quality: pdfQuality, filenameTemplate: tpl },
          (current, total) => setProgress({ current, total })
        );
        setDoneMsg(`PDF-глава (${pages.length} стр.) успешно сохранена.`);
      } else if (format === 'cbz') {
        await exportChapterCbz(pages, meta, (current, total) => setProgress({ current, total }), tpl);
        setDoneMsg(`Архив CBZ с метаданными ComicInfo.xml сохранен.`);
      } else if (format === 'png-zip') {
        await exportAllPagesPngZip(pages, meta, (current, total) => setProgress({ current, total }), tpl);
        setDoneMsg(`ZIP-архив с ${pages.length} PNG-страницами сохранен.`);
      } else if (format === 'png-current' && activePage) {
        await exportSinglePagePng(activePage, meta, tpl);
        setDoneMsg(`Страница ${activePage.index + 1} сохранена в PNG.`);
      } else if (format === 'txt') {
        exportScriptTxt(meta, pages, tpl);
        setDoneMsg('Текстовый сценарий перевода сохранен.');
      } else if (format === 'json') {
        exportProjectJsonFile(meta, pages, glossary, tpl);
        setDoneMsg('Файл проекта InkShift (.json) сохранен.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось выполнить экспорт.');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const options: { id: ExportFormat; title: string; subtitle: string; icon: typeof FileText; disabled?: boolean }[] = [
    {
      id: 'pdf',
      title: 'PDF-глава',
      subtitle: 'Многостраничный документ с сохранением пропорций вебтуна или формата A4',
      icon: FileText,
      disabled: pages.length === 0,
    },
    {
      id: 'cbz',
      title: 'CBZ-архив',
      subtitle: 'Стандарт для читалок (Mihon, YACReader, Calibre) + ComicInfo.xml',
      icon: Archive,
      disabled: pages.length === 0,
    },
    {
      id: 'png-zip',
      title: 'Все страницы (PNG в ZIP)',
      subtitle: 'Архив всех готовых страниц в максимальном качестве без потерь',
      icon: FileImage,
      disabled: pages.length === 0,
    },
    {
      id: 'png-current',
      title: 'Текущая страница (PNG)',
      subtitle: activePage ? `Только страница ${activePage.index + 1}: ${activePage.fileName}` : 'Нет активной страницы',
      icon: FileImage,
      disabled: !activePage,
    },
    {
      id: 'txt',
      title: 'Сценарий перевода (TXT)',
      subtitle: 'Упорядоченный список реплик и оригиналов для корректора',
      icon: FileText,
      disabled: pages.length === 0,
    },
    {
      id: 'json',
      title: 'Проект InkShift (JSON)',
      subtitle: 'Все слои, шрифты, координаты и глоссарий для продолжения работы',
      icon: FileCode2,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[#2C3340] bg-[#161920] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#262B36] px-6 py-4">
          <div>
            <h2 id="export-modal-title" className="text-base font-bold text-white">
              Экспорт главы
            </h2>
            <p className="mt-0.5 text-xs text-[#8E97A8]">
              {meta.seriesTitle} · Глава {meta.chapterNumber} · {pages.length} стр.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно экспорта"
            className="rounded-md p-1.5 text-[#8E97A8] transition-colors hover:bg-[#232833] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.map((opt) => {
              const Icon = opt.icon;
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => {
                    setFormat(opt.id);
                    setDoneMsg(null);
                    setErrorMsg(null);
                  }}
                  className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? 'border-[#E85D3F] bg-[#E85D3F]/10'
                      : 'border-[#262B36] bg-[#12151B] hover:border-[#3A4150]'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${active ? 'text-[#E85D3F]' : 'text-[#8E97A8]'}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white">{opt.title}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#8E97A8]">
                      {opt.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Format-specific settings */}
          {format === 'pdf' && (
            <div className="space-y-3 border-t border-[#262B36] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#CBD2DF]">Размер страниц PDF</span>
                <div className="flex rounded-md bg-[#0F1115] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPdfPageSize('original')}
                    className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                      pdfPageSize === 'original' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                    }`}
                  >
                    По оригиналу (Манхва)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfPageSize('a4')}
                    className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                      pdfPageSize === 'a4' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                    }`}
                  >
                    Формат A4
                  </button>
                </div>
              </div>
              <label className="flex items-center justify-between gap-4 text-xs text-[#CBD2DF]">
                <span>Качество сжатия JPEG</span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0.65}
                    max={0.96}
                    step={0.01}
                    value={pdfQuality}
                    onChange={(e) => setPdfQuality(Number(e.target.value))}
                    className="w-32 accent-[#E85D3F]"
                  />
                  <span className="w-10 text-right font-mono text-xs tabular-nums">
                    {Math.round(pdfQuality * 100)}%
                  </span>
                </div>
              </label>
            </div>
          )}

          {/* Feedback banner */}
          {errorMsg && (
            <div className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}
          {doneMsg && (
            <div className="flex items-center gap-2 rounded-md border border-[#22C55E]/40 bg-[#22C55E]/10 px-3 py-2 text-xs text-[#86EFAC]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{doneMsg}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#262B36] px-6 py-4">
          <div className="text-xs text-[#8E97A8]">
            {exporting && progress ? (
              <span className="font-mono tabular-nums">
                Рендеринг страницы {progress.current} из {progress.total}…
              </span>
            ) : (
              'Экспорт выполняется локально в браузере'
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#313847] px-4 py-2 text-xs font-medium text-[#CBD2DF] transition-colors hover:bg-[#232833] hover:text-white"
            >
              Закрыть
            </button>
            <button
              type="button"
              disabled={exporting || options.find((o) => o.id === format)?.disabled}
              onClick={handleExport}
              className="inline-flex items-center gap-2 rounded-md bg-[#E85D3F] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {exporting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Скачать
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
