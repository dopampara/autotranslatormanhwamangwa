import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Minus,
  MoveHorizontal,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type {
  BrushStroke,
  ChapterPage,
  EditorTool,
  NormalizedBox,
  TextBlock,
  ViewMode,
} from '../types';
import { renderPageToCanvas } from '../utils/canvasRenderer';
import {
  clamp,
  moveBox,
  pixelRectToNormalized,
  resizeBox,
  rgbToHex,
  type ResizeHandle,
} from '../utils/geometry';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_PRESETS,
  clampPan,
  clampZoom,
  computeFitPageZoom,
  computeFitWidthView,
  computeMarqueeZoomView,
  computeZoomAroundPoint,
  stepZoom,
} from '../utils/zoomUtils';

interface EditorCanvasProps {
  page: ChapterPage | null;
  viewMode: ViewMode;
  tool: EditorTool;
  selectedBlockId: string | null;
  brushColor: string;
  brushSize: number;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onSelectBlock: (id: string | null) => void;
  onUpdateBlockBox: (id: string, box: NormalizedBox, commitHistory?: boolean) => void;
  onUpdateBlockText: (id: string, text: string) => void;
  onCreateBlockFromBox: (box: NormalizedBox) => void;
  onAddBrushStroke: (stroke: BrushStroke) => void;
  onPickColor: (hex: string) => void;
  onUploadRequest: () => void;
  showCanvasGrid?: boolean;
  fontVersion?: number;
}

type DragState =
  | { kind: 'move'; blockId: string; startX: number; startY: number; initialBox: NormalizedBox }
  | { kind: 'resize'; blockId: string; handle: ResizeHandle; startX: number; startY: number; initialBox: NormalizedBox }
  | { kind: 'draw-box'; startX: number; startY: number; curX: number; curY: number }
  | {
      kind: 'zoom-marquee';
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      altKey: boolean;
    }
  | { kind: 'pan'; startClientX: number; startClientY: number; startPanX: number; startPanY: number }
  | { kind: 'brush'; stroke: BrushStroke }
  | null;

export function EditorCanvas({
  page,
  viewMode,
  tool,
  selectedBlockId,
  brushColor,
  brushSize,
  zoom,
  onZoomChange,
  onSelectBlock,
  onUpdateBlockBox,
  onUpdateBlockText,
  onCreateBlockFromBox,
  onAddBrushStroke,
  onPickColor,
  onUploadRequest,
  showCanvasGrid = true,
  fontVersion = 0,
}: EditorCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const compareCanvasRef = useRef<HTMLCanvasElement>(null);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [pagePixelSize, setPagePixelSize] = useState({ width: 896, height: 1152 });
  const [splitPct, setSplitPct] = useState(50);
  const [dragState, setDragState] = useState<DragState>(null);
  const [draftStroke, setDraftStroke] = useState<BrushStroke | null>(null);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [altHeld, setAltHeld] = useState(false);

  // Refs prevent stale closures during rapid wheel events or Spacebar panning
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const pagePixelSizeRef = useRef(pagePixelSize);
  pagePixelSizeRef.current = pagePixelSize;
  const hasUserZoomedRef = useRef(false);
  const spaceHeldRef = useRef(false);

  // Wait for Cyrillic comic fonts so canvas rendering is crisp immediately
  useEffect(() => {
    let alive = true;
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (alive) setFontsLoaded(true);
      });
    } else {
      setFontsLoaded(true);
    }
    return () => {
      alive = false;
    };
  }, []);

  const getFallbackPageSize = useCallback((): { width: number; height: number } => {
    if (!page) return pagePixelSizeRef.current;
    const w = Math.min(page.width || 900, 1200);
    const h = Math.round(((page.height || 1200) / Math.max(1, page.width || 900)) * w);
    return { width: w, height: h };
  }, [page]);

  const commitZoomAndPan = useCallback(
    (nextZoom: number, nextPan: { x: number; y: number }, markUserZoomed = true) => {
      if (markUserZoomed) hasUserZoomedRef.current = true;
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      onZoomChange(nextZoom);
      setPan(nextPan);
    },
    [onZoomChange]
  );

  // Fit-to-viewport helper
  const fitPage = useCallback(
    (explicitPageSize?: { width: number; height: number }) => {
      const el = containerRef.current;
      if (!el || !page) return;
      const targetSize = explicitPageSize || pagePixelSizeRef.current;
      const nextZoom = computeFitPageZoom(
        { width: el.clientWidth, height: el.clientHeight },
        targetSize
      );
      hasUserZoomedRef.current = false;
      commitZoomAndPan(nextZoom, { x: 0, y: 0 }, false);
    },
    [page, commitZoomAndPan]
  );

  const fitWidth = useCallback(() => {
    const el = containerRef.current;
    if (!el || !page) return;
    const view = computeFitWidthView(
      { width: el.clientWidth, height: el.clientHeight },
      pagePixelSizeRef.current
    );
    commitZoomAndPan(view.zoom, view.pan, true);
  }, [page, commitZoomAndPan]);

  const resetZoom100 = useCallback(() => {
    commitZoomAndPan(1, { x: 0, y: 0 }, true);
  }, [commitZoomAndPan]);

  const zoomAroundViewportPoint = useCallback(
    (nextZoom: number, pointerX: number, pointerY: number) => {
      const el = containerRef.current;
      if (!el) {
        commitZoomAndPan(clampZoom(nextZoom), panRef.current, true);
        return;
      }
      const res = computeZoomAroundPoint({
        currentZoom: zoomRef.current,
        nextZoom,
        pan: panRef.current,
        pointerInViewport: { x: pointerX, y: pointerY },
        viewportSize: { width: el.clientWidth, height: el.clientHeight },
        pageSize: pagePixelSizeRef.current,
      });
      commitZoomAndPan(res.zoom, res.pan, true);
    },
    [commitZoomAndPan]
  );

  const zoomAtCenter = useCallback(
    (nextZoom: number) => {
      const el = containerRef.current;
      if (!el) {
        commitZoomAndPan(clampZoom(nextZoom), panRef.current, true);
        return;
      }
      zoomAroundViewportPoint(nextZoom, el.clientWidth / 2, el.clientHeight / 2);
    },
    [commitZoomAndPan, zoomAroundViewportPoint]
  );

  // Reset pan/manual-zoom when page changes
  useEffect(() => {
    hasUserZoomedRef.current = false;
    setEditingBlockId(null);
    if (page) {
      const est = getFallbackPageSize();
      pagePixelSizeRef.current = est;
      setPagePixelSize(est);
      fitPage(est);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id]);

  // Auto fit only when user hasn't manually zoomed/panned
  useEffect(() => {
    if (!page) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!hasUserZoomedRef.current) {
        fitPage();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [page, fitPage]);

  // Non-passive wheel listener so mouse wheel zooms toward cursor cleanly without page scroll warnings
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !page) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();

      // Shift + Wheel scrolls vertically along tall webtoon strips when zoomed
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const curZoom = zoomRef.current;
        const nextPan = clampPan(
          {
            x: panRef.current.x - e.deltaX,
            y: panRef.current.y - e.deltaY,
          },
          {
            width: pagePixelSizeRef.current.width * curZoom,
            height: pagePixelSizeRef.current.height * curZoom,
          },
          { width: el.clientWidth, height: el.clientHeight }
        );
        hasUserZoomedRef.current = true;
        panRef.current = nextPan;
        setPan(nextPan);
        return;
      }

      if (Math.abs(e.deltaY) < 0.01) return;
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const curZoom = zoomRef.current;
      // Smooth continuous scale for trackpad pinch / small deltas; crisp step for mouse wheel clicks
      const factor =
        Math.abs(e.deltaY) < 25 ? Math.exp(-e.deltaY * 0.012) : e.deltaY < 0 ? 1.15 : 1 / 1.15;
      let targetZoom = clampZoom(curZoom * factor);
      if (targetZoom === curZoom) {
        targetZoom = stepZoom(curZoom, e.deltaY < 0 ? 'in' : 'out');
      }
      zoomAroundViewportPoint(targetZoom, pointerX, pointerY);
    };

    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeWheel);
  }, [page, zoomAroundViewportPoint]);

  // Keyboard shortcuts for zoom (+, -, 0, Ctrl+1) and temporary Spacebar panning
  useEffect(() => {
    if (!page) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltHeld(true);

      const target = e.target as HTMLElement | null;
      const inInput =
        Boolean(target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) ||
        Boolean(target?.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomAtCenter(stepZoom(zoomRef.current, 'in'));
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '-') {
        e.preventDefault();
        zoomAtCenter(stepZoom(zoomRef.current, 'out'));
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        fitPage();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '1') {
        e.preventDefault();
        resetZoom100();
        return;
      }

      if (inInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true;
          setSpaceHeld(true);
        }
        return;
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAtCenter(stepZoom(zoomRef.current, 'in'));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtCenter(stepZoom(zoomRef.current, 'out'));
      } else if (e.key === '0') {
        e.preventDefault();
        fitPage();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltHeld(false);
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };

    const onBlur = () => {
      spaceHeldRef.current = false;
      setSpaceHeld(false);
      setAltHeld(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [page, zoomAtCenter, fitPage, resetZoom100]);

  // Render active page canvas
  useEffect(() => {
    if (!page || !mainCanvasRef.current) return;
    let cancelled = false;
    const targetMode: ViewMode = viewMode === 'compare' ? 'translated' : viewMode;

    renderPageToCanvas(mainCanvasRef.current, {
      page,
      viewMode: targetMode,
      targetWidth: 1200,
      draftStroke,
    })
      .then((dims) => {
        if (!cancelled) {
          pagePixelSizeRef.current = dims;
          setPagePixelSize(dims);
          if (!hasUserZoomedRef.current) {
            fitPage(dims);
          }
        }
      })
      .catch((err) => {
        console.error('Canvas render error:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [page, viewMode, draftStroke, fontsLoaded, fontVersion, fitPage]);

  // Render original comparison overlay canvas when in compare mode
  useEffect(() => {
    if (!page || viewMode !== 'compare' || !compareCanvasRef.current) return;
    let cancelled = false;
    renderPageToCanvas(compareCanvasRef.current, {
      page,
      viewMode: 'original',
      targetWidth: 1200,
    }).catch((err) => {
      if (!cancelled) console.error('Compare canvas render error:', err);
    });
    return () => {
      cancelled = true;
    };
  }, [page, viewMode, fontsLoaded, fontVersion]);

  // Helper to convert pointer event to normalized 0..1000 canvas coordinates
  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = clamp(((clientX - rect.left) / Math.max(1, rect.width)) * 1000, 0, 1000);
    const y = clamp(((clientY - rect.top) / Math.max(1, rect.height)) * 1000, 0, 1000);
    return { x, y };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!page) return;

    if (tool === 'hand' || spaceHeldRef.current || e.button === 1) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      });
      return;
    }

    if (tool === 'zoom') {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        kind: 'zoom-marquee',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: pt.x,
        startY: pt.y,
        curX: pt.x,
        curY: pt.y,
        altKey: e.altKey,
      });
      return;
    }

    if (tool === 'eyedropper') {
      const canvas = mainCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width);
      const py = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height);
      if (px >= 0 && px < canvas.width && py >= 0 && py < canvas.height) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const data = ctx.getImageData(px, py, 1, 1).data;
          onPickColor(rgbToHex(data[0], data[1], data[2]));
        }
      }
      return;
    }

    if (tool === 'brush') {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      const stroke: BrushStroke = {
        id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        color: brushColor,
        size: brushSize,
        feather: 0.35,
        points: [pt],
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftStroke(stroke);
      setDragState({ kind: 'brush', stroke });
      return;
    }

    if (tool === 'add-box') {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({ kind: 'draw-box', startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
      return;
    }

    // Select tool clicking blank canvas clears selection
    if (e.target === e.currentTarget || e.target === mainCanvasRef.current || e.target === compareCanvasRef.current) {
      onSelectBlock(null);
      setEditingBlockId(null);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState || !page) return;

    if (dragState.kind === 'pan') {
      const el = containerRef.current;
      const curZoom = zoomRef.current;
      const rawPan = {
        x: dragState.startPanX + (e.clientX - dragState.startClientX),
        y: dragState.startPanY + (e.clientY - dragState.startClientY),
      };
      const clamped = el
        ? clampPan(
            rawPan,
            {
              width: pagePixelSizeRef.current.width * curZoom,
              height: pagePixelSizeRef.current.height * curZoom,
            },
            { width: el.clientWidth, height: el.clientHeight }
          )
        : rawPan;
      hasUserZoomedRef.current = true;
      panRef.current = clamped;
      setPan(clamped);
      return;
    }

    const pt = getNormalizedCoords(e.clientX, e.clientY);

    if (dragState.kind === 'zoom-marquee') {
      setDragState({ ...dragState, curX: pt.x, curY: pt.y });
      return;
    }

    if (dragState.kind === 'brush') {
      const nextStroke: BrushStroke = {
        ...dragState.stroke,
        points: [...dragState.stroke.points, pt],
      };
      setDragState({ kind: 'brush', stroke: nextStroke });
      setDraftStroke(nextStroke);
      return;
    }

    if (dragState.kind === 'draw-box') {
      setDragState({ ...dragState, curX: pt.x, curY: pt.y });
      return;
    }

    if (dragState.kind === 'move') {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      onUpdateBlockBox(dragState.blockId, moveBox(dragState.initialBox, dx, dy), false);
      return;
    }

    if (dragState.kind === 'resize') {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      onUpdateBlockBox(
        dragState.blockId,
        resizeBox(dragState.initialBox, dragState.handle, dx, dy, 35),
        false
      );
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState) return;

    if (dragState.kind === 'zoom-marquee') {
      const el = containerRef.current;
      const dist = Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY);
      if (dist < 8 && el) {
        const rect = el.getBoundingClientRect();
        const dir = dragState.altKey || e.altKey ? 'out' : 'in';
        zoomAroundViewportPoint(
          stepZoom(zoomRef.current, dir, 1.35),
          e.clientX - rect.left,
          e.clientY - rect.top
        );
      } else if (el) {
        const xmin = Math.min(dragState.startX, dragState.curX);
        const xmax = Math.max(dragState.startX, dragState.curX);
        const ymin = Math.min(dragState.startY, dragState.curY);
        const ymax = Math.max(dragState.startY, dragState.curY);
        if (xmax - xmin > 12 && ymax - ymin > 12) {
          const view = computeMarqueeZoomView({
            normRect: { xmin, ymin, xmax, ymax },
            viewportSize: { width: el.clientWidth, height: el.clientHeight },
            pageSize: pagePixelSizeRef.current,
          });
          commitZoomAndPan(view.zoom, view.pan, true);
        }
      }
      setDragState(null);
      return;
    }

    if (dragState.kind === 'brush') {
      onAddBrushStroke(dragState.stroke);
      setDraftStroke(null);
    } else if (dragState.kind === 'draw-box') {
      const x = Math.min(dragState.startX, dragState.curX);
      const y = Math.min(dragState.startY, dragState.curY);
      const w = Math.abs(dragState.curX - dragState.startX);
      const h = Math.abs(dragState.curY - dragState.startY);
      if (w > 24 && h > 18) {
        onCreateBlockFromBox(pixelRectToNormalized({ x, y, width: w, height: h }, 1000, 1000));
      }
    } else if (dragState.kind === 'move' || dragState.kind === 'resize') {
      const pt = getNormalizedCoords(e.clientX, e.clientY);
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      const nextBox =
        dragState.kind === 'move'
          ? moveBox(dragState.initialBox, dx, dy)
          : resizeBox(dragState.initialBox, dragState.handle, dx, dy, 35);
      onUpdateBlockBox(dragState.blockId, nextBox, true);
    }

    setDragState(null);
  };

  const startMoveBlock = (e: React.PointerEvent, block: TextBlock) => {
    if (tool !== 'select' || spaceHeldRef.current || e.button === 1) return;
    e.stopPropagation();
    onSelectBlock(block.id);
    const pt = getNormalizedCoords(e.clientX, e.clientY);
    (e.currentTarget.closest('[data-stage="true"]') as HTMLElement | null)?.setPointerCapture?.(
      e.pointerId
    );
    setDragState({
      kind: 'move',
      blockId: block.id,
      startX: pt.x,
      startY: pt.y,
      initialBox: block.box,
    });
  };

  const startResizeBlock = (e: React.PointerEvent, block: TextBlock, handle: ResizeHandle) => {
    if (tool !== 'select' || spaceHeldRef.current || e.button === 1) return;
    e.stopPropagation();
    onSelectBlock(block.id);
    const pt = getNormalizedCoords(e.clientX, e.clientY);
    (e.currentTarget.closest('[data-stage="true"]') as HTMLElement | null)?.setPointerCapture?.(
      e.pointerId
    );
    setDragState({
      kind: 'resize',
      blockId: block.id,
      handle,
      startX: pt.x,
      startY: pt.y,
      initialBox: block.box,
    });
  };

  if (!page) {
    return (
      <div className={`${showCanvasGrid ? 'studio-canvas-mat' : 'bg-[#0B0D11]'} flex flex-1 flex-col items-center justify-center p-8 text-center`}>
        <div className="max-w-sm">
          <h2 className="text-lg font-semibold text-white">Нет открытой страницы</h2>
          <p className="mt-2 text-sm text-[#8E97A8]">
            Загрузите изображения манги/манхвы или архив CBZ, чтобы начать распознавание и перевод.
          </p>
          <button
            type="button"
            onClick={onUploadRequest}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-[#E85D3F] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#F06D51]"
          >
            Выбрать файлы
          </button>
        </div>
      </div>
    );
  }

  const displayW = Math.round(pagePixelSize.width * zoom);
  const displayH = Math.round(pagePixelSize.height * zoom);
  const isPanCursor = tool === 'hand' || spaceHeld || dragState?.kind === 'pan';
  const cursorClass = isPanCursor
    ? dragState?.kind === 'pan'
      ? 'cursor-grabbing'
      : 'cursor-grab'
    : tool === 'zoom'
      ? altHeld
        ? 'cursor-zoom-out'
        : 'cursor-zoom-in'
      : tool === 'add-box'
        ? 'cursor-crosshair'
        : tool === 'brush'
          ? 'cursor-cell'
          : tool === 'eyedropper'
            ? 'cursor-copy'
            : 'cursor-default';

  const drawBoxRect =
    dragState?.kind === 'draw-box' || dragState?.kind === 'zoom-marquee'
      ? {
          left: `${Math.min(dragState.startX, dragState.curX) / 10}%`,
          top: `${Math.min(dragState.startY, dragState.curY) / 10}%`,
          width: `${Math.abs(dragState.curX - dragState.startX) / 10}%`,
          height: `${Math.abs(dragState.curY - dragState.startY) / 10}%`,
        }
      : null;

  const zoomPct = Math.round(zoom * 100);
  const presetValues = Array.from(new Set([...ZOOM_PRESETS.map((z) => Math.round(z * 100)), zoomPct])).sort(
    (a, b) => a - b
  );

  return (
    <div
      ref={containerRef}
      className={`${showCanvasGrid ? 'studio-canvas-mat' : 'bg-[#0B0D11]'} relative flex flex-1 items-center justify-center overflow-hidden`}
    >
      {/* Zoomed & panned page stage */}
      <div
        data-stage="true"
        data-testid="editor-canvas-stage"
        data-zoom={zoomPct}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        style={{
          width: `${displayW}px`,
          height: `${displayH}px`,
          transform: `translate(${pan.x}px, ${pan.y}px)`,
        }}
        className={`relative shrink-0 select-none shadow-[0_24px_60px_rgba(0,0,0,0.65)] ${cursorClass}`}
      >
        {/* Main rendered canvas */}
        <canvas
          ref={mainCanvasRef}
          data-testid="main-page-canvas"
          className="block h-full w-full"
        />

        {/* Compare mode clipped original layer */}
        {viewMode === 'compare' && (
          <>
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            >
              <canvas ref={compareCanvasRef} className="block h-full w-full" />
              <div className="pointer-events-none absolute top-3 left-3 rounded bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white">
                Оригинал
              </div>
            </div>
            <div className="pointer-events-none absolute top-3 right-3 rounded bg-[#E85D3F]/90 px-2 py-0.5 text-[11px] font-medium text-white">
              Перевод
            </div>
            <div
              className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-[#E85D3F]"
              style={{ left: `${splitPct}%` }}
            >
              <div className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#E85D3F] text-[10px] font-bold text-white shadow-md">
                ↔
              </div>
            </div>
          </>
        )}

        {/* Interactive bounding-box overlay layer */}
        {viewMode !== 'compare' && tool !== 'brush' && tool !== 'eyedropper' && (
          <div className="pointer-events-none absolute inset-0">
            {page.blocks.map((block) => {
              const isSelected = block.id === selectedBlockId;
              const isEditing = block.id === editingBlockId;
              const left = block.box.xmin / 10;
              const top = block.box.ymin / 10;
              const width = (block.box.xmax - block.box.xmin) / 10;
              const height = (block.box.ymax - block.box.ymin) / 10;

              return (
                <div
                  key={block.id}
                  data-block-id={block.id}
                  onPointerDown={(e) => startMoveBlock(e, block)}
                  onDoubleClick={(e) => {
                    if (spaceHeldRef.current || tool !== 'select') return;
                    e.stopPropagation();
                    onSelectBlock(block.id);
                    setEditingBlockId(block.id);
                  }}
                  style={{
                    left: `${left}%`,
                    top: `${top}%`,
                    width: `${width}%`,
                    height: `${height}%`,
                  }}
                  className={`${
                    tool === 'select' && !spaceHeld ? 'pointer-events-auto' : 'pointer-events-none'
                  } absolute transition-colors ${
                    isSelected
                      ? 'border-2 border-[#E85D3F]/85'
                      : 'border border-dashed border-transparent hover:border-[#E85D3F]/65'
                  }`}
                >
                  {/* Order index indicator */}
                  <span
                    className={`pointer-events-none absolute -top-2.5 -left-2.5 flex h-5 min-w-5 items-center justify-center rounded px-1 font-mono text-[10px] font-bold tabular-nums shadow transition-opacity ${
                      isSelected
                        ? 'bg-[#E85D3F] text-white opacity-100'
                        : 'bg-[#1C2029]/90 text-[#ECEEF2] opacity-80'
                    }`}
                  >
                    {block.order}
                  </span>

                  {/* Direct inline text editor on double click */}
                  {isEditing && (
                    <textarea
                      autoFocus
                      aria-label={`Быстрое редактирование блока ${block.order}`}
                      value={block.translatedText}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateBlockText(block.id, e.target.value)}
                      onBlur={() => setEditingBlockId(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditingBlockId(null);
                      }}
                      className="h-full w-full resize-none rounded border-2 border-[#E85D3F] bg-white/95 p-1.5 text-center text-xs font-semibold text-[#111318] shadow-lg focus:outline-none"
                    />
                  )}

                  {/* Corner resize handles when selected */}
                  {isSelected && !isEditing && tool === 'select' && (
                    <>
                      {(
                        [
                          ['nw', '-top-1.5 -left-1.5 cursor-nwse-resize'],
                          ['ne', '-top-1.5 -right-1.5 cursor-nesw-resize'],
                          ['sw', '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                          ['se', '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                        ] as [ResizeHandle, string][]
                      ).map(([handle, posClass]) => (
                        <button
                          key={handle}
                          type="button"
                          aria-label={`Изменить размер блока (${handle})`}
                          onPointerDown={(e) => startResizeBlock(e, block, handle)}
                          className={`absolute h-3 w-3 rounded-sm border border-[#161920] bg-white shadow hover:bg-[#E85D3F] ${posClass}`}
                        />
                      ))}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Active draw-box or zoom marquee */}
        {drawBoxRect && (
          <div
            style={drawBoxRect}
            className={`pointer-events-none absolute border-2 border-dashed ${
              dragState?.kind === 'zoom-marquee'
                ? 'border-[#38BDF8] bg-[#38BDF8]/15'
                : 'border-[#E85D3F] bg-[#E85D3F]/15'
            }`}
          />
        )}
      </div>

      {/* Dedicated floating compare slider positioned cleanly above zoom bar */}
      {viewMode === 'compare' && (
        <div className="absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-[#2C3340] bg-[#161920]/95 px-3.5 py-2 shadow-xl backdrop-blur">
          <span className="text-[11px] font-medium text-[#B7C0CE] whitespace-nowrap">Оригинал</span>
          <input
            type="range"
            aria-label="Ползунок сравнения оригинала и перевода"
            min={0}
            max={100}
            value={splitPct}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            className="w-44 cursor-ew-resize accent-[#E85D3F] sm:w-56"
          />
          <span className="text-[11px] font-medium text-[#E85D3F] whitespace-nowrap">Перевод</span>
        </div>
      )}

      {/* Floating bottom studio zoom dock */}
      <div
        role="group"
        aria-label="Управление масштабом"
        title="Колесо мыши — приближение к курсору · Space + перетаскивание — перемещение · Z — лупа"
        className="absolute bottom-4 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-1 rounded-lg border border-[#2C3340] bg-[#161920]/95 px-2 py-1 shadow-xl backdrop-blur"
      >
        <button
          type="button"
          aria-label="Уменьшить масштаб"
          title="Уменьшить (-)"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => zoomAtCenter(stepZoom(zoom, 'out'))}
          className="rounded p-1.5 text-[#B7C0CE] hover:bg-[#232833] hover:text-white disabled:opacity-35"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <input
          type="range"
          aria-label="Ползунок масштаба"
          min={Math.round(MIN_ZOOM * 100)}
          max={Math.round(MAX_ZOOM * 100)}
          step={5}
          value={zoomPct}
          onChange={(e) => zoomAtCenter(Number(e.target.value) / 100)}
          className="hidden w-24 cursor-pointer accent-[#E85D3F] sm:block"
        />

        <button
          type="button"
          aria-label="Увеличить масштаб"
          title="Увеличить (+)"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => zoomAtCenter(stepZoom(zoom, 'in'))}
          className="rounded p-1.5 text-[#B7C0CE] hover:bg-[#232833] hover:text-white disabled:opacity-35"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>

        <select
          aria-label="Выбор масштаба"
          value={String(zoomPct)}
          onChange={(e) => zoomAtCenter(Number(e.target.value) / 100)}
          className="rounded border border-[#2C3340] bg-[#0F1115] px-1.5 py-1 font-mono text-xs text-[#ECEEF2] tabular-nums focus:border-[#E85D3F] focus:outline-none"
        >
          {presetValues.map((pct) => (
            <option key={pct} value={String(pct)}>
              {pct}%
            </option>
          ))}
        </select>

        <div className="mx-1 h-4 w-px bg-[#262B36]" />

        <button
          type="button"
          aria-label="По ширине страницы"
          title="Подогнать по ширине"
          onClick={fitWidth}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#B7C0CE] hover:bg-[#232833] hover:text-white whitespace-nowrap shrink-0"
        >
          <MoveHorizontal className="h-3 w-3" />
          <span className="hidden md:inline">По ширине</span>
        </button>

        <button
          type="button"
          aria-label="Вписать страницу"
          title="Вписать целиком (0)"
          onClick={() => fitPage()}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#B7C0CE] hover:bg-[#232833] hover:text-white whitespace-nowrap shrink-0"
        >
          {zoom > 1 ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          Вписать
        </button>

        <button
          type="button"
          aria-label="Масштаб 100%"
          title="100% (Ctrl+1)"
          onClick={resetZoom100}
          className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-[#B7C0CE] hover:bg-[#232833] hover:text-white whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3 w-3" />
          <span className="hidden sm:inline tabular-nums">100%</span>
        </button>
      </div>
    </div>
  );
}
