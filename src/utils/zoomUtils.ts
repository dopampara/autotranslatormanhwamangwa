import { clamp } from './geometry';

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 5;
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5] as const;

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export function clampZoom(zoom: number, min = MIN_ZOOM, max = MAX_ZOOM): number {
  if (!Number.isFinite(zoom)) return 1;
  return Number(clamp(zoom, min, max).toFixed(2));
}

export function stepZoom(currentZoom: number, direction: 'in' | 'out', factor = 1.2): number {
  const safeZoom = clampZoom(currentZoom);
  const raw = direction === 'in' ? safeZoom * factor : safeZoom / factor;
  // Ensure noticeable movement even at low zoom after 2-decimal rounding
  const stepped = clampZoom(raw);
  if (stepped === safeZoom) {
    return clampZoom(direction === 'in' ? safeZoom + 0.05 : safeZoom - 0.05);
  }
  return stepped;
}

export function clampPan(
  pan: Point,
  displaySize: Size,
  viewportSize: Size,
  visibleMargin = 96
): Point {
  const maxX = Math.max(40, displaySize.width / 2 + viewportSize.width / 2 - visibleMargin);
  const maxY = Math.max(40, displaySize.height / 2 + viewportSize.height / 2 - visibleMargin);
  return {
    x: Math.round(clamp(pan.x, -maxX, maxX)),
    y: Math.round(clamp(pan.y, -maxY, maxY)),
  };
}

/**
 * Computes new zoom & pan so the canvas point directly under `pointerInViewport`
 * stays anchored under the cursor after zooming.
 */
export function computeZoomAroundPoint(params: {
  currentZoom: number;
  nextZoom: number;
  pan: Point;
  pointerInViewport: Point;
  viewportSize: Size;
  pageSize: Size;
}): { zoom: number; pan: Point } {
  const currentZoom = clampZoom(params.currentZoom);
  const nextZoom = clampZoom(params.nextZoom);
  const { pan, pointerInViewport, viewportSize, pageSize } = params;

  if (nextZoom === currentZoom || viewportSize.width <= 0 || viewportSize.height <= 0) {
    return { zoom: nextZoom, pan };
  }

  const dx = pointerInViewport.x - viewportSize.width / 2;
  const dy = pointerInViewport.y - viewportSize.height / 2;

  const rawPanX = dx - ((dx - pan.x) / currentZoom) * nextZoom;
  const rawPanY = dy - ((dy - pan.y) / currentZoom) * nextZoom;

  const clampedPan = clampPan(
    { x: rawPanX, y: rawPanY },
    { width: pageSize.width * nextZoom, height: pageSize.height * nextZoom },
    viewportSize
  );

  return { zoom: nextZoom, pan: clampedPan };
}

export function computeFitPageZoom(viewportSize: Size, pageSize: Size, maxAutoZoom = 1.35): number {
  if (pageSize.width <= 0 || pageSize.height <= 0) return 1;
  const availW = Math.max(180, viewportSize.width - 40);
  const availH = Math.max(200, viewportSize.height - 104);
  const ratio = Math.min(availW / pageSize.width, availH / pageSize.height, maxAutoZoom);
  return clampZoom(ratio);
}

export function computeFitWidthView(viewportSize: Size, pageSize: Size): { zoom: number; pan: Point } {
  if (pageSize.width <= 0 || pageSize.height <= 0) {
    return { zoom: 1, pan: { x: 0, y: 0 } };
  }
  const availW = Math.max(180, viewportSize.width - 48);
  const availH = Math.max(200, viewportSize.height - 104);
  const zoom = clampZoom(availW / pageSize.width);
  const displayH = pageSize.height * zoom;
  // When fitting width on a tall webtoon page, align near the top edge rather than center
  const initialPanY = displayH > availH ? Math.round((displayH - availH) / 2 - 12) : 0;
  return {
    zoom,
    pan: clampPan(
      { x: 0, y: initialPanY },
      { width: pageSize.width * zoom, height: displayH },
      viewportSize
    ),
  };
}

export function computeMarqueeZoomView(params: {
  normRect: { xmin: number; ymin: number; xmax: number; ymax: number };
  viewportSize: Size;
  pageSize: Size;
}): { zoom: number; pan: Point } {
  const { normRect, viewportSize, pageSize } = params;
  const boxW = Math.max(24, ((normRect.xmax - normRect.xmin) / 1000) * pageSize.width);
  const boxH = Math.max(24, ((normRect.ymax - normRect.ymin) / 1000) * pageSize.height);

  const availW = Math.max(180, viewportSize.width - 48);
  const availH = Math.max(200, viewportSize.height - 104);
  const zoom = clampZoom(Math.min(availW / boxW, availH / boxH));

  const normCenterX = (normRect.xmin + normRect.xmax) / 2 / 1000 - 0.5;
  const normCenterY = (normRect.ymin + normRect.ymax) / 2 / 1000 - 0.5;

  const rawPan = {
    x: -normCenterX * pageSize.width * zoom,
    y: -normCenterY * pageSize.height * zoom,
  };

  return {
    zoom,
    pan: clampPan(
      rawPan,
      { width: pageSize.width * zoom, height: pageSize.height * zoom },
      viewportSize
    ),
  };
}
