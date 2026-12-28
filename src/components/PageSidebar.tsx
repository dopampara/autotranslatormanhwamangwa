import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Globe,
  Loader2,
  Play,
  Save,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ChapterMeta, ChapterPage, PageStatus } from '../types';

const STATUS_META: Record<PageStatus, { label: string; colorClass: string }> = {
  pending: { label: 'Не переведено', colorClass: 'text-[#8E97A8]' },
  processing: { label: 'Обработка…', colorClass: 'text-[#F59E0B]' },
  review: { label: 'Проверка', colorClass: 'text-[#E85D3F]' },
  done: { label: 'Готово', colorClass: 'text-[#22C55E]' },
  error: { label: 'Ошибка', colorClass: 'text-[#EF4444]' },
};

interface PageSidebarProps {
  meta: ChapterMeta;
  pages: ChapterPage[];
  activePageId: string | null;
  batchRunning: boolean;
  batchProgress: { current: number; total: number } | null;
  onSelectPage: (pageId: string) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onDeletePage: (pageId: string) => void;
  onMovePage: (pageId: string, direction: 'up' | 'down') => void;
  onTogglePageDone: (pageId: string) => void;
  onUpdateMeta: (patch: Partial<ChapterMeta>) => void;
  onStartBatch: () => void;
  onCancelBatch: () => void;
  onImportProjectJson: (file: File) => void;
  onSaveProjectJson: () => void;
  onOpenDownloader?: () => void;
}

export function PageSidebar({
  meta,
  pages,
  activePageId,
  batchRunning,
  batchProgress,
  onSelectPage,
  onAddFiles,
  onDeletePage,
  onMovePage,
  onTogglePageDone,
  onUpdateMeta,
  onStartBatch,
  onCancelBatch,
  onImportProjectJson,
  onSaveProjectJson,
  onOpenDownloader,
}: PageSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside
      aria-label="Страницы главы"
      className={`flex h-full w-64 shrink-0 flex-col border-r border-[#262B36] bg-[#161920] ${
        dragOver ? 'ring-2 ring-inset ring-[#E85D3F]' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Chapter details */}
      <div className="border-b border-[#262B36] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="series-title-input" className="text-xs font-medium text-[#8E97A8]">
            Серия и глава
          </label>
          <span className="font-mono text-[11px] text-[#8E97A8] tabular-nums">
            {pages.length} стр.
          </span>
        </div>
        <div className="mt-2 flex gap-2">
          <input
            id="series-title-input"
            type="text"
            value={meta.seriesTitle}
            onChange={(e) => onUpdateMeta({ seriesTitle: e.target.value })}
            placeholder="Название серии"
            className="min-w-0 flex-1 rounded-md border border-[#262B36] bg-[#0F1115] px-2.5 py-1.5 text-xs font-medium text-[#ECEEF2] placeholder-[#5B6475] transition-colors focus:border-[#E85D3F] focus:outline-none"
          />
          <input
            type="text"
            aria-label="Номер главы"
            value={meta.chapterNumber}
            onChange={(e) => onUpdateMeta({ chapterNumber: e.target.value })}
            placeholder="01"
            className="w-12 shrink-0 rounded-md border border-[#262B36] bg-[#0F1115] px-2 py-1.5 text-center font-mono text-xs text-[#ECEEF2] tabular-nums focus:border-[#E85D3F] focus:outline-none"
          />
        </div>

        {/* Reading direction segmented button */}
        <div className="mt-2.5 flex rounded-md bg-[#0F1115] p-0.5" role="group" aria-label="Направление чтения">
          <button
            type="button"
            onClick={() => onUpdateMeta({ readingDirection: 'ltr' })}
            className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              meta.readingDirection === 'ltr'
                ? 'bg-[#232833] text-[#ECEEF2]'
                : 'text-[#8E97A8] hover:text-[#ECEEF2]'
            }`}
          >
            Манхва (LTR)
          </button>
          <button
            type="button"
            onClick={() => onUpdateMeta({ readingDirection: 'rtl' })}
            className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              meta.readingDirection === 'rtl'
                ? 'bg-[#232833] text-[#ECEEF2]'
                : 'text-[#8E97A8] hover:text-[#ECEEF2]'
            }`}
          >
            Манга (RTL)
          </button>
        </div>
      </div>

      {/* Upload controls */}
      <div className="border-b border-[#262B36] px-4 py-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,.cbz,.zip"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={projectInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportProjectJson(file);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-[#384050] bg-[#1C2029]/60 px-3 py-2 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#E85D3F] hover:bg-[#1C2029] whitespace-nowrap"
        >
          <Upload className="h-3.5 w-3.5 text-[#E85D3F]" aria-hidden="true" />
          Загрузить PNG / JPG / CBZ
        </button>
        {onOpenDownloader && (
          <button
            type="button"
            onClick={onOpenDownloader}
            className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-md border border-[#2C3340] bg-[#12151B] px-3 py-1.5 text-xs font-medium text-[#CBD2DF] transition-colors hover:border-[#E85D3F] hover:text-white whitespace-nowrap"
          >
            <Globe className="h-3.5 w-3.5 text-[#E85D3F]" aria-hidden="true" />
            Скачать сканы с сайта
          </button>
        )}
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => projectInputRef.current?.click()}
            className="rounded px-2 py-1 text-center text-[11px] text-[#8E97A8] transition-colors hover:bg-[#1C2029] hover:text-[#ECEEF2] whitespace-nowrap"
          >
            Открыть (.json)
          </button>
          <button
            type="button"
            onClick={onSaveProjectJson}
            className="inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-center text-[11px] text-[#8E97A8] transition-colors hover:bg-[#1C2029] hover:text-[#ECEEF2] whitespace-nowrap"
          >
            <Save className="h-3 w-3" aria-hidden="true" />
            Сохранить (.json)
          </button>
        </div>
      </div>

      {/* Thumbnail page list */}
      <div className="studio-scroll flex-1 overflow-y-auto px-3 py-3">
        {pages.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-[#8E97A8]">
            Перетащите сканы сюда или загрузите архив CBZ, чтобы начать перевод.
          </div>
        ) : (
          <ul className="space-y-2" aria-label="Список страниц">
            {pages.map((page, idx) => {
              const isActive = page.id === activePageId;
              const status = STATUS_META[page.status];
              return (
                <li key={page.id}>
                  <div
                    className={`group relative flex gap-2.5 rounded-lg border p-2 transition-colors ${
                      isActive
                        ? 'border-[#E85D3F] bg-[#1F242F]'
                        : 'border-[#262B36] bg-[#12151B] hover:border-[#373F4E]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPage(page.id)}
                      aria-current={isActive ? 'page' : undefined}
                      aria-label={`Страница ${idx + 1}: ${page.fileName}`}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                    >
                      <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded border border-[#2C3240] bg-[#0B0D11]">
                        <img
                          src={page.cleanPlateUrl || page.imageUrl}
                          alt={`Миниатюра страницы ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                        {page.status === 'processing' && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
                            <Loader2 className="h-4 w-4 animate-spin text-[#F59E0B]" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-[#ECEEF2] tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="font-mono text-[10px] text-[#8E97A8] tabular-nums">
                            {page.blocks.length} бл.
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[#B7C0CE]">
                          {page.fileName}
                        </div>
                        <div className={`mt-1 text-[11px] font-medium ${status.colorClass}`}>
                          {status.label}
                        </div>
                      </div>
                    </button>

                    {/* Quick row actions */}
                    <div className="flex flex-col justify-between gap-1 opacity-75 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onTogglePageDone(page.id)}
                        aria-label={page.status === 'done' ? `Снять отметку готовности со страницы ${idx + 1}` : `Отметить страницу ${idx + 1} как готовую`}
                        title={page.status === 'done' ? 'Вернуть на проверку' : 'Отметить готовой'}
                        className={`rounded p-0.5 transition-colors ${
                          page.status === 'done'
                            ? 'text-[#22C55E] hover:bg-[#22C55E]/15'
                            : 'text-[#8E97A8] hover:bg-[#2A303D] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMovePage(page.id, 'up')}
                          aria-label={`Переместить страницу ${idx + 1} выше`}
                          className="rounded p-0.5 text-[#8E97A8] hover:bg-[#2A303D] hover:text-[#ECEEF2] disabled:opacity-25"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pages.length - 1}
                          onClick={() => onMovePage(page.id, 'down')}
                          aria-label={`Переместить страницу ${idx + 1} ниже`}
                          className="rounded p-0.5 text-[#8E97A8] hover:bg-[#2A303D] hover:text-[#ECEEF2] disabled:opacity-25"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePage(page.id)}
                          aria-label={`Удалить страницу ${idx + 1}`}
                          className="rounded p-0.5 text-[#8E97A8] hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Batch translation footer */}
      <div className="border-t border-[#262B36] p-3">
        {batchRunning && batchProgress ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#ECEEF2]">
              <span>Перевод главы…</span>
              <span className="font-mono tabular-nums">
                {batchProgress.current} / {batchProgress.total}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#262B36]">
              <div
                className="h-full bg-[#E85D3F] transition-all duration-200"
                style={{
                  width: `${Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)}%`,
                }}
              />
            </div>
            <button
              type="button"
              onClick={onCancelBatch}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#3A4150] bg-[#1C2029] px-3 py-1.5 text-xs font-medium text-[#ECEEF2] hover:bg-[#262B36]"
            >
              <Square className="h-3 w-3" />
              Остановить
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={pages.length === 0}
            onClick={onStartBatch}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-[#313847] bg-[#1C2029] px-3 py-2 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#E85D3F] hover:text-white disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-[#E85D3F]" aria-hidden="true" />
            Автоперевод всей главы
          </button>
        )}
      </div>
    </aside>
  );
}
