import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckCircle2,
  ClipboardPaste,
  FileText,
  FolderOpen,
  Globe,
  History,
  ImageOff,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import {
  buildPdfFileName,
  extractDirectImageUrlsFromText,
  extractImagesFromHtml,
  inferChapterMetaFromTitleAndUrl,
  parseBatchUrlList,
  validateExternalHttpUrl,
  type DownloadHistoryEntry,
  type ScrapedPageCandidate,
} from '../utils/scraperParser';
import {
  buildAndSavePdfFromScans,
  buildProxyPreviewUrl,
  downloadSelectedScans,
  loadDownloadHistory,
  parseChapterUrlApi,
  saveDownloadHistory,
  type DownloadedScanItem,
} from '../utils/scraperApi';

type DownloaderMode = 'single' | 'batch' | 'manual' | 'history';

interface BatchQueueRow {
  url: string;
  seriesTitle?: string;
  chapterNumber?: string;
  pageCount?: number;
  status: 'pending' | 'parsing' | 'downloading' | 'building' | 'done' | 'error';
  progressText?: string;
  error?: string;
}

interface DownloaderViewProps {
  onSendPagesToEditor: (payload: {
    seriesTitle: string;
    chapterNumber: string;
    items: DownloadedScanItem[];
  }) => void;
  defaultQuality?: number;
  defaultPageSize?: 'original' | 'a4';
}

function formatHistoryDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function ScanPreviewThumb({
  url,
  referer,
  alt,
}: {
  url: string;
  referer?: string;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);
  const proxySrc = useMemo(() => buildProxyPreviewUrl(url, referer), [url, referer]);

  useEffect(() => {
    setFailed(false);
  }, [proxySrc]);

  if (failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#0B0D11] px-2 text-center text-[#6D7688]">
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span className="text-[10px] leading-tight">Предпросмотр недоступен</span>
      </div>
    );
  }

  return (
    <img
      src={proxySrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover object-top"
    />
  );
}

export function DownloaderView({
  onSendPagesToEditor,
  defaultQuality = 0.88,
  defaultPageSize = 'original',
}: DownloaderViewProps) {
  const [mode, setMode] = useState<DownloaderMode>('single');

  // Single chapter state
  const [urlInput, setUrlInput] = useState('');
  const [useDataSaver, setUseDataSaver] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [sourceUrl, setSourceUrl] = useState<string | undefined>(undefined);
  const [siteType, setSiteType] = useState<'mangadex' | 'html' | 'manual' | null>(null);
  const [seriesTitle, setSeriesTitle] = useState('Манхва');
  const [chapterNumber, setChapterNumber] = useState('1');
  const [pages, setPages] = useState<ScrapedPageCandidate[]>([]);

  // Manual / HTML paste state
  const [manualText, setManualText] = useState('');
  const [manualReferer, setManualReferer] = useState('');

  // Batch chapters state
  const [batchInput, setBatchInput] = useState('');
  const [batchOutputMode, setBatchOutputMode] = useState<'separate' | 'merged'>('separate');
  const [batchRows, setBatchRows] = useState<BatchQueueRow[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const batchCancelRef = useRef(false);

  // PDF settings state
  const [pdfPageSize, setPdfPageSize] = useState<'original' | 'a4'>(defaultPageSize);
  const [pdfQuality, setPdfQuality] = useState(defaultQuality);
  const [splitTallWebtoons, setSplitTallWebtoons] = useState(true);
  const [maxSliceHeight, setMaxSliceHeight] = useState(3200);
  const [marginPt, setMarginPt] = useState(0);
  const [concurrency, setConcurrency] = useState(3);

  // Job progress & feedback
  const [working, setWorking] = useState(false);
  const [phaseLabel, setPhaseLabel] = useState('');
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info' | 'success'; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // History persisted in localStorage
  const [history, setHistory] = useState<DownloadHistoryEntry[]>(() => loadDownloadHistory());

  useEffect(() => {
    saveDownloadHistory(history);
  }, [history]);

  const selectedPages = useMemo(() => pages.filter((p) => p.selected), [pages]);
  const validBatchUrls = useMemo(() => parseBatchUrlList(batchInput), [batchInput]);
  const previewFileName = useMemo(
    () => buildPdfFileName(seriesTitle, chapterNumber),
    [seriesTitle, chapterNumber]
  );

  const appendHistory = (entry: Omit<DownloadHistoryEntry, 'id' | 'createdAt'>) => {
    setHistory((prev) => [
      {
        ...entry,
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      },
      ...prev.slice(0, 49),
    ]);
  };

  const handleParseSingle = async (overrideUrl?: string) => {
    const raw = (overrideUrl ?? urlInput).trim();
    const check = validateExternalHttpUrl(raw);
    if (!check.ok) {
      setNotice({ kind: 'error', text: check.error });
      return;
    }

    setParsing(true);
    setNotice(null);
    try {
      const result = await parseChapterUrlApi(check.url.toString(), useDataSaver);
      setSourceUrl(result.sourceUrl);
      setSiteType(result.siteType);
      setSeriesTitle(result.seriesTitle);
      setChapterNumber(result.chapterNumber);
      setPages(result.pages);
      setNotice({
        kind: result.warning ? 'info' : 'success',
        text: result.warning
          ? `Найдено сканов: ${result.pages.length}. ${result.warning}`
          : `Найдено сканов: ${result.pages.length}. Проверьте порядок и нажмите «Скачать и собрать PDF».`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Не удалось проанализировать ссылку.',
      });
    } finally {
      setParsing(false);
    }
  };

  const handleExtractManual = () => {
    const raw = manualText.trim();
    if (!raw) {
      setNotice({ kind: 'error', text: 'Вставьте ссылки на изображения (по одной в строке) или HTML-код страницы.' });
      return;
    }

    let refererValid: string | undefined;
    if (manualReferer.trim()) {
      const check = validateExternalHttpUrl(manualReferer);
      if (!check.ok) {
        setNotice({ kind: 'error', text: `Поле Referer: ${check.error}` });
        return;
      }
      refererValid = check.url.toString();
    }

    const looksLikeHtml = /<(img|source|script|html|body|div)\b/i.test(raw);
    const extracted = looksLikeHtml
      ? extractImagesFromHtml(raw, refererValid || 'https://example.com/')
      : extractDirectImageUrlsFromText(raw);

    if (extracted.length === 0) {
      setNotice({
        kind: 'error',
        text: 'Не удалось найти ссылки на изображения. Убедитесь, что вставлены прямые URL (https://...) или HTML с тегами <img>.',
      });
      return;
    }

    if (looksLikeHtml && refererValid) {
      const meta = inferChapterMetaFromTitleAndUrl('', refererValid);
      setSeriesTitle(meta.seriesTitle);
      setChapterNumber(meta.chapterNumber);
    }

    setSourceUrl(refererValid);
    setSiteType('manual');
    setPages(extracted);
    setMode('single');
    setNotice({
      kind: 'success',
      text: `Извлечено изображений: ${extracted.length}. Можно выбрать нужные страницы и собрать PDF.`,
    });
  };

  const handleTogglePage = (id: string) => {
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)));
  };

  const handleMovePage = (idx: number, delta: -1 | 1) => {
    setPages((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next.map((p, i) => ({ ...p, index: i }));
    });
  };

  const handleRemovePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id).map((p, i) => ({ ...p, index: i })));
  };

  const handleReverseOrder = () => {
    setPages((prev) => [...prev].reverse().map((p, i) => ({ ...p, index: i })));
  };

  const handleDownloadAndBuildPdf = async () => {
    if (working || selectedPages.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setWorking(true);
    setNotice(null);
    setPhaseLabel('Скачивание сканов');
    setProgressCurrent(0);
    setProgressTotal(selectedPages.length);

    try {
      const { items, failed } = await downloadSelectedScans(
        selectedPages,
        sourceUrl,
        (done, total) => {
          setProgressCurrent(done);
          setProgressTotal(total);
        },
        concurrency,
        controller.signal
      );

      if (controller.signal.aborted) {
        setNotice({ kind: 'info', text: 'Загрузка отменена.' });
        return;
      }

      if (items.length === 0) {
        const firstReason = failed[0]?.reason || 'Сервер отклонил запросы на скачивание изображений.';
        setNotice({ kind: 'error', text: `Не удалось скачать ни одного скана: ${firstReason}` });
        return;
      }

      setPhaseLabel('Сборка PDF');
      setProgressCurrent(0);
      setProgressTotal(items.length);

      const built = await buildAndSavePdfFromScans(
        items,
        {
          seriesTitle,
          chapterNumber,
          pageSizeMode: pdfPageSize,
          quality: pdfQuality,
          splitTallWebtoons,
          maxSliceHeight,
          marginPt: pdfPageSize === 'a4' ? marginPt : 0,
        },
        (cur, tot) => {
          setProgressCurrent(cur);
          setProgressTotal(tot);
        }
      );

      appendHistory({
        seriesTitle,
        chapterNumber,
        sourceUrl: sourceUrl || '',
        pageCount: built.pdfPageCount,
        pdfMode: pdfPageSize,
        fileName: built.fileName,
      });

      const warnSuffix = failed.length > 0 ? ` Пропущено с ошибкой: ${failed.length} стр.` : '';
      setNotice({
        kind: 'success',
        text: `Готово! Файл «${built.fileName}» (${built.pdfPageCount} стр. PDF) сохранён.${warnSuffix}`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Ошибка при сборке PDF.',
      });
    } finally {
      setWorking(false);
      setPhaseLabel('');
      abortRef.current = null;
    }
  };

  const handleSendToEditor = async () => {
    if (working || selectedPages.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setWorking(true);
    setNotice(null);
    setPhaseLabel('Загрузка в редактор');
    setProgressCurrent(0);
    setProgressTotal(selectedPages.length);

    try {
      const { items, failed } = await downloadSelectedScans(
        selectedPages,
        sourceUrl,
        (done, total) => {
          setProgressCurrent(done);
          setProgressTotal(total);
        },
        concurrency,
        controller.signal
      );

      if (controller.signal.aborted) {
        setNotice({ kind: 'info', text: 'Отправка в редактор отменена.' });
        return;
      }

      if (items.length === 0) {
        setNotice({
          kind: 'error',
          text: failed[0]?.reason || 'Не удалось скачать страницы для открытия в редакторе.',
        });
        return;
      }

      onSendPagesToEditor({
        seriesTitle,
        chapterNumber,
        items,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Ошибка загрузки страниц в редактор.',
      });
    } finally {
      setWorking(false);
      setPhaseLabel('');
      abortRef.current = null;
    }
  };

  const handleCancelActiveJob = () => {
    abortRef.current?.abort();
    batchCancelRef.current = true;
  };

  const handleRunBatch = async () => {
    if (batchRunning || validBatchUrls.length === 0) {
      if (validBatchUrls.length === 0) {
        setNotice({ kind: 'error', text: 'Добавьте хотя бы одну корректную http/https ссылку на главу.' });
      }
      return;
    }

    batchCancelRef.current = false;
    setBatchRunning(true);
    setNotice(null);

    const initialRows: BatchQueueRow[] = validBatchUrls.map((url) => ({
      url,
      status: 'pending',
    }));
    setBatchRows(initialRows);

    const mergedItems: DownloadedScanItem[] = [];
    let mergedTitle = 'Сборник';
    let successCount = 0;

    for (let i = 0; i < initialRows.length; i++) {
      if (batchCancelRef.current) break;
      const url = initialRows[i].url;

      setBatchRows((prev) =>
        prev.map((row, idx) => (idx === i ? { ...row, status: 'parsing', progressText: 'Поиск сканов…' } : row))
      );

      try {
        const parsed = await parseChapterUrlApi(url, useDataSaver);
        if (i === 0) mergedTitle = parsed.seriesTitle;

        setBatchRows((prev) =>
          prev.map((row, idx) =>
            idx === i
              ? {
                  ...row,
                  seriesTitle: parsed.seriesTitle,
                  chapterNumber: parsed.chapterNumber,
                  pageCount: parsed.pages.length,
                  status: 'downloading',
                  progressText: `0 / ${parsed.pages.length}`,
                }
              : row
          )
        );

        const controller = new AbortController();
        abortRef.current = controller;

        const { items } = await downloadSelectedScans(
          parsed.pages,
          parsed.sourceUrl,
          (done, total) => {
            setBatchRows((prev) =>
              prev.map((row, idx) =>
                idx === i ? { ...row, progressText: `${done} / ${total}` } : row
              )
            );
          },
          concurrency,
          controller.signal
        );

        if (batchCancelRef.current) break;
        if (items.length === 0) {
          throw new Error('Не удалось скачать изображения главы.');
        }

        if (batchOutputMode === 'merged') {
          mergedItems.push(...items);
          setBatchRows((prev) =>
            prev.map((row, idx) =>
              idx === i
                ? { ...row, status: 'done', progressText: `Добавлено: ${items.length} стр.` }
                : row
            )
          );
        } else {
          setBatchRows((prev) =>
            prev.map((row, idx) =>
              idx === i ? { ...row, status: 'building', progressText: 'Сборка PDF…' } : row
            )
          );
          const built = await buildAndSavePdfFromScans(items, {
            seriesTitle: parsed.seriesTitle,
            chapterNumber: parsed.chapterNumber,
            pageSizeMode: pdfPageSize,
            quality: pdfQuality,
            splitTallWebtoons,
            maxSliceHeight,
            marginPt: pdfPageSize === 'a4' ? marginPt : 0,
          });
          appendHistory({
            seriesTitle: parsed.seriesTitle,
            chapterNumber: parsed.chapterNumber,
            sourceUrl: parsed.sourceUrl,
            pageCount: built.pdfPageCount,
            pdfMode: pdfPageSize,
            fileName: built.fileName,
          });
          setBatchRows((prev) =>
            prev.map((row, idx) =>
              idx === i ? { ...row, status: 'done', progressText: built.fileName } : row
            )
          );
        }
        successCount++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ошибка загрузки главы';
        setBatchRows((prev) =>
          prev.map((row, idx) =>
            idx === i ? { ...row, status: 'error', error: msg, progressText: undefined } : row
          )
        );
      } finally {
        abortRef.current = null;
      }
    }

    if (batchOutputMode === 'merged' && mergedItems.length > 0 && !batchCancelRef.current) {
      try {
        setPhaseLabel('Сборка общего PDF');
        setProgressCurrent(0);
        setProgressTotal(mergedItems.length);
        const fileName = buildPdfFileName(mergedTitle, `${successCount}_glav`, 'merged');
        const built = await buildAndSavePdfFromScans(
          mergedItems,
          {
            seriesTitle: mergedTitle,
            chapterNumber: `1-${successCount}`,
            pageSizeMode: pdfPageSize,
            quality: pdfQuality,
            splitTallWebtoons,
            maxSliceHeight,
            marginPt: pdfPageSize === 'a4' ? marginPt : 0,
            fileNameOverride: fileName,
          },
          (cur, tot) => {
            setProgressCurrent(cur);
            setProgressTotal(tot);
          }
        );
        appendHistory({
          seriesTitle: mergedTitle,
          chapterNumber: `${successCount} гл.`,
          sourceUrl: validBatchUrls[0] || '',
          pageCount: built.pdfPageCount,
          pdfMode: 'merged',
          fileName: built.fileName,
        });
        setNotice({
          kind: 'success',
          text: `Объединённый PDF «${built.fileName}» (${built.pdfPageCount} стр.) сохранён.`,
        });
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Не удалось собрать объединённый PDF.',
        });
      } finally {
        setPhaseLabel('');
      }
    } else if (successCount > 0 && !batchCancelRef.current) {
      setNotice({
        kind: 'success',
        text: `Пакетная загрузка завершена: сохранено PDF для ${successCount} из ${initialRows.length} глав.`,
      });
    }

    setBatchRunning(false);
  };

  const progressPercent =
    progressTotal > 0 ? Math.min(100, Math.round((progressCurrent / progressTotal) * 100)) : 0;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Main scrollable workspace */}
      <main className="studio-scroll min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Header block */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262B36] pb-5">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                Загрузчик сканов в PDF
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-[#8E97A8]">
                Вставьте ссылку на главу манхвы — программа найдёт все страницы, скачает их и соберёт аккуратный PDF-файл.
              </p>
            </div>

            {/* Segmented mode selector */}
            <div
              className="flex items-center rounded-md bg-[#161920] p-1 border border-[#262B36]"
              role="tablist"
              aria-label="Режим загрузки"
            >
              {(
                [
                  ['single', 'Одна глава', Globe],
                  ['batch', 'Пакет глав', Layers],
                  ['manual', 'Вручную / HTML', ClipboardPaste],
                  ['history', `История (${history.length})`, History],
                ] as [DownloaderMode, string, typeof Globe][]
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  onClick={() => {
                    setMode(id);
                    setNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === id
                      ? 'bg-[#262C38] text-white'
                      : 'text-[#8E97A8] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">{label}</span>
                  <span className="sm:hidden">
                    {id === 'single' ? 'Глава' : id === 'batch' ? 'Пакет' : id === 'manual' ? 'HTML' : history.length}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Inline feedback banner for non-single modes */}
          {mode !== 'single' && notice && (
            <div
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs leading-relaxed ${
                notice.kind === 'error'
                  ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
                  : notice.kind === 'success'
                    ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
                    : 'border-[#2E3545] bg-[#161920] text-[#CBD2DF]'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Скрыть сообщение"
                className="shrink-0 text-[11px] opacity-75 hover:opacity-100"
              >
                Закрыть
              </button>
            </div>
          )}

          {/* MODE 1: Single chapter URL */}
          {mode === 'single' && (
            <div className="space-y-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleParseSingle();
                }}
                className="rounded-xl border border-[#262B36] bg-[#161920] p-4 sm:p-5"
              >
                <label htmlFor="chapter-url-input" className="block text-xs font-medium text-[#CBD2DF]">
                  Ссылка на главу манхвы или прямой адрес страницы со сканами
                </label>
                <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
                  <input
                    id="chapter-url-input"
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://mangadex.org/chapter/... или ссылка на читалку"
                    className="min-w-0 flex-1 rounded-md border border-[#2E3545] bg-[#0F1115] px-3.5 py-2.5 text-sm text-white placeholder-[#5B6475] transition-colors focus:border-[#E85D3F] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={parsing || working}
                    className="inline-flex items-center justify-center gap-2 rounded-md bg-[#E85D3F] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#F06D51] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {parsing ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Search className="h-4 w-4" aria-hidden="true" />
                    )}
                    {parsing ? 'Поиск сканов…' : 'Найти сканы'}
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#8E97A8]">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={useDataSaver}
                      onChange={(e) => setUseDataSaver(e.target.checked)}
                      className="rounded border-[#3B4454] bg-[#0F1115] accent-[#E85D3F]"
                    />
                    <span>Сжатые сканы для MangaDex (меньше размер PDF)</span>
                  </label>
                  <span>Поддерживаются MangaDex, HTML-читалки и прямые ссылки на картинки</span>
                </div>
              </form>

              {notice && (
                <div
                  role={notice.kind === 'error' ? 'alert' : 'status'}
                  className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs leading-relaxed ${
                    notice.kind === 'error'
                      ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
                      : notice.kind === 'success'
                        ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
                        : 'border-[#2E3545] bg-[#161920] text-[#CBD2DF]'
                  }`}
                >
                  <span>{notice.text}</span>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    aria-label="Скрыть сообщение"
                    className="shrink-0 text-[11px] opacity-75 hover:opacity-100"
                  >
                    Закрыть
                  </button>
                </div>
              )}

              {/* Parsed chapter metadata + scan gallery */}
              {pages.length > 0 ? (
                <section aria-label="Найденные сканы" className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262B36] pb-4">
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label htmlFor="dl-series-input" className="block text-[11px] font-medium text-[#8E97A8]">
                          Название серии
                        </label>
                        <input
                          id="dl-series-input"
                          type="text"
                          value={seriesTitle}
                          onChange={(e) => setSeriesTitle(e.target.value)}
                          className="mt-1 w-56 rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 text-sm text-white focus:border-[#E85D3F] focus:outline-none sm:w-64"
                        />
                      </div>
                      <div>
                        <label htmlFor="dl-chapter-input" className="block text-[11px] font-medium text-[#8E97A8]">
                          Глава
                        </label>
                        <input
                          id="dl-chapter-input"
                          type="text"
                          value={chapterNumber}
                          onChange={(e) => setChapterNumber(e.target.value)}
                          className="mt-1 w-20 rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 font-mono text-sm text-white tabular-nums focus:border-[#E85D3F] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="text-xs text-[#8E97A8] tabular-nums">
                      <span>{siteType === 'mangadex' ? 'MangaDex API' : siteType === 'manual' ? 'Ручной список' : 'HTML-страница'}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>Выбрано {selectedPages.length} из {pages.length} стр.</span>
                    </div>
                  </div>

                  {/* Gallery toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setPages((prev) => prev.map((p) => ({ ...p, selected: true })))}
                        className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white"
                      >
                        Выбрать все
                      </button>
                      <button
                        type="button"
                        onClick={() => setPages((prev) => prev.map((p) => ({ ...p, selected: false })))}
                        className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white"
                      >
                        Снять выбор
                      </button>
                      <button
                        type="button"
                        onClick={() => setPages((prev) => prev.map((p) => ({ ...p, selected: !p.selected })))}
                        className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white"
                      >
                        Инвертировать
                      </button>
                      <button
                        type="button"
                        onClick={handleReverseOrder}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3340] bg-[#161920] px-3 py-1.5 text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                        Развернуть порядок
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPages([]);
                        setSourceUrl(undefined);
                        setSiteType(null);
                      }}
                      className="text-xs text-[#8E97A8] transition-colors hover:text-[#FCA5A5]"
                    >
                      Очистить список
                    </button>
                  </div>

                  {/* Mobile / tablet PDF action strip (right rail is visible on lg+) */}
                  <div className="space-y-2 rounded-lg border border-[#262B36] bg-[#161920] p-3 lg:hidden">
                    <div className="flex items-center justify-between gap-2">
                      <select
                        aria-label="Размер страниц PDF"
                        value={pdfPageSize}
                        onChange={(e) => setPdfPageSize(e.target.value as 'original' | 'a4')}
                        className="flex-1 rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                      >
                        <option value="original">По оригиналу (Вебтун)</option>
                        <option value="a4">Формат A4</option>
                      </select>
                      <span className="shrink-0 font-mono text-[11px] text-[#8E97A8] tabular-nums">
                        {Math.round(pdfQuality * 100)}% JPEG
                      </span>
                    </div>
                    {working ? (
                      <button
                        type="button"
                        onClick={handleCancelActiveJob}
                        className="flex w-full items-center justify-center gap-2 rounded-md border border-[#3E4658] bg-[#232833] px-4 py-2 text-xs font-semibold text-white"
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        {phaseLabel} ({progressCurrent}/{progressTotal})
                      </button>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={selectedPages.length === 0}
                          onClick={() => void handleDownloadAndBuildPdf()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#E85D3F] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap"
                        >
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          Скачать PDF ({selectedPages.length})
                        </button>
                        <button
                          type="button"
                          disabled={selectedPages.length === 0}
                          onClick={() => void handleSendToEditor()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#2C3340] bg-[#1C2029] px-3 py-2 text-xs font-medium text-[#CBD2DF] disabled:opacity-40 whitespace-nowrap"
                        >
                          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          В редактор
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Scan thumbnails grid */}
                  <ul
                    aria-label="Список найденных сканов"
                    className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5"
                  >
                    {pages.map((page, idx) => (
                      <li
                        key={page.id}
                        className={`overflow-hidden rounded-lg border transition-colors ${
                          page.selected
                            ? 'border-[#E85D3F]/70 bg-[#161920]'
                            : 'border-[#262B36] bg-[#12151B] opacity-55'
                        }`}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#0B0D11]">
                          <ScanPreviewThumb
                            url={page.url}
                            referer={sourceUrl}
                            alt={`Скан ${idx + 1}: ${page.fileName}`}
                          />
                          <label className="absolute left-2 top-2 flex cursor-pointer items-center gap-1.5 rounded bg-[#0F1115]/85 px-1.5 py-1 text-[11px] font-mono font-semibold text-white tabular-nums backdrop-blur-sm">
                            <input
                              type="checkbox"
                              checked={page.selected}
                              onChange={() => handleTogglePage(page.id)}
                              aria-label={`Включить страницу ${idx + 1} в PDF`}
                              className="h-3.5 w-3.5 accent-[#E85D3F]"
                            />
                            {String(idx + 1).padStart(2, '0')}
                          </label>
                        </div>

                        <div className="flex items-center justify-between gap-1 border-t border-[#262B36] px-2 py-1.5">
                          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[#B7C0CE]">
                            {page.fileName}
                          </span>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMovePage(idx, -1)}
                              aria-label={`Переместить скан ${idx + 1} выше`}
                              className="rounded p-1 text-[#8E97A8] hover:bg-[#232833] hover:text-white disabled:opacity-25"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === pages.length - 1}
                              onClick={() => handleMovePage(idx, 1)}
                              aria-label={`Переместить скан ${idx + 1} ниже`}
                              className="rounded p-1 text-[#8E97A8] hover:bg-[#232833] hover:text-white disabled:opacity-25"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemovePage(page.id)}
                              aria-label={`Удалить скан ${idx + 1}`}
                              className="rounded p-1 text-[#8E97A8] hover:bg-[#EF4444]/15 hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                <div className="rounded-xl border border-dashed border-[#2E3545] bg-[#12151B] px-6 py-10">
                  <div className="mx-auto max-w-xl space-y-6">
                    <div className="text-center">
                      <FileText className="mx-auto h-8 w-8 text-[#E85D3F]" aria-hidden="true" />
                      <h2 className="mt-3 text-base font-semibold text-white">
                        Готов к скачиванию глав в PDF
                      </h2>
                      <p className="mt-1 text-xs text-[#8E97A8]">
                        Работает напрямую без расширений и сохраняет исходные пропорции вебтуна.
                      </p>
                    </div>

                    <dl className="divide-y divide-[#222732] border-t border-[#222732] text-xs">
                      <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[140px_1fr]">
                        <dt className="font-semibold text-[#ECEEF2]">MangaDex</dt>
                        <dd className="text-[#8E97A8]">
                          Прямое подключение к публичному API — автоматически получает оригиналы, название тайтла и номер главы.
                        </dd>
                      </div>
                      <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[140px_1fr]">
                        <dt className="font-semibold text-[#ECEEF2]">Обычные сайты</dt>
                        <dd className="text-[#8E97A8]">
                          Извлекает сканы из тегов img, ленивой загрузки data-src, srcset и встроенных JSON-списков, отбрасывая логотипы и баннеры.
                        </dd>
                      </div>
                      <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[140px_1fr]">
                        <dt className="font-semibold text-[#ECEEF2]">Защищённые сайты</dt>
                        <dd className="text-[#8E97A8]">
                          Если сайт скрыт за Cloudflare, откройте вкладку «Вручную / HTML» и вставьте скопированные ссылки на картинки или HTML-код страницы.
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MODE 2: Batch chapters */}
          {mode === 'batch' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[#262B36] bg-[#161920] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="batch-urls-input" className="text-xs font-medium text-[#CBD2DF]">
                    Список ссылок на главы (по одной в строке)
                  </label>
                  <span className="font-mono text-xs text-[#8E97A8] tabular-nums">
                    Корректных ссылок: {validBatchUrls.length}
                  </span>
                </div>
                <textarea
                  id="batch-urls-input"
                  rows={6}
                  value={batchInput}
                  onChange={(e) => setBatchInput(e.target.value)}
                  placeholder={'https://mangadex.org/chapter/...\nhttps://mangadex.org/chapter/...'}
                  className="w-full rounded-md border border-[#2E3545] bg-[#0F1115] p-3 font-mono text-xs text-white placeholder-[#5B6475] focus:border-[#E85D3F] focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex rounded-md bg-[#0F1115] p-0.5" role="group" aria-label="Режим сохранения глав">
                    <button
                      type="button"
                      onClick={() => setBatchOutputMode('separate')}
                      className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        batchOutputMode === 'separate' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                      }`}
                    >
                      Отдельный PDF на главу
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchOutputMode('merged')}
                      className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        batchOutputMode === 'merged' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                      }`}
                    >
                      Один общий PDF
                    </button>
                  </div>

                  {batchRunning ? (
                    <button
                      type="button"
                      onClick={handleCancelActiveJob}
                      className="inline-flex items-center gap-2 rounded-md border border-[#3E4658] bg-[#232833] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2C3340]"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      Остановить очередь
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={validBatchUrls.length === 0}
                      onClick={() => void handleRunBatch()}
                      className="inline-flex items-center gap-2 rounded-md bg-[#E85D3F] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      Скачать все в PDF
                    </button>
                  )}
                </div>
              </div>

              {batchRows.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-[#262B36] bg-[#161920]">
                  <div className="divide-y divide-[#222732]">
                    {batchRows.map((row, idx) => (
                      <div key={row.url} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono text-[#8E97A8] tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="truncate font-medium text-white">
                              {row.seriesTitle ? `${row.seriesTitle} — Гл. ${row.chapterNumber || '?'}` : row.url}
                            </span>
                          </div>
                          {row.error && <p className="mt-1 text-[11px] text-[#FCA5A5]">{row.error}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          {row.status === 'parsing' || row.status === 'downloading' || row.status === 'building' ? (
                            <span className="inline-flex items-center gap-1.5 text-[#F59E0B]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              {row.progressText || 'Работа…'}
                            </span>
                          ) : row.status === 'done' ? (
                            <span className="inline-flex items-center gap-1 text-[#86EFAC]">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {row.progressText || 'Готово'}
                            </span>
                          ) : row.status === 'error' ? (
                            <span className="text-[#FCA5A5]">Ошибка</span>
                          ) : (
                            <span className="text-[#8E97A8]">Ожидает</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MODE 3: Manual URL list or raw HTML */}
          {mode === 'manual' && (
            <div className="rounded-xl border border-[#262B36] bg-[#161920] p-5 space-y-4">
              <div>
                <label htmlFor="manual-source-input" className="block text-xs font-medium text-[#CBD2DF]">
                  Прямые ссылки на сканы (по одной в строке) или HTML-код читалки
                </label>
                <p className="mt-1 text-[11px] text-[#8E97A8]">
                  Полезно для сайтов с динамической подгрузкой JavaScript или защитой Cloudflare.
                </p>
                <textarea
                  id="manual-source-input"
                  rows={8}
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder={'https://cdn.example.com/ch1/001.jpg\nhttps://cdn.example.com/ch1/002.jpg\n\nили вставьте HTML с тегами <img src="...">'}
                  className="mt-2 w-full rounded-md border border-[#2E3545] bg-[#0F1115] p-3 font-mono text-xs text-white placeholder-[#5B6475] focus:border-[#E85D3F] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="manual-referer-input" className="block text-xs font-medium text-[#CBD2DF]">
                  Referer (необязательно — если CDN требует адрес исходного сайта)
                </label>
                <input
                  id="manual-referer-input"
                  type="text"
                  value={manualReferer}
                  onChange={(e) => setManualReferer(e.target.value)}
                  placeholder="https://example.com/"
                  className="mt-1.5 w-full rounded-md border border-[#2E3545] bg-[#0F1115] px-3 py-2 text-xs text-white placeholder-[#5B6475] focus:border-[#E85D3F] focus:outline-none"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleExtractManual}
                  className="inline-flex items-center gap-2 rounded-md bg-[#E85D3F] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51]"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  Извлечь сканы
                </button>
              </div>
            </div>
          )}

          {/* MODE 4: Download history */}
          {mode === 'history' && (
            <div className="space-y-4">
              {history.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#2E3545] bg-[#12151B] px-6 py-12 text-center">
                  <History className="mx-auto h-7 w-7 text-[#6D7688]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-[#ECEEF2]">История пока пуста</p>
                  <p className="mt-1 text-xs text-[#8E97A8]">
                    Здесь появятся все собранные PDF-главы с быстрым повтором ссылки.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setHistory([])}
                      className="text-xs text-[#8E97A8] hover:text-[#FCA5A5]"
                    >
                      Очистить историю
                    </button>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-[#262B36] bg-[#161920]">
                    <div className="divide-y divide-[#222732]">
                      {history.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-white">
                              {item.seriesTitle} — Глава {item.chapterNumber}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#8E97A8] tabular-nums">
                              <span className="font-mono">{item.fileName}</span>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span>{item.pageCount} стр.</span>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span>
                                {item.pdfMode === 'a4'
                                  ? 'Формат A4'
                                  : item.pdfMode === 'merged'
                                    ? 'Сборник'
                                    : 'Вебтун'}
                              </span>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span>{formatHistoryDate(item.createdAt)}</span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.sourceUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUrlInput(item.sourceUrl);
                                  setMode('single');
                                  void handleParseSingle(item.sourceUrl);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-[#2C3340] px-2.5 py-1.5 text-[11px] text-[#CBD2DF] hover:border-[#E85D3F] hover:text-white"
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Повторить
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Удалить запись ${item.fileName}`}
                              onClick={() => setHistory((prev) => prev.filter((h) => h.id !== item.id))}
                              className="rounded p-1.5 text-[#8E97A8] hover:bg-[#EF4444]/15 hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Right PDF assembly inspector rail */}
      <aside
        aria-label="Параметры PDF"
        className="hidden w-80 shrink-0 flex-col border-l border-[#262B36] bg-[#161920] lg:flex"
      >
        <div className="border-b border-[#262B36] px-5 py-4">
          <h2 className="text-sm font-semibold text-white">Параметры PDF</h2>
          <p className="mt-0.5 text-[11px] text-[#8E97A8]">
            Сборка выполняется прямо в браузере
          </p>
        </div>

        <div className="studio-scroll flex-1 space-y-5 overflow-y-auto px-5 py-5 text-xs">
          {/* Page format */}
          <div className="space-y-2">
            <span className="block font-medium text-[#CBD2DF]">Размер страниц</span>
            <div className="grid grid-cols-2 rounded-md bg-[#0F1115] p-0.5">
              <button
                type="button"
                onClick={() => setPdfPageSize('original')}
                className={`rounded px-2 py-1.5 font-medium transition-colors ${
                  pdfPageSize === 'original' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                }`}
              >
                По оригиналу
              </button>
              <button
                type="button"
                onClick={() => setPdfPageSize('a4')}
                className={`rounded px-2 py-1.5 font-medium transition-colors ${
                  pdfPageSize === 'a4' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
                }`}
              >
                Формат A4
              </button>
            </div>
          </div>

          {/* A4 margin */}
          {pdfPageSize === 'a4' && (
            <label className="block space-y-1.5">
              <div className="flex justify-between text-[#CBD2DF]">
                <span>Поля A4</span>
                <span className="font-mono tabular-nums">{marginPt} pt</span>
              </div>
              <input
                type="range"
                min={0}
                max={32}
                step={2}
                value={marginPt}
                onChange={(e) => setMarginPt(Number(e.target.value))}
                className="w-full accent-[#E85D3F]"
              />
            </label>
          )}

          {/* JPEG quality */}
          <label className="block space-y-1.5">
            <div className="flex justify-between text-[#CBD2DF]">
              <span>Качество изображений</span>
              <span className="font-mono tabular-nums">{Math.round(pdfQuality * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.65}
              max={0.96}
              step={0.01}
              value={pdfQuality}
              onChange={(e) => setPdfQuality(Number(e.target.value))}
              className="w-full accent-[#E85D3F]"
            />
          </label>

          {/* Webtoon strip splitting */}
          <div className="space-y-2.5 border-t border-[#262B36] pt-4">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={splitTallWebtoons}
                onChange={(e) => setSplitTallWebtoons(e.target.checked)}
                className="mt-0.5 accent-[#E85D3F]"
              />
              <span className="leading-snug text-[#CBD2DF]">
                Разрезать очень длинные вебтун-стрипы для удобного чтения
              </span>
            </label>

            {splitTallWebtoons && (
              <label className="block space-y-1 pl-6">
                <span className="text-[11px] text-[#8E97A8]">Максимальная высота фрагмента</span>
                <select
                  value={maxSliceHeight}
                  onChange={(e) => setMaxSliceHeight(Number(e.target.value))}
                  className="w-full rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value={2400}>2400 px</option>
                  <option value={3200}>3200 px (оптимально)</option>
                  <option value={4800}>4800 px</option>
                </select>
              </label>
            )}
          </div>

          {/* Concurrency */}
          <label className="block space-y-1.5 border-t border-[#262B36] pt-4">
            <span className="text-[#CBD2DF]">Потоков скачивания</span>
            <select
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              className="w-full rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-1.5 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
            >
              <option value={1}>1 поток (бережно к сайту)</option>
              <option value={3}>3 потока (рекомендуется)</option>
              <option value={5}>5 потоков (быстро)</option>
            </select>
          </label>

          {/* Output file preview */}
          <div className="border-t border-[#262B36] pt-4">
            <span className="text-[11px] text-[#8E97A8]">Имя файла</span>
            <div className="mt-1 truncate rounded-md border border-[#262B36] bg-[#0F1115] px-3 py-2 font-mono text-[11px] text-[#ECEEF2]">
              {previewFileName}
            </div>
          </div>
        </div>

        {/* Sticky action footer */}
        <div className="space-y-2.5 border-t border-[#262B36] p-4">
          {(working || phaseLabel) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#ECEEF2]">
                <span>{phaseLabel || 'Обработка…'}</span>
                <span className="font-mono tabular-nums">
                  {progressCurrent} / {progressTotal}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#262B36]">
                <div
                  className="h-full bg-[#E85D3F] transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {working ? (
            <button
              type="button"
              onClick={handleCancelActiveJob}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-[#3E4658] bg-[#232833] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2C3340]"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              Остановить
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={selectedPages.length === 0 || batchRunning}
                onClick={() => void handleDownloadAndBuildPdf()}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-[#E85D3F] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                Скачать и собрать PDF
              </button>
              <button
                type="button"
                disabled={selectedPages.length === 0 || batchRunning}
                onClick={() => void handleSendToEditor()}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-[#2C3340] bg-[#1C2029] px-4 py-2 text-xs font-medium text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Открыть в редакторе
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
