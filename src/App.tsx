import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eraser,
  Hand,
  Loader2,
  MousePointer2,
  Pipette,
  Redo2,
  Save,
  ScanText,
  SquarePlus,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  MODEL_PRESETS,
  type BrushStroke,
  type ChapterMeta,
  type ChapterPage,
  type EditorTool,
  type GlossaryEntry,
  type ModelId,
  type NormalizedBox,
  type SourceLang,
  type TargetLang,
  type TextBlock,
  type TranslationTone,
  type ViewMode,
} from './types';
import { DEMO_GLOSSARY, DEMO_META, DEMO_PAGES } from './data/demoChapter';
import { PageSidebar } from './components/PageSidebar';
import { EditorCanvas } from './components/EditorCanvas';
import { BlockInspector } from './components/BlockInspector';
import { GlossaryView } from './components/GlossaryView';
import { ExportModal } from './components/ExportModal';
import { SettingsView } from './components/SettingsView';
import { DownloaderView } from './components/DownloaderView';
import { exportRawPageBase64, loadImage } from './utils/canvasRenderer';
import { retranslateBlock, scanAndTranslatePage } from './utils/api';
import type { DownloadedScanItem } from './utils/scraperApi';
import { hexLuminance, sortBlocksByReadingOrder } from './utils/geometry';
import { exportProjectJsonFile, importImagesFromArchive } from './utils/exporters';
import { parseProjectJson } from './utils/exportFormatters';
import {
  buildSavedChapterRecord,
  formatSavedTime,
  loadSavedChapter,
  saveChapterToStorage,
} from './utils/chapterStorage';
import {
  BUILTIN_FONTS,
  DEFAULT_APP_SETTINGS,
  filterBlocksBySfxPreference,
  mergeFontLibraries,
  type AppSettings,
  type FontLibraryItem,
} from './utils/fontUtils';
import {
  loadAndRegisterFont,
  preloadFontLibrary,
  requestAiFontMatch,
  triggerFontFileDownload,
  verifyAndAddGoogleFont,
  type FontMatchCandidate,
  type MatchFontResponse,
} from './utils/fontManager';

type ActiveTab = 'downloader' | 'editor' | 'glossary' | 'settings';

const STORAGE_KEY_GLOSSARY = 'inkshift_glossary_v1';
const STORAGE_KEY_META = 'inkshift_meta_v1';
const STORAGE_KEY_SETTINGS = 'inkshift_settings_v1';
const STORAGE_KEY_FONTS = 'inkshift_fonts_v1';

function createDefaultBlock(
  order: number,
  box: NormalizedBox | undefined,
  settings: AppSettings
): TextBlock {
  return {
    id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    order,
    type: 'speech',
    box: box || { ymin: 380, xmin: 300, ymax: 540, xmax: 700 },
    originalText: '',
    translatedText: 'Новый текст',
    autoFit: settings.defaultAutoFit,
    style: {
      fontFamily: settings.defaultDialogueFont || 'Montserrat',
      fontSize: 22,
      lineHeight: settings.defaultLineHeight,
      letterSpacing: 0,
      align: 'center',
      bold: true,
      italic: false,
      uppercase: settings.defaultUppercase,
      color: '#111318',
      strokeEnabled: false,
      strokeColor: '#FFFFFF',
      strokeWidth: 2,
      rotation: 0,
    },
    clean: {
      enabled: settings.defaultCleanMode !== 'none',
      mode: settings.defaultCleanMode,
      fillColor: '#FFFFFF',
      padding: settings.defaultCleanPadding,
      borderRadius: 40,
      feather: settings.defaultCleanFeather,
      shape: 'ellipse',
    },
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('downloader');
  const [meta, setMeta] = useState<ChapterMeta>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_META);
      if (saved) return { ...DEMO_META, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEMO_META;
  });

  const [glossary, setGlossary] = useState<GlossaryEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_GLOSSARY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore storage errors
    }
    return DEMO_GLOSSARY;
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (saved) return { ...DEFAULT_APP_SETTINGS, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_APP_SETTINGS;
  });

  const [fontLibrary, setFontLibrary] = useState<FontLibraryItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_FONTS);
      if (saved) {
        const parsed = JSON.parse(saved) as FontLibraryItem[];
        if (Array.isArray(parsed)) return mergeFontLibraries(BUILTIN_FONTS, parsed);
      }
    } catch {
      // ignore storage errors
    }
    return BUILTIN_FONTS;
  });

  const [fontVersion, setFontVersion] = useState(0);
  const [hasServerApiKey, setHasServerApiKey] = useState<boolean | null>(null);
  const [matchingFontBlockId, setMatchingFontBlockId] = useState<string | null>(null);
  const [fontMatchResults, setFontMatchResults] = useState<Record<string, MatchFontResponse>>({});

  const [pages, setPages] = useState<ChapterPage[]>(DEMO_PAGES);
  const [activePageId, setActivePageId] = useState<string | null>(DEMO_PAGES[0]?.id || null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(DEMO_PAGES[0]?.blocks[0]?.id || null);

  const [viewMode, setViewMode] = useState<ViewMode>('translated');
  const [tool, setTool] = useState<EditorTool>('select');
  const [zoom, setZoom] = useState(0.75);
  const [brushColor, setBrushColor] = useState('#FFFFFF');
  const [brushSize, setBrushSize] = useState(26);

  const [exportOpen, setExportOpen] = useState(false);
  const [scanningPageId, setScanningPageId] = useState<string | null>(null);
  const [retranslatingBlockId, setRetranslatingBlockId] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [banner, setBanner] = useState<{ kind: 'error' | 'info'; message: string } | null>(null);

  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const batchCancelRef = useRef(false);

  const [savingChapter, setSavingChapter] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hydratedRef = useRef(false);
  const saveFeedbackTimerRef = useRef<number | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  // Undo / Redo stacks for pages state
  const [historyPast, setHistoryPast] = useState<ChapterPage[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<ChapterPage[][]>([]);
  const hiddenUploadRef = useRef<HTMLInputElement>(null);

  // Restore last saved chapter from IndexedDB once on boot
  useEffect(() => {
    let alive = true;
    loadSavedChapter()
      .then((saved) => {
        if (!alive) return;
        if (saved) {
          setMeta(saved.meta);
          setPages(saved.pages);
          setGlossary(saved.glossary);
          const restoredPageId =
            saved.activePageId && saved.pages.some((p) => p.id === saved.activePageId)
              ? saved.activePageId
              : saved.pages[0]?.id || null;
          setActivePageId(restoredPageId);
          const restoredPage = saved.pages.find((p) => p.id === restoredPageId) || saved.pages[0];
          setSelectedBlockId(restoredPage?.blocks[0]?.id || null);
          setLastSavedAt(saved.savedAt);
          setHasUnsavedChanges(false);
        }
      })
      .finally(() => {
        if (alive) {
          setTimeout(() => {
            hydratedRef.current = true;
          }, 0);
        }
      });
    return () => {
      alive = false;
      if (saveFeedbackTimerRef.current) window.clearTimeout(saveFeedbackTimerRef.current);
    };
  }, []);

  // Track unsaved edits after initial load
  useEffect(() => {
    if (!hydratedRef.current) return;
    setHasUnsavedChanges(true);
  }, [pages, meta, glossary]);

  // Persist glossary, chapter meta, settings & downloaded fonts locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_GLOSSARY, JSON.stringify(glossary));
    } catch {
      // ignore
    }
  }, [glossary]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_META, JSON.stringify(meta));
    } catch {
      // ignore
    }
  }, [meta]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      const customOnly = fontLibrary.filter((f) => f.source !== 'builtin');
      localStorage.setItem(STORAGE_KEY_FONTS, JSON.stringify(customOnly));
    } catch {
      // ignore
    }
  }, [fontLibrary]);

  // Preload custom fonts into document.fonts once on boot
  useEffect(() => {
    let alive = true;
    const custom = fontLibrary.filter((f) => f.source !== 'builtin');
    if (custom.length > 0) {
      preloadFontLibrary(custom).then(() => {
        if (alive) setFontVersion((v) => v + 1);
      });
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Read-only server health check for Secrets notice in SettingsView
  useEffect(() => {
    let alive = true;
    fetch('/api/health')
      .then((r) => r.json())
      .then((data: { hasApiKey?: boolean }) => {
        if (alive) setHasServerApiKey(Boolean(data.hasApiKey));
      })
      .catch(() => {
        if (alive) setHasServerApiKey(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) || null,
    [pages, activePageId]
  );

  const pushHistory = useCallback((snapshot: ChapterPage[]) => {
    setHistoryPast((prev) => [...prev.slice(-24), snapshot]);
    setHistoryFuture([]);
  }, []);

  const mutateActivePage = useCallback(
    (updater: (page: ChapterPage) => ChapterPage, recordHistory = true) => {
      if (!activePageId) return;
      setPages((prev) => {
        if (recordHistory) {
          pushHistory(prev);
        }
        return prev.map((p) => (p.id === activePageId ? { ...updater(p), updatedAt: Date.now() } : p));
      });
    },
    [activePageId, pushHistory]
  );

  const handleUndo = useCallback(() => {
    if (historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    setHistoryFuture((prev) => [pages, ...prev.slice(0, 24)]);
    setHistoryPast((prev) => prev.slice(0, -1));
    setPages(previous);
  }, [historyPast, pages]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryPast((prev) => [...prev.slice(-24), pages]);
    setHistoryFuture((prev) => prev.slice(1));
    setPages(next);
  }, [historyFuture, pages]);

  const handleSaveChapter = useCallback(async () => {
    if (savingChapter) return;
    setSavingChapter(true);
    try {
      const record = buildSavedChapterRecord({
        meta,
        pages,
        glossary,
        activePageId,
      });
      await saveChapterToStorage(record);
      setLastSavedAt(record.savedAt);
      setHasUnsavedChanges(false);
      setJustSaved(true);
      if (saveFeedbackTimerRef.current) window.clearTimeout(saveFeedbackTimerRef.current);
      saveFeedbackTimerRef.current = window.setTimeout(() => setJustSaved(false), 2200);
      setBanner({
        kind: 'info',
        message: `Глава «${meta.seriesTitle} — Гл. ${meta.chapterNumber}» сохранена (${formatSavedTime(record.savedAt)}).`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Не удалось сохранить главу.',
      });
    } finally {
      setSavingChapter(false);
    }
  }, [savingChapter, meta, pages, glossary, activePageId]);

  const handleSaveProjectJson = useCallback(() => {
    exportProjectJsonFile(meta, pages, glossary, settings.filenameTemplate);
    setBanner({
      kind: 'info',
      message: `Файл проекта «${meta.seriesTitle}» (.json) скачан.`,
    });
  }, [meta, pages, glossary, settings.filenameTemplate]);

  // Keyboard shortcuts for fast editorial workflow
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveChapter();
        return;
      }

      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (inInput) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (inInput || activeTab !== 'editor' || exportOpen) return;

      const key = e.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'b') setTool('add-box');
      else if (key === 'e') setTool('brush');
      else if (key === 'i') setTool('eyedropper');
      else if (key === 'h') setTool('hand');
      else if (key === 'z' && !e.ctrlKey && !e.metaKey) setTool('zoom');
      else if ((key === 'delete' || key === 'backspace') && selectedBlockId) {
        e.preventDefault();
        handleDeleteBlock(selectedBlockId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, exportOpen, selectedBlockId, handleUndo, handleRedo, handleSaveChapter]);

  const handleSelectPage = (pageId: string) => {
    setActivePageId(pageId);
    const page = pages.find((p) => p.id === pageId);
    setSelectedBlockId(page?.blocks[0]?.id || null);
    setAlternatives([]);
  };

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setBanner(null);
    const added: ChapterPage[] = [];

    for (const file of files) {
      if (/\.(cbz|zip)$/i.test(file.name)) {
        try {
          const extracted = await importImagesFromArchive(file);
          for (const item of extracted) {
            const img = await loadImage(item.dataUrl);
            added.push({
              id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              index: pages.length + added.length,
              fileName: item.fileName,
              imageUrl: item.dataUrl,
              width: img.naturalWidth || 900,
              height: img.naturalHeight || 1200,
              status: 'pending',
              blocks: [],
              brushStrokes: [],
              updatedAt: Date.now(),
            });
          }
        } catch {
          setBanner({ kind: 'error', message: `Не удалось распаковать архив ${file.name}.` });
        }
      } else if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const img = await loadImage(dataUrl);
        added.push({
          id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          index: pages.length + added.length,
          fileName: file.name,
          imageUrl: dataUrl,
          width: img.naturalWidth || 900,
          height: img.naturalHeight || 1200,
          status: 'pending',
          blocks: [],
          brushStrokes: [],
          updatedAt: Date.now(),
        });
      }
    }

    if (added.length > 0) {
      pushHistory(pages);
      setPages((prev) =>
        [...prev, ...added].map((p, i) => ({ ...p, index: i }))
      );
      setActivePageId(added[0].id);
      setSelectedBlockId(null);
      setViewMode('original');
      setBanner({
        kind: 'info',
        message: `Добавлено страниц: ${added.length}. Нажмите «Сканировать и перевести» для автоперевода.`,
      });
    }
  };

  const handleSendScrapedPagesToEditor = (payload: {
    seriesTitle: string;
    chapterNumber: string;
    items: DownloadedScanItem[];
  }) => {
    if (payload.items.length === 0) return;
    pushHistory(pages);
    const nextPages: ChapterPage[] = payload.items.map((item, idx) => ({
      id: `web-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      index: idx,
      fileName: item.fileName,
      imageUrl: item.dataUrl,
      width: item.width || 900,
      height: item.height || 1200,
      status: 'pending',
      blocks: [],
      brushStrokes: [],
      updatedAt: Date.now(),
    }));
    setMeta((prev) => ({
      ...prev,
      seriesTitle: payload.seriesTitle || prev.seriesTitle,
      chapterNumber: payload.chapterNumber || prev.chapterNumber,
    }));
    setPages(nextPages);
    setActivePageId(nextPages[0]?.id || null);
    setSelectedBlockId(null);
    setViewMode('original');
    setActiveTab('editor');
    setBanner({
      kind: 'info',
      message: `Загружено с сайта: ${nextPages.length} стр. («${payload.seriesTitle} — Гл. ${payload.chapterNumber}»). Готово к переводу или экспорту в PDF.`,
    });
  };

  const handleImportProjectJson = async (file: File) => {
    try {
      const text = await file.text();
      const project = parseProjectJson(text);
      pushHistory(pages);
      setMeta(project.meta);
      setPages(project.pages);
      setGlossary(project.glossary);
      setActivePageId(project.pages[0]?.id || null);
      setSelectedBlockId(project.pages[0]?.blocks[0]?.id || null);
      setBanner({ kind: 'info', message: `Проект «${project.meta.seriesTitle}» загружен.` });
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Ошибка чтения файла проекта.',
      });
    }
  };

  const handleDeletePage = (pageId: string) => {
    pushHistory(pages);
    setPages((prev) => {
      const next = prev.filter((p) => p.id !== pageId).map((p, i) => ({ ...p, index: i }));
      if (activePageId === pageId) {
        const nextActive = next[0] || null;
        setActivePageId(nextActive?.id || null);
        setSelectedBlockId(nextActive?.blocks[0]?.id || null);
      }
      return next;
    });
  };

  const handleMovePage = (pageId: string, direction: 'up' | 'down') => {
    pushHistory(pages);
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === pageId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return next.map((p, i) => ({ ...p, index: i }));
    });
  };

  const handleTogglePageDone = (pageId: string) => {
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId ? { ...p, status: p.status === 'done' ? 'review' : 'done' } : p
      )
    );
  };

  const scanPageInternal = async (page: ChapterPage): Promise<boolean> => {
    setScanningPageId(page.id);
    setPages((prev) =>
      prev.map((p) => (p.id === page.id ? { ...p, status: 'processing', statusMessage: undefined } : p))
    );

    try {
      const { base64, mimeType } = await exportRawPageBase64(page);
      const result = await scanAndTranslatePage({
        imageBase64: base64,
        mimeType,
        sourceLang: meta.sourceLang,
        targetLang: meta.targetLang,
        modelId: meta.activeModel,
        readingDirection: meta.readingDirection,
        tone: meta.tone,
        translateSfx: settings.translateSfxByDefault,
        glossary: settings.useGlossaryOnTranslate ? glossary : [],
      });

      const effectiveBlocks = filterBlocksBySfxPreference(result.blocks, settings.translateSfxByDefault);
      const newBlocks: TextBlock[] = effectiveBlocks.map((b, i) => {
        const bgIsDark = hexLuminance(b.estimatedBgHex) < 0.45;
        const textColor = b.isLightText || bgIsDark ? '#FFFFFF' : '#111318';
        const defaultFont =
          b.type === 'narration'
            ? settings.defaultNarrationFont
            : b.type === 'sfx'
              ? settings.defaultSfxFont
              : settings.defaultDialogueFont;
        return {
          id: `blk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          order: i + 1,
          type: b.type,
          box: b.box,
          originalText: b.originalText,
          translatedText: b.translatedText,
          notes: b.notes,
          autoFit: settings.defaultAutoFit,
          style: {
            fontFamily: defaultFont || 'Montserrat',
            fontSize: 22,
            lineHeight: settings.defaultLineHeight,
            letterSpacing: b.type === 'sfx' ? 1.5 : 0,
            align: b.alignment || 'center',
            bold: true,
            italic: b.type === 'thought' || b.type === 'sfx',
            uppercase: b.type === 'speech' || b.type === 'sfx' ? settings.defaultUppercase : false,
            color: textColor,
            strokeEnabled: b.type === 'sfx' || b.type === 'sign',
            strokeColor: bgIsDark ? '#0B0D11' : '#FFFFFF',
            strokeWidth: b.type === 'sfx' ? 3 : 2,
            rotation: 0,
          },
          clean: {
            enabled: settings.defaultCleanMode !== 'none',
            mode: settings.defaultCleanMode,
            fillColor: b.estimatedBgHex || '#FFFFFF',
            padding: b.type === 'sfx' ? Math.max(settings.defaultCleanPadding, 14) : settings.defaultCleanPadding,
            borderRadius: b.type === 'narration' ? 8 : 44,
            feather: settings.defaultCleanFeather,
            shape: b.type === 'narration' || b.type === 'sign' ? 'rect' : 'ellipse',
          },
        };
      });

      const ordered = sortBlocksByReadingOrder(newBlocks, meta.readingDirection);
      const updatedPage: ChapterPage = {
        ...page,
        blocks: ordered,
        status: 'review',
        sourceLangDetected: result.detectedLanguage,
        lastModelUsed: result.modelUsed,
        updatedAt: Date.now(),
      };
      setPages((prev) => prev.map((p) => (p.id === page.id ? updatedPage : p)));

      if (page.id === activePageId) {
        setSelectedBlockId(ordered[0]?.id || null);
        setViewMode('translated');
      }

      if (settings.autoMatchFontsOnScan && ordered.length > 0) {
        void runAiFontMatch(updatedPage, ordered[0], true);
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка сканирования страницы.';
      setPages((prev) =>
        prev.map((p) => (p.id === page.id ? { ...p, status: 'error', statusMessage: msg } : p))
      );
      setBanner({ kind: 'error', message: msg });
      return false;
    } finally {
      setScanningPageId(null);
    }
  };

  const handleScanCurrentPage = async () => {
    if (!activePage || scanningPageId) return;
    setBanner(null);
    pushHistory(pages);
    await scanPageInternal(activePage);
  };

  const handleStartBatch = async () => {
    if (batchRunning || pages.length === 0) return;
    setBanner(null);
    batchCancelRef.current = false;
    setBatchRunning(true);
    const snapshot = [...pages];
    setBatchProgress({ current: 0, total: snapshot.length });

    let okCount = 0;
    for (let i = 0; i < snapshot.length; i++) {
      if (batchCancelRef.current) break;
      setBatchProgress({ current: i + 1, total: snapshot.length });
      const ok = await scanPageInternal(snapshot[i]);
      if (ok) okCount++;
      else break;
    }

    setBatchRunning(false);
    setBatchProgress(null);
    if (okCount > 0 && !batchCancelRef.current) {
      setBanner({
        kind: 'info',
        message: `Пакетный перевод завершен: обработано ${okCount} из ${snapshot.length} стр.`,
      });
    }
  };

  const handleCancelBatch = () => {
    batchCancelRef.current = true;
    setBatchRunning(false);
  };

  const handleAddBlock = (box?: NormalizedBox) => {
    if (!activePage) return;
    const newBlock = createDefaultBlock(activePage.blocks.length + 1, box, settings);
    mutateActivePage((p) => ({
      ...p,
      blocks: sortBlocksByReadingOrder([...p.blocks, newBlock], meta.readingDirection),
    }));
    setSelectedBlockId(newBlock.id);
    setTool('select');
    if (viewMode === 'original') setViewMode('translated');
  };

  const handleDeleteBlock = (blockId: string) => {
    mutateActivePage((p) => ({
      ...p,
      blocks: sortBlocksByReadingOrder(
        p.blocks.filter((b) => b.id !== blockId),
        meta.readingDirection
      ),
    }));
    if (selectedBlockId === blockId) {
      setSelectedBlockId(null);
    }
  };

  const handleUpdateBlock = (blockId: string, patch: Partial<TextBlock>) => {
    mutateActivePage((p) => ({
      ...p,
      blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    }));
  };

  const handleUpdateBlockBox = (blockId: string, box: NormalizedBox, commitHistory = false) => {
    mutateActivePage(
      (p) => ({
        ...p,
        blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, box } : b)),
      }),
      commitHistory
    );
  };

  const handleUpdateBlockStyle = (blockId: string, patch: Partial<TextBlock['style']>) => {
    mutateActivePage((p) => ({
      ...p,
      blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, style: { ...b.style, ...patch } } : b)),
    }));
  };

  const handleUpdateBlockClean = (blockId: string, patch: Partial<TextBlock['clean']>) => {
    mutateActivePage((p) => ({
      ...p,
      blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, clean: { ...b.clean, ...patch } } : b)),
    }));
  };

  const handleApplyStyleToAll = (sourceBlockId: string) => {
    const src = activePage?.blocks.find((b) => b.id === sourceBlockId);
    if (!src) return;
    mutateActivePage((p) => ({
      ...p,
      blocks: p.blocks.map((b) =>
        b.id === sourceBlockId || b.type === 'sfx'
          ? b
          : {
              ...b,
              style: {
                ...b.style,
                fontFamily: src.style.fontFamily,
                lineHeight: src.style.lineHeight,
                uppercase: src.style.uppercase,
                bold: src.style.bold,
              },
            }
      ),
    }));
  };

  const handleRetranslateBlock = async (blockId: string, instruction?: string) => {
    if (!activePage) return;
    const block = activePage.blocks.find((b) => b.id === blockId);
    if (!block || !block.originalText.trim()) return;

    setRetranslatingBlockId(blockId);
    setBanner(null);
    setAlternatives([]);

    try {
      const contextLines = activePage.blocks
        .filter((b) => b.id !== blockId)
        .map((b) => b.translatedText || b.originalText)
        .filter(Boolean)
        .slice(0, 6);

      const res = await retranslateBlock({
        originalText: block.originalText,
        currentTranslation: block.translatedText,
        blockType: block.type,
        contextLines,
        targetLang: meta.targetLang,
        modelId: meta.activeModel,
        tone: meta.tone,
        instruction,
        glossary: settings.useGlossaryOnTranslate ? glossary : [],
      });

      handleUpdateBlock(blockId, { translatedText: res.translatedText });
      setAlternatives(res.alternatives);
    } catch (err) {
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Ошибка переперевода блока.',
      });
    } finally {
      setRetranslatingBlockId(null);
    }
  };

  const runAiFontMatch = async (page: ChapterPage, block: TextBlock, silent = false) => {
    setMatchingFontBlockId(block.id);
    if (!silent) setBanner(null);

    try {
      const res = await requestAiFontMatch({
        page,
        box: block.box,
        blockType: block.type,
        originalText: block.originalText,
        translatedText: block.translatedText,
        targetLang: meta.targetLang,
        modelId: meta.activeModel,
      });

      await Promise.allSettled(res.matches.map((m) => loadAndRegisterFont(m.family, m.cssUrl)));

      const newItems: FontLibraryItem[] = res.matches.map((m) => ({
        id: m.family,
        family: m.family,
        label: m.family,
        category: m.category,
        source: 'ai',
        reason: m.reason,
        hasCyrillic: m.hasCyrillic,
        addedAt: Date.now(),
        sourceUrl: m.sourceUrl,
      }));
      setFontLibrary((prev) => mergeFontLibraries(prev, newItems));
      setFontMatchResults((prev) => ({ ...prev, [block.id]: res }));

      const top = res.matches[0];
      if (top) {
        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  blocks: p.blocks.map((b) =>
                    b.id === block.id
                      ? {
                          ...b,
                          style: {
                            ...b.style,
                            fontFamily: top.family,
                            bold: top.bold,
                            italic: top.italic,
                            uppercase: top.uppercase,
                          },
                        }
                      : b
                  ),
                }
              : p
          )
        );
        if (!silent) {
          setBanner({
            kind: 'info',
            message: `Найден и загружен шрифт «${top.family}» (и ещё ${Math.max(0, res.matches.length - 1)} вар. в списке справа).`,
          });
        }
      }
      setFontVersion((v) => v + 1);
    } catch (err) {
      if (!silent) {
        setBanner({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Не удалось подобрать шрифт.',
        });
      }
    } finally {
      setMatchingFontBlockId(null);
    }
  };

  const handleMatchFontForBlock = async (blockId: string) => {
    if (!activePage) return;
    const block = activePage.blocks.find((b) => b.id === blockId);
    if (!block) return;
    await runAiFontMatch(activePage, block, false);
  };

  const handleApplyMatchedFont = async (blockId: string, candidate: FontMatchCandidate) => {
    await loadAndRegisterFont(candidate.family, candidate.cssUrl);
    handleUpdateBlockStyle(blockId, {
      fontFamily: candidate.family,
      bold: candidate.bold,
      italic: candidate.italic,
      uppercase: candidate.uppercase,
    });
    setFontVersion((v) => v + 1);
  };

  const handleAddFontManual = async (family: string) => {
    const added = await verifyAndAddGoogleFont(family);
    const item: FontLibraryItem = {
      id: added.family,
      family: added.family,
      label: added.family,
      category: 'sans',
      source: 'manual',
      hasCyrillic: added.hasCyrillic,
      addedAt: Date.now(),
      sourceUrl: `https://fonts.google.com/specimen/${encodeURIComponent(added.family).replace(/%20/g, '+')}`,
    };
    setFontLibrary((prev) => mergeFontLibraries(prev, [item]));
    setFontVersion((v) => v + 1);
    return { family: added.family, hasCyrillic: added.hasCyrillic };
  };

  const handleDeleteFont = (family: string) => {
    setFontLibrary((prev) => prev.filter((f) => f.source === 'builtin' || f.family !== family));
    setSettings((prev) => ({
      ...prev,
      defaultDialogueFont: prev.defaultDialogueFont === family ? 'Montserrat' : prev.defaultDialogueFont,
      defaultNarrationFont: prev.defaultNarrationFont === family ? 'Comfortaa' : prev.defaultNarrationFont,
      defaultSfxFont: prev.defaultSfxFont === family ? 'Montserrat' : prev.defaultSfxFont,
    }));
  };

  const handleAddBrushStroke = (stroke: BrushStroke) => {
    mutateActivePage((p) => ({ ...p, brushStrokes: [...p.brushStrokes, stroke] }));
  };

  const handleClearBrushStrokes = () => {
    mutateActivePage((p) => ({ ...p, brushStrokes: [] }));
  };

  const handlePickColor = (hex: string) => {
    setBrushColor(hex);
    if (selectedBlockId) {
      handleUpdateBlockClean(selectedBlockId, { mode: 'solid', fillColor: hex });
    }
    setTool('brush');
  };

  const isScanning = Boolean(activePage && scanningPageId === activePage.id);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0F1115] text-[#ECEEF2]">
      {/* Hidden input triggered from canvas empty state */}
      <input
        ref={hiddenUploadRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.cbz,.zip"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleAddFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Top Bar Contract: 3 clean zones separated by responsive gap */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#262B36] bg-[#161920] px-3 sm:gap-6 sm:px-5">
        {/* Zone 1: Single wordmark */}
        <a
          href="#downloader"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('downloader');
          }}
          className="text-sm font-bold tracking-tight text-white whitespace-nowrap shrink-0 sm:text-lg"
        >
          InkShift
        </a>

        {/* Zone 2: Clean single-line text nav links */}
        <nav
          aria-label="Основная навигация"
          className="flex min-w-0 items-center gap-2.5 text-[11px] font-medium sm:gap-6 sm:text-sm"
        >
          <button
            type="button"
            onClick={() => setActiveTab('downloader')}
            className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'downloader'
                ? 'border-[#E85D3F] text-white'
                : 'border-transparent text-[#8E97A8] hover:text-white'
            }`}
          >
            Загрузчик
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('editor')}
            className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'editor'
                ? 'border-[#E85D3F] text-white'
                : 'border-transparent text-[#8E97A8] hover:text-white'
            }`}
          >
            Редактор
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('glossary')}
            className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'glossary'
                ? 'border-[#E85D3F] text-white'
                : 'border-transparent text-[#8E97A8] hover:text-white'
            }`}
          >
            Глоссарий
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'settings'
                ? 'border-[#E85D3F] text-white'
                : 'border-transparent text-[#8E97A8] hover:text-white'
            }`}
          >
            Настройки
          </button>
        </nav>

        {/* Zone 3: Contextual primary actions (Save/Export belong to Editor workspace) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {activeTab === 'downloader' ? (
            <button
              type="button"
              onClick={() => setActiveTab('editor')}
              className="hidden items-center gap-1.5 rounded-md border border-[#2C3340] bg-[#1C2029] px-3 py-1.5 text-xs font-medium text-[#CBD2DF] transition-colors hover:border-[#414B5E] hover:text-white whitespace-nowrap shrink-0 sm:inline-flex sm:px-4 sm:py-2"
            >
              Перевод ({pages.length})
            </button>
          ) : (
            <>
              <button
                type="button"
                aria-label="Сохранить главу"
                title={
                  lastSavedAt
                    ? `Сохранить главу (Ctrl+S) · Последнее сохранение: ${formatSavedTime(lastSavedAt)}`
                    : 'Сохранить главу (Ctrl+S)'
                }
                disabled={savingChapter}
                onClick={() => void handleSaveChapter()}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 sm:px-3 sm:py-2 ${
                  justSaved
                    ? 'border-[#22C55E]/50 bg-[#22C55E]/10 text-[#86EFAC]'
                    : hasUnsavedChanges
                      ? 'border-[#E85D3F]/60 bg-[#1C2029] text-white hover:border-[#E85D3F]'
                      : 'border-[#2C3340] bg-[#161920] text-[#CBD2DF] hover:border-[#414B5E] hover:text-white'
                }`}
              >
                {savingChapter ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : justSaved ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{justSaved ? 'Сохранено' : 'Сохранить'}</span>
              </button>

              <button
                type="button"
                aria-label="Экспорт"
                onClick={() => setExportOpen(true)}
                className="inline-flex items-center gap-1 rounded-md bg-[#E85D3F] px-2 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51] whitespace-nowrap shrink-0 sm:gap-2 sm:px-4 sm:py-2"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Экспорт</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      {activeTab === 'downloader' ? (
        <DownloaderView
          onSendPagesToEditor={handleSendScrapedPagesToEditor}
          defaultQuality={settings.defaultPdfQuality}
          defaultPageSize={settings.defaultPdfPageSize}
        />
      ) : activeTab === 'glossary' ? (
        <GlossaryView
          entries={glossary}
          onAdd={(entry) =>
            setGlossary((prev) => [{ ...entry, id: `g-${Date.now()}` }, ...prev])
          }
          onDelete={(id) => setGlossary((prev) => prev.filter((g) => g.id !== id))}
        />
      ) : activeTab === 'settings' ? (
        <SettingsView
          settings={settings}
          meta={meta}
          fonts={fontLibrary}
          hasServerApiKey={hasServerApiKey}
          onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onUpdateMeta={(patch) => setMeta((prev) => ({ ...prev, ...patch }))}
          onAddFontManual={handleAddFontManual}
          onDeleteFont={handleDeleteFont}
          onResetSettings={() => setSettings(DEFAULT_APP_SETTINGS)}
        />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left rail: Pages */}
          <div className="hidden lg:flex">
            <PageSidebar
              meta={meta}
              pages={pages}
              activePageId={activePageId}
              batchRunning={batchRunning}
              batchProgress={batchProgress}
              onSelectPage={handleSelectPage}
              onAddFiles={handleAddFiles}
              onDeletePage={handleDeletePage}
              onMovePage={handleMovePage}
              onTogglePageDone={handleTogglePageDone}
              onUpdateMeta={(patch) => setMeta((prev) => ({ ...prev, ...patch }))}
              onStartBatch={handleStartBatch}
              onCancelBatch={handleCancelBatch}
              onImportProjectJson={handleImportProjectJson}
              onSaveProjectJson={handleSaveProjectJson}
              onOpenDownloader={() => setActiveTab('downloader')}
            />
          </div>

          {/* Center workspace: Toolbar + Interactive Canvas */}
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Workspace neural & tool bar */}
            <div className="shrink-0 border-b border-[#262B36] bg-[#12151B]">
              {/* Row 1: Drawing/edit tools + View Mode switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#202530] px-3 py-1.5">
                <div className="flex items-center gap-1" role="toolbar" aria-label="Инструменты холста">
                  {(
                    [
                      ['select', MousePointer2, 'Выбор и перемещение (V)'],
                      ['add-box', SquarePlus, 'Добавить текстовый блок (B)'],
                      ['brush', Eraser, 'Кисть очистки (E)'],
                      ['eyedropper', Pipette, 'Пипетка цвета фона (I)'],
                      ['hand', Hand, 'Перемещение холста (H / Space)'],
                      ['zoom', ZoomIn, 'Приближение / Лупа (Z)'],
                    ] as [EditorTool, typeof MousePointer2, string][]
                  ).map(([id, Icon, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={label}
                      title={label}
                      onClick={() => setTool(id)}
                      className={`rounded-md p-1.5 transition-colors ${
                        tool === id
                          ? 'bg-[#E85D3F] text-white'
                          : 'text-[#9BA4B5] hover:bg-[#1E232E] hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  ))}

                  <div className="mx-1 h-4 w-px bg-[#262B36]" />

                  <button
                    type="button"
                    aria-label="Отменить (Ctrl+Z)"
                    title="Отменить (Ctrl+Z)"
                    disabled={historyPast.length === 0}
                    onClick={handleUndo}
                    className="rounded-md p-1.5 text-[#9BA4B5] transition-colors hover:bg-[#1E232E] hover:text-white disabled:opacity-30"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Повторить (Ctrl+Shift+Z)"
                    title="Повторить (Ctrl+Shift+Z)"
                    disabled={historyFuture.length === 0}
                    onClick={handleRedo}
                    className="rounded-md p-1.5 text-[#9BA4B5] transition-colors hover:bg-[#1E232E] hover:text-white disabled:opacity-30"
                  >
                    <Redo2 className="h-4 w-4" />
                  </button>

                  <div className="mx-1 h-4 w-px bg-[#262B36]" />

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.translateSfxByDefault}
                    aria-label="Переводить звуки (SFX) по умолчанию"
                    title={
                      settings.translateSfxByDefault
                        ? 'Звуки (SFX) переводятся при сканировании — нажмите, чтобы пропускать'
                        : 'Звуки (SFX) пропускаются при сканировании — нажмите, чтобы переводить'
                    }
                    onClick={() =>
                      setSettings((prev) => ({
                        ...prev,
                        translateSfxByDefault: !prev.translateSfxByDefault,
                      }))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      settings.translateSfxByDefault
                        ? 'border-[#384254] bg-[#1C2029] text-[#ECEEF2] hover:border-[#E85D3F]'
                        : 'border-[#262B36] bg-[#12151B] text-[#8E97A8] hover:border-[#384254] hover:text-[#CBD2DF]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors ${
                        settings.translateSfxByDefault ? 'bg-[#E85D3F]' : 'bg-[#2C3340]'
                      }`}
                    >
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
                          settings.translateSfxByDefault ? 'translate-x-3' : 'translate-x-0.5'
                        }`}
                      />
                    </span>
                    <span>Звуки</span>
                  </button>
                </div>

                <div
                  className="flex items-center rounded-md bg-[#0F1115] p-0.5"
                  role="group"
                  aria-label="Режим просмотра"
                >
                  {(
                    [
                      ['original', 'Оригинал'],
                      ['cleaned', 'Очищено'],
                      ['translated', 'Перевод'],
                      ['compare', 'Сравнение'],
                    ] as [ViewMode, string][]
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setViewMode(mode)}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        viewMode === mode
                          ? 'bg-[#252B37] text-white'
                          : 'text-[#8E97A8] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 2: Neural model selector + language pair + Scan CTA */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Выбор нейросети"
                    value={meta.activeModel}
                    onChange={(e) => setMeta((prev) => ({ ...prev, activeModel: e.target.value as ModelId }))}
                    className="rounded-md border border-[#2C3340] bg-[#161920] px-2 py-1 text-xs font-medium text-[#ECEEF2] focus:border-[#E85D3F] focus:outline-none"
                  >
                    {MODEL_PRESETS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.shortName} · {m.speedLabel}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Исходный язык"
                    value={meta.sourceLang}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, sourceLang: e.target.value as SourceLang }))
                    }
                    className="hidden rounded-md border border-[#2C3340] bg-[#161920] px-2 py-1 text-xs text-[#CBD2DF] focus:border-[#E85D3F] focus:outline-none sm:block"
                  >
                    <option value="auto">Авто-язык</option>
                    <option value="ko">Корейский (KR)</option>
                    <option value="ja">Японский (JA)</option>
                    <option value="en">Английский (EN)</option>
                    <option value="zh">Китайский (ZH)</option>
                  </select>

                  <select
                    aria-label="Язык перевода"
                    value={meta.targetLang}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, targetLang: e.target.value as TargetLang }))
                    }
                    className="hidden rounded-md border border-[#2C3340] bg-[#161920] px-2 py-1 text-xs text-[#CBD2DF] focus:border-[#E85D3F] focus:outline-none sm:block"
                  >
                    <option value="ru">→ Русский</option>
                    <option value="en">→ English</option>
                    <option value="uk">→ Українська</option>
                  </select>

                  <select
                    aria-label="Стиль перевода"
                    value={meta.tone}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, tone: e.target.value as TranslationTone }))
                    }
                    className="hidden rounded-md border border-[#2C3340] bg-[#161920] px-2 py-1 text-xs text-[#CBD2DF] focus:border-[#E85D3F] focus:outline-none xl:block"
                  >
                    <option value="natural">Естественный</option>
                    <option value="colloquial">Разговорный</option>
                    <option value="dramatic">Драматичный</option>
                    <option value="formal">Литературный</option>
                  </select>
                </div>

                <button
                  type="button"
                  disabled={!activePage || isScanning}
                  onClick={handleScanCurrentPage}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E85D3F]/75 bg-[#E85D3F]/15 px-3 py-1 text-xs font-semibold text-[#FF8B70] transition-colors hover:bg-[#E85D3F] hover:text-white disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  {isScanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanText className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {isScanning ? 'Сканирование…' : 'Сканировать и перевести'}
                </button>
              </div>
            </div>

            {/* Inline status/error notification */}
            {banner && (
              <div
                role={banner.kind === 'error' ? 'alert' : 'status'}
                className={`flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
                  banner.kind === 'error'
                    ? 'border-[#EF4444]/35 bg-[#EF4444]/12 text-[#FCA5A5]'
                    : 'border-[#262B36] bg-[#1B2029] text-[#CBD2DF]'
                }`}
              >
                <span>{banner.message}</span>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  aria-label="Скрыть уведомление"
                  className="rounded p-0.5 hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Interactive Drafting Canvas */}
            <EditorCanvas
              page={activePage}
              viewMode={viewMode}
              tool={tool}
              selectedBlockId={selectedBlockId}
              brushColor={brushColor}
              brushSize={brushSize}
              zoom={zoom}
              onZoomChange={setZoom}
              onSelectBlock={setSelectedBlockId}
              onUpdateBlockBox={handleUpdateBlockBox}
              onUpdateBlockText={(id, text) => handleUpdateBlock(id, { translatedText: text })}
              onCreateBlockFromBox={handleAddBlock}
              onAddBrushStroke={handleAddBrushStroke}
              onPickColor={handlePickColor}
              onUploadRequest={() => hiddenUploadRef.current?.click()}
              showCanvasGrid={settings.showCanvasGrid}
              fontVersion={fontVersion}
            />

            {/* Compact mobile page switcher */}
            <div className="flex items-center gap-2 overflow-x-auto border-t border-[#262B36] bg-[#161920] px-3 py-2 lg:hidden">
              {pages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPage(p.id)}
                  className={`shrink-0 rounded-md border px-2.5 py-1 font-mono text-xs tabular-nums ${
                    p.id === activePageId
                      ? 'border-[#E85D3F] bg-[#E85D3F]/15 text-white'
                      : 'border-[#2C3340] bg-[#12151B] text-[#8E97A8]'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')}
                </button>
              ))}
              <button
                type="button"
                onClick={() => hiddenUploadRef.current?.click()}
                className="shrink-0 rounded-md border border-dashed border-[#3B4454] px-2.5 py-1 text-xs text-[#CBD2DF]"
              >
                + Файлы
              </button>
            </div>
          </main>

          {/* Right Inspector: Block list + typography & inpainting */}
          <div className="hidden md:flex">
            <BlockInspector
              blocks={activePage?.blocks || []}
              selectedBlockId={selectedBlockId}
              brushColor={brushColor}
              brushSize={brushSize}
              isBrushActive={tool === 'brush'}
              retranslatingBlockId={retranslatingBlockId}
              alternatives={alternatives}
              onSelectBlock={(id) => {
                setSelectedBlockId(id);
                setAlternatives([]);
              }}
              onAddBlock={() => handleAddBlock()}
              onDeleteBlock={handleDeleteBlock}
              onUpdateBlock={handleUpdateBlock}
              onUpdateBlockStyle={handleUpdateBlockStyle}
              onUpdateBlockClean={handleUpdateBlockClean}
              onApplyStyleToAll={handleApplyStyleToAll}
              onRetranslateBlock={handleRetranslateBlock}
              onClearAlternatives={() => setAlternatives([])}
              onBrushColorChange={setBrushColor}
              onBrushSizeChange={setBrushSize}
              onClearBrushStrokes={handleClearBrushStrokes}
              brushStrokeCount={activePage?.brushStrokes.length || 0}
              fonts={fontLibrary}
              matchingFontBlockId={matchingFontBlockId}
              fontMatchResult={selectedBlockId ? fontMatchResults[selectedBlockId] || null : null}
              onMatchFont={handleMatchFontForBlock}
              onApplyMatchedFont={handleApplyMatchedFont}
              onClearFontMatches={(blockId) =>
                setFontMatchResults((prev) => {
                  const next = { ...prev };
                  delete next[blockId];
                  return next;
                })
              }
              onDownloadFont={triggerFontFileDownload}
            />
          </div>
        </div>
      )}

      {/* Export Modal */}
      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        meta={meta}
        pages={pages}
        activePage={activePage}
        glossary={glossary}
        settings={settings}
      />
    </div>
  );
}
