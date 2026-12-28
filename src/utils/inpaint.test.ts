import test from 'node:test';
import assert from 'node:assert/strict';
import { inpaintTextOnlyRegion } from './inpaint.ts';

function makeImage(w: number, h: number, fill: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

function setRect(data: Uint8ClampedArray, w: number, x0: number, y0: number, rw: number, rh: number, color: [number, number, number]) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const i = (y * w + x) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
    }
  }
}

test('inpaintTextOnlyRegion erases dark text inside flat white bubble without touching bubble background', () => {
  const w = 60;
  const h = 40;
  const img = makeImage(w, h, () => [252, 252, 252]);
  // Draw a dark text stroke in the center
  setRect(img, w, 20, 15, 20, 6, [18, 20, 24]);

  const stats = inpaintTextOnlyRegion(img, w, h, { x: 8, y: 6, width: 44, height: 28 });
  assert.equal(stats.backgroundType, 'flat');
  assert.ok(stats.maskedPixels > 80);

  // Center of erased text stroke should match white bubble color
  const centerIdx = (18 * w + 30) * 4;
  assert.ok(img[centerIdx] >= 245 && img[centerIdx + 1] >= 245 && img[centerIdx + 2] >= 245);
});

test('inpaintTextOnlyRegion erases bright outlined SFX over a gradient sky while preserving gradient pixels', () => {
  const w = 80;
  const h = 60;
  const bg = (x: number, y: number): [number, number, number] => [
    Math.round(20 + (x / w) * 60),
    Math.round(40 + (y / h) * 80),
    Math.round(90 + (x / w) * 70),
  ];
  const img = makeImage(w, h, bg);
  const original = new Uint8ClampedArray(img);

  // Draw an outlined bright cyan SFX glyph in the middle
  setRect(img, w, 24, 20, 30, 16, [10, 14, 24]); // dark outline
  setRect(img, w, 27, 23, 24, 10, [130, 240, 255]); // bright cyan fill

  const stats = inpaintTextOnlyRegion(img, w, h, { x: 12, y: 10, width: 56, height: 40 }, { isSfx: true });
  assert.equal(stats.backgroundType, 'textured');
  assert.ok(stats.maskRatio > 0.1 && stats.maskRatio < 0.65);

  // Corner background pixels inside the box must remain untouched (exact original gradient!)
  const untouchedIdx = (14 * w + 16) * 4;
  assert.equal(img[untouchedIdx], original[untouchedIdx]);
  assert.equal(img[untouchedIdx + 1], original[untouchedIdx + 1]);
  assert.equal(img[untouchedIdx + 2], original[untouchedIdx + 2]);

  // Where the bright cyan SFX was, luminance should now closely match the underlying gradient
  const sfxCenterIdx = (28 * w + 39) * 4;
  const origR = original[sfxCenterIdx];
  const origG = original[sfxCenterIdx + 1];
  const origB = original[sfxCenterIdx + 2];
  const err =
    Math.abs(img[sfxCenterIdx] - origR) +
    Math.abs(img[sfxCenterIdx + 1] - origG) +
    Math.abs(img[sfxCenterIdx + 2] - origB);
  assert.ok(err < 70, `Expected inpainted SFX pixel close to gradient, got error=${err}`);
});

test('inpaintTextOnlyRegion leaves an empty region unchanged', () => {
  const w = 40;
  const h = 40;
  const img = makeImage(w, h, () => [120, 130, 140]);
  const snapshot = new Uint8ClampedArray(img);

  const stats = inpaintTextOnlyRegion(img, w, h, { x: 5, y: 5, width: 30, height: 30 });
  assert.equal(stats.maskedPixels, 0);
  assert.deepEqual(img, snapshot);
});

test('inpaintTextOnlyRegion erases text inside white bubble even when box overlaps dark border and background', () => {
  const w = 80;
  const h = 60;
  // Dark blue background outside the bubble
  const img = makeImage(w, h, () => [20, 35, 65]);
  // Black border rect + white bubble interior
  setRect(img, w, 10, 10, 60, 40, [15, 18, 24]);
  setRect(img, w, 14, 14, 52, 32, [255, 255, 255]);
  // Floating dark text inside the bubble
  setRect(img, w, 26, 26, 28, 8, [18, 20, 24]);

  // Box intentionally extends beyond the black bubble border into the dark blue background!
  const stats = inpaintTextOnlyRegion(img, w, h, { x: 4, y: 4, width: 72, height: 52 });
  assert.equal(stats.backgroundType, 'flat');

  // Floating text inside the bubble must be erased to white
  const textIdx = (30 * w + 40) * 4;
  assert.ok(img[textIdx] >= 245 && img[textIdx + 1] >= 245 && img[textIdx + 2] >= 245);

  // Black bubble border must remain untouched!
  const borderIdx = (12 * w + 40) * 4;
  assert.ok(img[borderIdx] <= 25 && img[borderIdx + 1] <= 25 && img[borderIdx + 2] <= 30);

  // Dark blue exterior background must remain untouched!
  const outIdx = (6 * w + 6) * 4;
  assert.equal(img[outIdx], 20);
  assert.equal(img[outIdx + 1], 35);
  assert.equal(img[outIdx + 2], 65);
});

test('inpaintTextOnlyRegion completely removes thick 7px dark outline around bright SFX over split ledge background without leaving black blotch', () => {
  const w = 140;
  const h = 100;
  // Two-tone scene: upper dark teal night wall + lower bright blue-gray concrete ledge
  const bg = (_x: number, y: number): [number, number, number] =>
    y < 52 ? [24, 48, 76] : [82, 118, 148];
  const img = makeImage(w, h, bg);
  const original = new Uint8ClampedArray(img);

  // Thick 7px black outline around bright cyan SFX crossing the horizontal ledge
  setRect(img, w, 46, 32, 48, 36, [8, 12, 22]); // thick dark outline
  setRect(img, w, 53, 39, 34, 22, [124, 232, 255]); // bright cyan fill

  const stats = inpaintTextOnlyRegion(img, w, h, { x: 24, y: 14, width: 92, height: 72 }, { isSfx: true, scale: 1 });
  assert.equal(stats.backgroundType, 'textured');

  // Verify corner background pixels are byte-for-byte untouched
  const cornerIdx = (18 * w + 28) * 4;
  assert.equal(img[cornerIdx], original[cornerIdx]);
  assert.equal(img[cornerIdx + 1], original[cornerIdx + 1]);
  assert.equal(img[cornerIdx + 2], original[cornerIdx + 2]);

  // Verify center of the former cyan glyph does NOT turn into a black ink blotch (no residual dark outline bleeding!)
  const upperCenterIdx = (44 * w + 70) * 4;
  const lowerCenterIdx = (58 * w + 70) * 4;
  const upperErr =
    Math.abs(img[upperCenterIdx] - original[upperCenterIdx]) +
    Math.abs(img[upperCenterIdx + 1] - original[upperCenterIdx + 1]) +
    Math.abs(img[upperCenterIdx + 2] - original[upperCenterIdx + 2]);
  const lowerErr =
    Math.abs(img[lowerCenterIdx] - original[lowerCenterIdx]) +
    Math.abs(img[lowerCenterIdx + 1] - original[lowerCenterIdx + 1]) +
    Math.abs(img[lowerCenterIdx + 2] - original[lowerCenterIdx + 2]);

  assert.ok(upperErr < 45, `Expected clean upper teal wall, got RGB=${img[upperCenterIdx]},${img[upperCenterIdx + 1]},${img[upperCenterIdx + 2]} (err=${upperErr})`);
  assert.ok(lowerErr < 45, `Expected clean lower concrete ledge, got RGB=${img[lowerCenterIdx]},${img[lowerCenterIdx + 1]},${img[lowerCenterIdx + 2]} (err=${lowerErr})`);

  // Verify the outer edge of the former 7px black outline is ALSO erased (no leftover halo!)
  const outlineEdgeIdx = (34 * w + 70) * 4;
  const outlineErr =
    Math.abs(img[outlineEdgeIdx] - original[outlineEdgeIdx]) +
    Math.abs(img[outlineEdgeIdx + 1] - original[outlineEdgeIdx + 1]) +
    Math.abs(img[outlineEdgeIdx + 2] - original[outlineEdgeIdx + 2]);
  assert.ok(outlineErr < 45, `Expected outline edge removed cleanly, got err=${outlineErr}`);
});

test('inpaintTextOnlyRegion erases white text inside a dark speech bubble', () => {
  const w = 64;
  const h = 44;
  const img = makeImage(w, h, () => [18, 20, 26]);
  setRect(img, w, 18, 16, 28, 10, [245, 247, 250]);

  const stats = inpaintTextOnlyRegion(img, w, h, { x: 6, y: 6, width: 52, height: 32 });
  assert.equal(stats.backgroundType, 'flat');
  const textIdx = (21 * w + 32) * 4;
  assert.ok(img[textIdx] <= 28 && img[textIdx + 1] <= 30 && img[textIdx + 2] <= 36);
});

test('inpaintTextOnlyRegion still erases a small letter touching one side of a tight box overlapping a bubble border', () => {
  const w = 80;
  const h = 60;
  const img = makeImage(w, h, () => [20, 30, 55]);
  // Black bubble border + white interior
  setRect(img, w, 10, 10, 60, 40, [15, 18, 24]);
  setRect(img, w, 14, 14, 52, 32, [255, 255, 255]);
  // Small letter stroke touching the LEFT edge of the box (x = 18)
  setRect(img, w, 18, 26, 4, 8, [18, 20, 24]);
  // Another stroke in the middle
  setRect(img, w, 36, 26, 16, 8, [18, 20, 24]);

  // Box starts at x=18 (touching the small letter) and extends past right border (x=76)
  inpaintTextOnlyRegion(img, w, h, { x: 18, y: 6, width: 58, height: 48 });

  const edgeLetterIdx = (30 * w + 20) * 4;
  assert.ok(img[edgeLetterIdx] >= 240, `Expected edge-touching letter erased, got R=${img[edgeLetterIdx]}`);

  // Right black bubble border must remain intact
  const rightBorderIdx = (30 * w + 68) * 4;
  assert.ok(img[rightBorderIdx] <= 28, `Expected right border preserved, got R=${img[rightBorderIdx]}`);
});

