import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizedToPixelRect,
  pixelRectToNormalized,
  sortBlocksByReadingOrder,
  moveBox,
  resizeBox,
  hexLuminance,
  rgbToHex,
} from './geometry';
import type { TextBlock } from '../types';

function makeBlock(id: string, ymin: number, xmin: number, ymax: number, xmax: number): TextBlock {
  return {
    id,
    order: 0,
    type: 'speech',
    box: { ymin, xmin, ymax, xmax },
    originalText: '',
    translatedText: '',
    style: {
      fontFamily: 'Montserrat',
      fontSize: 22,
      lineHeight: 1.2,
      letterSpacing: 0,
      align: 'center',
      bold: true,
      italic: false,
      uppercase: false,
      color: '#111111',
      strokeEnabled: false,
      strokeColor: '#FFFFFF',
      strokeWidth: 2,
      rotation: 0,
    },
    clean: {
      enabled: true,
      mode: 'auto',
      fillColor: '#FFFFFF',
      padding: 6,
      borderRadius: 14,
      feather: 4,
      shape: 'ellipse',
    },
  };
}

test('normalizedToPixelRect converts 0..1000 coordinates to pixel dimensions', () => {
  const rect = normalizedToPixelRect({ ymin: 100, xmin: 250, ymax: 300, xmax: 750 }, 800, 1200);
  assert.equal(rect.x, 200);
  assert.equal(rect.y, 120);
  assert.equal(rect.width, 400);
  assert.equal(rect.height, 240);
});

test('pixelRectToNormalized round-trips cleanly', () => {
  const box = pixelRectToNormalized({ x: 100, y: 200, width: 300, height: 150 }, 1000, 1000);
  assert.deepEqual(box, { xmin: 100, ymin: 200, xmax: 400, ymax: 350 });
});

test('sortBlocksByReadingOrder handles manhwa LTR and manga RTL', () => {
  const left = makeBlock('left', 100, 80, 200, 300);
  const right = makeBlock('right', 110, 620, 210, 880);
  const bottom = makeBlock('bottom', 600, 300, 720, 700);

  const ltr = sortBlocksByReadingOrder([bottom, right, left], 'ltr');
  assert.deepEqual(ltr.map((b) => b.id), ['left', 'right', 'bottom']);
  assert.deepEqual(ltr.map((b) => b.order), [1, 2, 3]);

  const rtl = sortBlocksByReadingOrder([bottom, left, right], 'rtl');
  assert.deepEqual(rtl.map((b) => b.id), ['right', 'left', 'bottom']);
});

test('moveBox clamps within 0..1000 bounds', () => {
  const moved = moveBox({ ymin: 100, xmin: 800, ymax: 250, xmax: 950 }, 200, -150);
  assert.deepEqual(moved, { xmin: 850, ymin: 0, xmax: 1000, ymax: 150 });
});

test('resizeBox enforces minimum size', () => {
  const resized = resizeBox({ ymin: 100, xmin: 100, ymax: 200, xmax: 200 }, 'se', -500, -500, 40);
  assert.deepEqual(resized, { ymin: 100, xmin: 100, ymax: 140, xmax: 140 });
});

test('hexLuminance and rgbToHex behave accurately', () => {
  assert.equal(rgbToHex(255, 255, 255), '#FFFFFF');
  assert.equal(rgbToHex(0, 128, 255), '#0080FF');
  assert.ok(hexLuminance('#FFFFFF') > 0.99);
  assert.ok(hexLuminance('#000000') < 0.01);
});
