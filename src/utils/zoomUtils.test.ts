import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  computeFitPageZoom,
  computeFitWidthView,
  computeMarqueeZoomView,
  computeZoomAroundPoint,
  stepZoom,
} from './zoomUtils';

test('clampZoom bounds values between MIN_ZOOM and MAX_ZOOM', () => {
  assert.equal(clampZoom(0.01), MIN_ZOOM);
  assert.equal(clampZoom(12), MAX_ZOOM);
  assert.equal(clampZoom(1.456), 1.46);
});

test('stepZoom zooms in and out smoothly across low and high ranges', () => {
  assert.ok(stepZoom(0.2, 'in') > 0.2);
  assert.ok(stepZoom(2, 'in') > 2);
  assert.ok(stepZoom(2, 'out') < 2);
  assert.equal(stepZoom(MAX_ZOOM, 'in'), MAX_ZOOM);
  assert.equal(stepZoom(MIN_ZOOM, 'out'), MIN_ZOOM);
});

test('computeZoomAroundPoint keeps cursor world point anchored', () => {
  const viewportSize = { width: 800, height: 600 };
  const pageSize = { width: 1000, height: 1400 };
  const pointer = { x: 520, y: 200 }; // dx = +120, dy = -100 from center

  const res = computeZoomAroundPoint({
    currentZoom: 1,
    nextZoom: 2,
    pan: { x: 0, y: 0 },
    pointerInViewport: pointer,
    viewportSize,
    pageSize,
  });

  assert.equal(res.zoom, 2);
  assert.equal(res.pan.x, -120);
  assert.equal(res.pan.y, 100);
});

test('computeFitPageZoom fits portrait page cleanly inside viewport', () => {
  const zoom = computeFitPageZoom({ width: 840, height: 740 }, { width: 1200, height: 1600 });
  assert.ok(zoom >= 0.38 && zoom <= 0.44);
});

test('computeFitWidthView fills width and aligns top of tall webtoon strip', () => {
  const res = computeFitWidthView({ width: 848, height: 700 }, { width: 800, height: 3200 });
  assert.equal(res.zoom, 1);
  assert.equal(res.pan.x, 0);
  assert.ok(res.pan.y > 0);
});

test('computeMarqueeZoomView centers and zooms onto selected box', () => {
  const res = computeMarqueeZoomView({
    normRect: { xmin: 600, ymin: 100, xmax: 900, ymax: 300 },
    viewportSize: { width: 848, height: 704 },
    pageSize: { width: 1000, height: 1400 },
  });
  assert.ok(res.zoom >= 2 && res.zoom <= 2.7);
  // Marquee center is to the right (+0.25) and top (-0.3), so pan shifts left (<0) and down (>0)
  assert.ok(res.pan.x < 0);
  assert.ok(res.pan.y > 0);
});
