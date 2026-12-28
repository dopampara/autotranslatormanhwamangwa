export interface InpaintBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InpaintOptions {
  /** Margin of outer border pixels to sample as clean background reference (px). */
  borderWidth?: number;
  /** Extra dilation radius around detected glyph strokes to wipe anti-aliasing halos (px). */
  dilateRadius?: number;
  /** Sensitivity divisor (lower = more aggressive erasing, higher = stricter). Default 1. */
  sensitivity?: number;
  /** Number of subtle micro-seam smoothing passes applied strictly along mask boundary. */
  smoothPasses?: number;
  /** Block hint: SFX / signs often have bright/colored fill + thick dark/light outline over detailed art. */
  isSfx?: boolean;
  /** Resolution scale relative to a 900px-wide page (used to scale outline search radius). */
  scale?: number;
}

export interface InpaintStats {
  backgroundType: 'flat' | 'textured';
  maskedPixels: number;
  totalPixels: number;
  maskRatio: number;
  bgColor: [number, number, number];
}

function rgbDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Perceptually weighted RGB distance ("redmean"-inspired) that separates colored SFX text
 * from dark blue/gray backgrounds far better than raw Euclidean RGB.
 */
function perceptualDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const wr = 2 + rMean / 256;
  const wg = 4;
  const wb = 2 + (255 - rMean) / 256;
  return Math.sqrt((wr * dr * dr + wg * dg * dg + wb * db * db) / 3);
}

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface PerimeterSample {
  rs: number[];
  gs: number[];
  bs: number[];
  medR: number;
  medG: number;
  medB: number;
  mad: number;
  p90: number;
  topColors: Array<[number, number, number]>;
  bottomColors: Array<[number, number, number]>;
  leftColors: Array<[number, number, number]>;
  rightColors: Array<[number, number, number]>;
}

/**
 * Sample RGB pixels along the outer perimeter ring of the box (using real surrounding image pixels).
 */
function samplePerimeter(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  ringPx: number
): PerimeterSample {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const getPx = (px: number, py: number): [number, number, number] => {
    const cx = clampInt(px, 0, imgW - 1);
    const cy = clampInt(py, 0, imgH - 1);
    const i = (cy * imgW + cx) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  const topColors: Array<[number, number, number]> = [];
  const bottomColors: Array<[number, number, number]> = [];
  const leftColors: Array<[number, number, number]> = [];
  const rightColors: Array<[number, number, number]> = [];

  const pushBorder = (px: number, py: number, target?: Array<[number, number, number]>) => {
    const c = getPx(px, py);
    rs.push(c[0]);
    gs.push(c[1]);
    bs.push(c[2]);
    if (target) target.push(c);
  };

  for (let x = 0; x < w; x++) {
    const gx = x0 + x;
    pushBorder(gx, y0 - 1, topColors);
    pushBorder(gx, y0 + h, bottomColors);
    for (let r = 1; r < ringPx; r++) {
      pushBorder(gx, y0 - 1 - r);
      pushBorder(gx, y0 + h + r);
    }
  }
  for (let y = 0; y < h; y++) {
    const gy = y0 + y;
    pushBorder(x0 - 1, gy, leftColors);
    pushBorder(x0 + w, gy, rightColors);
    for (let r = 1; r < ringPx; r++) {
      pushBorder(x0 - 1 - r, gy);
      pushBorder(x0 + w + r, gy);
    }
  }

  const medR = medianOf(rs);
  const medG = medianOf(gs);
  const medB = medianOf(bs);
  const dists = rs.map((r, i) => rgbDist(r, gs[i], bs[i], medR, medG, medB));
  dists.sort((a, b) => a - b);
  const mad = dists.length > 0 ? dists[Math.floor(dists.length * 0.5)] : 0;
  const p90 = dists.length > 0 ? dists[Math.floor(dists.length * 0.9)] : 0;

  return { rs, gs, bs, medR, medG, medB, mad, p90, topColors, bottomColors, leftColors, rightColors };
}

/**
 * Dilate a binary mask (0 or 1) using circular radius for clean anti-alias removal.
 */
function dilateMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const rInt = Math.round(radius);
  if (rInt <= 0) return new Uint8Array(mask);
  const out = new Uint8Array(w * h);
  const r2 = radius * radius + 0.35;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      const ny0 = Math.max(0, y - rInt);
      const ny1 = Math.min(h - 1, y + rInt);
      const nx0 = Math.max(0, x - rInt);
      const nx1 = Math.min(w - 1, x + rInt);
      for (let ny = ny0; ny <= ny1 && !hit; ny++) {
        const dy = ny - y;
        for (let nx = nx0; nx <= nx1; nx++) {
          const dx = nx - x;
          if (dx * dx + dy * dy <= r2 && mask[ny * w + nx] === 1) {
            hit = 1;
            break;
          }
        }
      }
      out[y * w + x] = hit;
    }
  }
  return out;
}

/**
 * Remove tiny isolated speckles (raindrops, screentone dots) using neighbor count.
 */
function removeIsolatedSpeckles(mask: Uint8Array, w: number, h: number, minNeighbors = 2): Uint8Array {
  const out = new Uint8Array(mask);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (mask[idx] === 0) continue;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (mask[(y + dy) * w + (x + dx)] === 1) count++;
        }
      }
      if (count < minNeighbors) {
        out[idx] = 0;
      }
    }
  }
  return out;
}

/**
 * Filter out tiny disconnected components (< minArea pixels) so stray texture specks never trigger blobs.
 */
function removeSmallComponents(mask: Uint8Array, w: number, h: number, minArea: number): Uint8Array {
  if (minArea <= 1) return new Uint8Array(mask);
  const out = new Uint8Array(mask);
  const visited = new Uint8Array(w * h);
  const comp: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (out[i] === 0 || visited[i] === 1) continue;
    comp.length = 0;
    visited[i] = 1;
    comp.push(i);
    let head = 0;
    while (head < comp.length) {
      const cur = comp[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (x > 0 && out[cur - 1] === 1 && visited[cur - 1] === 0) {
        visited[cur - 1] = 1;
        comp.push(cur - 1);
      }
      if (x < w - 1 && out[cur + 1] === 1 && visited[cur + 1] === 0) {
        visited[cur + 1] = 1;
        comp.push(cur + 1);
      }
      if (y > 0 && out[cur - w] === 1 && visited[cur - w] === 0) {
        visited[cur - w] = 1;
        comp.push(cur - w);
      }
      if (y < h - 1 && out[cur + w] === 1 && visited[cur + w] === 0) {
        visited[cur + w] = 1;
        comp.push(cur + w);
      }
    }
    if (comp.length < minArea) {
      for (let k = 0; k < comp.length; k++) out[comp[k]] = 0;
    }
  }
  return out;
}

/**
 * Inverse-distance weighted border background estimate (smooth fallback for gradients).
 */
function estimateInterpolatedBg(
  x: number,
  y: number,
  w: number,
  h: number,
  perimeter: PerimeterSample
): [number, number, number] {
  const tc = perimeter.topColors[clampInt(x, 0, perimeter.topColors.length - 1)];
  const bc = perimeter.bottomColors[clampInt(x, 0, perimeter.bottomColors.length - 1)];
  const lc = perimeter.leftColors[clampInt(y, 0, perimeter.leftColors.length - 1)];
  const rc = perimeter.rightColors[clampInt(y, 0, perimeter.rightColors.length - 1)];

  const dTop = y + 1;
  const dBot = h - y;
  const dLeft = x + 1;
  const dRight = w - x;

  const wTop = 1 / (dTop * dTop);
  const wBot = 1 / (dBot * dBot);
  const wLeft = 1 / (dLeft * dLeft);
  const wRight = 1 / (dRight * dRight);
  const sum = wTop + wBot + wLeft + wRight;

  return [
    (tc[0] * wTop + bc[0] * wBot + lc[0] * wLeft + rc[0] * wRight) / sum,
    (tc[1] * wTop + bc[1] * wBot + lc[1] * wLeft + rc[1] * wRight) / sum,
    (tc[2] * wTop + bc[2] * wBot + lc[2] * wLeft + rc[2] * wRight) / sum,
  ];
}

/**
 * Estimate row/column-aligned linear background color (preserves horizontal ledges / vertical walls).
 */
function estimateAxisAlignedBg(
  x: number,
  y: number,
  w: number,
  h: number,
  perimeter: PerimeterSample
): { hBg: [number, number, number]; vBg: [number, number, number]; hDiff: number; vDiff: number } {
  const lc = perimeter.leftColors[clampInt(y, 0, perimeter.leftColors.length - 1)];
  const rc = perimeter.rightColors[clampInt(y, 0, perimeter.rightColors.length - 1)];
  const tc = perimeter.topColors[clampInt(x, 0, perimeter.topColors.length - 1)];
  const bc = perimeter.bottomColors[clampInt(x, 0, perimeter.bottomColors.length - 1)];

  const tx = w > 1 ? x / (w - 1) : 0.5;
  const ty = h > 1 ? y / (h - 1) : 0.5;

  const hBg: [number, number, number] = [
    lc[0] * (1 - tx) + rc[0] * tx,
    lc[1] * (1 - tx) + rc[1] * tx,
    lc[2] * (1 - tx) + rc[2] * tx,
  ];
  const vBg: [number, number, number] = [
    tc[0] * (1 - ty) + bc[0] * ty,
    tc[1] * (1 - ty) + bc[1] * ty,
    tc[2] * (1 - ty) + bc[2] * ty,
  ];

  const hDiff = rgbDist(lc[0], lc[1], lc[2], rc[0], rc[1], rc[2]);
  const vDiff = rgbDist(tc[0], tc[1], tc[2], bc[0], bc[1], bc[2]);
  return { hBg, vBg, hDiff, vDiff };
}

/**
 * Find the single dominant flat background color inside a region using quantized RGB histograms
 * AND compute what fraction of its matching pixels are locally smooth (low gradient).
 * Handles tight bubbles with dense text and wide boxes overlapping bubble outlines.
 */
function findDominantInteriorColor(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  w: number,
  h: number
): { r: number; g: number; b: number; share: number; smoothShare: number } | null {
  const buckets = new Map<number, { count: number; sr: number; sg: number; sb: number }>();
  const cx0 = Math.floor(w * 0.14);
  const cy0 = Math.floor(h * 0.14);
  const cx1 = Math.max(cx0 + 1, Math.ceil(w * 0.86));
  const cy1 = Math.max(cy0 + 1, Math.ceil(h * 0.86));
  const step = (cx1 - cx0) * (cy1 - cy0) > 25000 ? 2 : 1;
  let sampled = 0;

  for (let y = cy0; y < cy1; y += step) {
    for (let x = cx0; x < cx1; x += step) {
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      const r = data[gi];
      const g = data[gi + 1];
      const b = data[gi + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = buckets.get(key);
      if (entry) {
        entry.count++;
        entry.sr += r;
        entry.sg += g;
        entry.sb += b;
      } else {
        buckets.set(key, { count: 1, sr: r, sg: g, sb: b });
      }
      sampled++;
    }
  }

  let best: { count: number; sr: number; sg: number; sb: number } | null = null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  if (!best || sampled === 0) return null;

  const br = best.sr / best.count;
  const bg = best.sg / best.count;
  const bb = best.sb / best.count;

  let matchCount = 0;
  let mr = 0;
  let mg = 0;
  let mb = 0;
  for (const entry of buckets.values()) {
    const er = entry.sr / entry.count;
    const eg = entry.sg / entry.count;
    const eb = entry.sb / entry.count;
    if (rgbDist(er, eg, eb, br, bg, bb) <= 22) {
      matchCount += entry.count;
      mr += entry.sr;
      mg += entry.sg;
      mb += entry.sb;
    }
  }

  const dr = mr / Math.max(1, matchCount);
  const dg = mg / Math.max(1, matchCount);
  const db = mb / Math.max(1, matchCount);

  // Check local smoothness among matching pixels so textured flat-ish art isn't mistaken for a bubble
  let smoothHits = 0;
  let matchChecked = 0;
  for (let y = Math.max(1, cy0); y < Math.min(h - 1, cy1); y += Math.max(1, step * 2)) {
    for (let x = Math.max(1, cx0); x < Math.min(w - 1, cx1); x += Math.max(1, step * 2)) {
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      if (rgbDist(data[gi], data[gi + 1], data[gi + 2], dr, dg, db) <= 22) {
        matchChecked++;
        const giR = gi + 4;
        const giD = gi + imgW * 4;
        const grad =
          Math.abs(data[gi] - data[giR]) +
          Math.abs(data[gi + 1] - data[giR + 1]) +
          Math.abs(data[gi] - data[giD]) +
          Math.abs(data[gi + 1] - data[giD + 1]);
        if (grad <= 24) smoothHits++;
      }
    }
  }

  return {
    r: dr,
    g: dg,
    b: db,
    share: matchCount / sampled,
    smoothShare: matchChecked > 0 ? smoothHits / matchChecked : 0,
  };
}

/**
 * Selectively remove mask components that are genuinely exterior / bubble-outline borders
 * (touching multiple box edges, corners with large mass, or running along a long rim segment),
 * while KEEPING small letter strokes that accidentally touch one side of a tight box!
 */
function stripExteriorBorderComponents(mask: Uint8Array, w: number, h: number): {
  interior: Uint8Array;
  exterior: Uint8Array;
} {
  const interior = new Uint8Array(mask);
  const exterior = new Uint8Array(w * h);
  const visited = new Uint8Array(w * h);
  const comp: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 0 || visited[i] === 1) continue;
    comp.length = 0;
    visited[i] = 1;
    comp.push(i);

    let touchTop = 0;
    let touchBot = 0;
    let touchLeft = 0;
    let touchRight = 0;
    let touchCorner = false;

    let head = 0;
    while (head < comp.length) {
      const cur = comp[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (y === 0) touchTop++;
      if (y === h - 1) touchBot++;
      if (x === 0) touchLeft++;
      if (x === w - 1) touchRight++;
      if ((x === 0 || x === w - 1) && (y === 0 || y === h - 1)) touchCorner = true;

      if (x > 0 && mask[cur - 1] === 1 && visited[cur - 1] === 0) {
        visited[cur - 1] = 1;
        comp.push(cur - 1);
      }
      if (x < w - 1 && mask[cur + 1] === 1 && visited[cur + 1] === 0) {
        visited[cur + 1] = 1;
        comp.push(cur + 1);
      }
      if (y > 0 && mask[cur - w] === 1 && visited[cur - w] === 0) {
        visited[cur - w] = 1;
        comp.push(cur - w);
      }
      if (y < h - 1 && mask[cur + w] === 1 && visited[cur + w] === 0) {
        visited[cur + w] = 1;
        comp.push(cur + w);
      }
    }

    const edgesTouched =
      (touchTop > 0 ? 1 : 0) +
      (touchBot > 0 ? 1 : 0) +
      (touchLeft > 0 ? 1 : 0) +
      (touchRight > 0 ? 1 : 0);

    const longEdgeRun =
      touchTop > w * 0.38 ||
      touchBot > w * 0.38 ||
      touchLeft > h * 0.38 ||
      touchRight > h * 0.38;

    const isExterior =
      edgesTouched >= 2 ||
      longEdgeRun ||
      (touchCorner && comp.length > Math.max(18, w * h * 0.015));

    if (isExterior) {
      for (let k = 0; k < comp.length; k++) {
        interior[comp[k]] = 0;
        exterior[comp[k]] = 1;
      }
    }
  }

  return { interior, exterior };
}

/**
 * Extract top representative color clusters from the box perimeter so multi-tone scenes
 * (e.g., sky + concrete ledge + dark coat) never inflate a single global median/MAD threshold.
 */
function buildPerimeterPalette(perimeter: PerimeterSample, maxClusters = 10): Array<[number, number, number]> {
  const buckets = new Map<number, { count: number; sr: number; sg: number; sb: number }>();
  const step = perimeter.rs.length > 1200 ? 2 : 1;
  for (let i = 0; i < perimeter.rs.length; i += step) {
    const r = perimeter.rs[i];
    const g = perimeter.gs[i];
    const b = perimeter.bs[i];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = buckets.get(key);
    if (entry) {
      entry.count++;
      entry.sr += r;
      entry.sg += g;
      entry.sb += b;
    } else {
      buckets.set(key, { count: 1, sr: r, sg: g, sb: b });
    }
  }
  const sorted = [...buckets.values()].sort((a, b) => b.count - a.count);
  const totalSampled = sorted.reduce((acc, e) => acc + e.count, 0);
  const minClusterCount = Math.max(4, totalSampled * 0.025);
  const palette: Array<[number, number, number]> = [];
  for (const e of sorted) {
    if (palette.length >= maxClusters) break;
    if (palette.length > 0 && e.count < minClusterCount) continue;
    const r = e.sr / e.count;
    const g = e.sg / e.count;
    const b = e.sb / e.count;
    const tooClose = palette.some((p) => perceptualDist(r, g, b, p[0], p[1], p[2]) < 16);
    if (!tooClose) palette.push([r, g, b]);
  }
  if (palette.length === 0) {
    palette.push([perimeter.medR, perimeter.medG, perimeter.medB]);
  }
  return palette;
}

function minDistToPalette(r: number, g: number, b: number, palette: Array<[number, number, number]>): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i++) {
    const d = perceptualDist(r, g, b, palette[i][0], palette[i][1], palette[i][2]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Find the dominant saturated/high-contrast glyph color cluster inside an SFX region
 * by measuring minimum perceptual distance to the perimeter color palette.
 */
function findDominantSfxFillColor(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  palette: Array<[number, number, number]>,
  sens: number
): { r: number; g: number; b: number; count: number } | null {
  const buckets = new Map<number, { count: number; sr: number; sg: number; sb: number; score: number }>();
  const px0 = Math.max(2, Math.floor(w * 0.05));
  const py0 = Math.max(2, Math.floor(h * 0.05));
  const px1 = Math.min(w - 2, Math.ceil(w * 0.95));
  const py1 = Math.min(h - 2, Math.ceil(h * 0.95));
  const noveltyThresh = Math.max(32, 46 * sens);

  for (let y = py0; y < py1; y++) {
    for (let x = px0; x < px1; x++) {
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      const r = data[gi];
      const g = data[gi + 1];
      const b = data[gi + 2];
      const dPal = minDistToPalette(r, g, b, palette);
      if (dPal < noveltyThresh) continue;

      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const weight = 1.0 + dPal / 80 + (sat > 50 ? 1.2 : 0);
      const entry = buckets.get(key);
      if (entry) {
        entry.count++;
        entry.sr += r;
        entry.sg += g;
        entry.sb += b;
        entry.score += weight;
      } else {
        buckets.set(key, { count: 1, sr: r, sg: g, sb: b, score: weight });
      }
    }
  }

  let best: { count: number; sr: number; sg: number; sb: number; score: number } | null = null;
  for (const entry of buckets.values()) {
    if (entry.count < 8) continue;
    if (!best || entry.score > best.score) best = entry;
  }
  if (!best) return null;

  return {
    r: best.sr / best.count,
    g: best.sg / best.count,
    b: best.sb / best.count,
    count: best.count,
  };
}

/**
 * Sample the outline color immediately wrapping a detected SFX fill mask (1–3px ring outside fill).
 * Also measure the actual outline thickness via outward rays so thick SFX outlines (6–16px)
 * are erased COMPLETELY (leaving ZERO dark/light halo ring to bleed inward!).
 */
function detectAndExpandSfxOutline(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  fillMask: Uint8Array,
  perimeter: PerimeterSample,
  maxOutlinePx: number,
  sens: number
): Uint8Array {
  // Step 1: Collect immediate boundary pixels (1–3px outside fillMask)
  const nearRing = dilateMask(fillMask, w, h, 3);
  const oBuckets = new Map<number, { count: number; sr: number; sg: number; sb: number }>();
  let totalRing = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (nearRing[idx] === 0 || fillMask[idx] === 1) continue;
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      const r = data[gi];
      const g = data[gi + 1];
      const b = data[gi + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = oBuckets.get(key);
      if (entry) {
        entry.count++;
        entry.sr += r;
        entry.sg += g;
        entry.sb += b;
      } else {
        oBuckets.set(key, { count: 1, sr: r, sg: g, sb: b });
      }
      totalRing++;
    }
  }

  let bestOutline: { count: number; sr: number; sg: number; sb: number } | null = null;
  for (const entry of oBuckets.values()) {
    if (!bestOutline || entry.count > bestOutline.count) bestOutline = entry;
  }

  if (!bestOutline || totalRing < 10) {
    return new Uint8Array(fillMask);
  }

  const or = bestOutline.sr / bestOutline.count;
  const og = bestOutline.sg / bestOutline.count;
  const ob = bestOutline.sb / bestOutline.count;
  const oLum = luma(or, og, ob);
  const pLum = luma(perimeter.medR, perimeter.medG, perimeter.medB);
  const outlineShare = bestOutline.count / totalRing;

  // Outline must either be distinctly dark/light or tightly concentrated around the letters
  const looksLikeOutline =
    outlineShare >= 0.2 &&
    (oLum <= 55 || oLum >= 205 || Math.abs(oLum - pLum) >= 35 || perceptualDist(or, og, ob, perimeter.medR, perimeter.medG, perimeter.medB) >= 36);

  if (!looksLikeOutline) {
    return new Uint8Array(fillMask);
  }

  const colorTol = Math.max(28, 42 / Math.max(0.6, sens));

  // Step 1b: Keep only glyph components genuinely wrapped by the SFX outline color.
  // Rejects stray background highlights (glowing coat hem, railing specular, puddle neon)
  // that share the glyph hue without a crisp uniform outline!
  const verifiedFill = new Uint8Array(w * h);
  const visitedComp = new Uint8Array(w * h);
  const comp: number[] = [];
  let keptCount = 0;

  for (let i = 0; i < w * h; i++) {
    if (fillMask[i] === 0 || visitedComp[i] === 1) continue;
    comp.length = 0;
    visitedComp[i] = 1;
    comp.push(i);
    let head = 0;
    while (head < comp.length) {
      const cur = comp[head++];
      const x = cur % w;
      const y = (cur - x) / w;
      if (x > 0 && fillMask[cur - 1] === 1 && visitedComp[cur - 1] === 0) {
        visitedComp[cur - 1] = 1;
        comp.push(cur - 1);
      }
      if (x < w - 1 && fillMask[cur + 1] === 1 && visitedComp[cur + 1] === 0) {
        visitedComp[cur + 1] = 1;
        comp.push(cur + 1);
      }
      if (y > 0 && fillMask[cur - w] === 1 && visitedComp[cur - w] === 0) {
        visitedComp[cur - w] = 1;
        comp.push(cur - w);
      }
      if (y < h - 1 && fillMask[cur + w] === 1 && visitedComp[cur + w] === 0) {
        visitedComp[cur + w] = 1;
        comp.push(cur + w);
      }
    }

    // Measure outline coverage along the outer ring (1-2px outside this component)
    let rimTotal = 0;
    let rimOutline = 0;
    const seenRim = new Set<number>();
    for (let k = 0; k < comp.length; k++) {
      const idx = comp[k];
      const cx = idx % w;
      const cy = (idx - cx) / w;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = ny * w + nx;
          if (fillMask[ni] === 1 || seenRim.has(ni)) continue;
          seenRim.add(ni);
          const gi = ((y0 + ny) * imgW + (x0 + nx)) * 4;
          const dO = rgbDist(data[gi], data[gi + 1], data[gi + 2], or, og, ob);
          const lO = Math.abs(luma(data[gi], data[gi + 1], data[gi + 2]) - oLum);
          rimTotal++;
          if (dO <= colorTol * 1.15 || lO <= colorTol * 0.65) {
            rimOutline++;
          }
        }
      }
    }

    const coverage = rimTotal > 0 ? rimOutline / rimTotal : 0;
    if (rimTotal < 8 || coverage >= 0.62) {
      for (let k = 0; k < comp.length; k++) {
        verifiedFill[comp[k]] = 1;
        keptCount++;
      }
    }
  }

  const activeFill = keptCount > 0 ? verifiedFill : fillMask;

  // Step 2: Estimate real outline thickness by marching outward along 8 directions from fill edges
  const dirs: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
  ];
  const thicknessSamples: number[] = [];

  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const idx = y * w + x;
      if (activeFill[idx] !== 1) continue;
      const isEdge =
        activeFill[idx - 1] === 0 ||
        activeFill[idx + 1] === 0 ||
        activeFill[idx - w] === 0 ||
        activeFill[idx + w] === 0;
      if (!isEdge) continue;

      for (let d = 0; d < dirs.length; d++) {
        const dx = dirs[d][0];
        const dy = dirs[d][1];
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h || activeFill[ny * w + nx] === 1) continue;

        let run = 0;
        let hitBg = false;
        for (let step = 1; step <= maxOutlinePx; step++) {
          const sx = x + dx * step;
          const sy = y + dy * step;
          if (sx < 0 || sx >= w || sy < 0 || sy >= h) break;
          const gi = ((y0 + sy) * imgW + (x0 + sx)) * 4;
          const distO = rgbDist(data[gi], data[gi + 1], data[gi + 2], or, og, ob);
          const lumDiffO = Math.abs(luma(data[gi], data[gi + 1], data[gi + 2]) - oLum);
          if (distO <= colorTol || lumDiffO <= colorTol * 0.65) {
            run = step;
          } else {
            hitBg = true;
            break;
          }
        }
        // Only record rays that cleanly exited the outline back to background (ignores dark coat contacts!)
        if (hitBg && run >= 2 && run < maxOutlinePx) {
          thicknessSamples.push(run);
        }
      }
    }
  }

  let estRadius = Math.min(maxOutlinePx, Math.max(4, Math.round(maxOutlinePx * 0.65)));
  if (thicknessSamples.length >= 12) {
    thicknessSamples.sort((a, b) => a - b);
    const p75 = thicknessSamples[Math.floor(thicknessSamples.length * 0.78)];
    estRadius = clampInt(Math.round(p75 + 2), 3, maxOutlinePx);
  }

  // Step 3: Flood-fill outward from activeFill through matching outline pixels up to estRadius
  const out = new Uint8Array(activeFill);
  const distGrid = new Int16Array(w * h);
  distGrid.fill(-1);
  const queue: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (activeFill[i] === 1) {
      distGrid[i] = 0;
      queue.push(i);
    }
  }

  let head = 0;
  const maxFloodTol = colorTol * 1.15;
  while (head < queue.length) {
    const cur = queue[head++];
    const curDist = distGrid[cur];
    if (curDist >= estRadius) continue;

    const x = cur % w;
    const y = (cur - x) / w;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (distGrid[ni] !== -1) continue;

        const gi = ((y0 + ny) * imgW + (x0 + nx)) * 4;
        const r = data[gi];
        const g = data[gi + 1];
        const b = data[gi + 2];
        const distO = rgbDist(r, g, b, or, og, ob);
        const lumDiffO = Math.abs(luma(r, g, b) - oLum);

        // Allow inner-to-outer AA transition right around the outline
        const isOutlinePx = distO <= maxFloodTol || lumDiffO <= maxFloodTol * 0.62;
        if (isOutlinePx) {
          distGrid[ni] = curDist + 1;
          out[ni] = 1;
          queue.push(ni);
        }
      }
    }
  }

  return out;
}

/**
 * Build an accurate text-only binary mask (including thick SFX outlines, without capturing background art).
 */
function buildTextOnlyMask(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  perimeter: PerimeterSample,
  options: InpaintOptions
): { mask: Uint8Array; isFlat: boolean; flatBg: [number, number, number] } {
  const total = w * h;
  const sens = Math.max(0.55, Math.min(1.6, options.sensitivity ?? 1));
  const scale = options.scale ?? 1;
  const rawMask = new Uint8Array(total);

  const dominant = findDominantInteriorColor(data, imgW, x0, y0, w, h);
  const perimeterIsFlat = perimeter.mad <= 16 && perimeter.p90 <= 38;
  const domLum = dominant ? luma(dominant.r, dominant.g, dominant.b) : 128;

  // Flat bubble detection: also covers tight/dense speech bubbles & JPEG-compressed white/black bubbles
  const domLooksLikeBubble = Boolean(
    !options.isSfx &&
      dominant &&
      ((dominant.share >= 0.45 && dominant.smoothShare >= 0.42) ||
        (dominant.share >= 0.34 && dominant.smoothShare >= 0.6 && (domLum >= 200 || domLum <= 55)))
  );

  if (perimeterIsFlat || domLooksLikeBubble) {
    const bgR = domLooksLikeBubble && dominant ? dominant.r : perimeter.medR;
    const bgG = domLooksLikeBubble && dominant ? dominant.g : perimeter.medG;
    const bgB = domLooksLikeBubble && dominant ? dominant.b : perimeter.medB;
    const threshold = (perimeterIsFlat ? Math.max(20, perimeter.mad * 2.5 + 15) : 32) * sens;
    const medL = luma(bgR, bgG, bgB);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
        const r = data[gi];
        const g = data[gi + 1];
        const b = data[gi + 2];
        const dist = rgbDist(r, g, b, bgR, bgG, bgB);
        const lDiff = Math.abs(luma(r, g, b) - medL);
        if (dist > threshold || lDiff > threshold * 0.78) {
          rawMask[y * w + x] = 1;
        }
      }
    }

    const perimeterMatchesBg =
      perimeterIsFlat &&
      rgbDist(perimeter.medR, perimeter.medG, perimeter.medB, bgR, bgG, bgB) <= 24;

    if (domLooksLikeBubble && !perimeterMatchesBg) {
      const { interior, exterior } = stripExteriorBorderComponents(rawMask, w, h);
      const cleaned = removeIsolatedSpeckles(interior, w, h, 1);
      const dilated = dilateMask(cleaned, w, h, options.dilateRadius ?? 2);
      for (let i = 0; i < total; i++) {
        if (exterior[i] === 1) dilated[i] = 0;
      }
      return { mask: dilated, isFlat: true, flatBg: [bgR, bgG, bgB] };
    }

    const cleaned = removeIsolatedSpeckles(rawMask, w, h, 1);
    const dilated = dilateMask(cleaned, w, h, options.dilateRadius ?? 2);
    return { mask: dilated, isFlat: true, flatBg: [bgR, bgG, bgB] };
  }

  // --- TEXTURED / DETAILED ARTWORK (SFX, signs, transparent text over illustration) ---
  const baseThresh = Math.max(40, Math.min(72, perimeter.mad * 1.2 + 24)) * sens;
  const palette = buildPerimeterPalette(perimeter);
  let fillMask: Uint8Array = new Uint8Array(total);

  if (options.isSfx) {
    // 1. Lock onto the true dominant SFX fill color using multi-tone perimeter palette distance
    const dominantFill = findDominantSfxFillColor(data, imgW, x0, y0, w, h, palette, sens);

    if (dominantFill) {
      const fillTol = Math.max(48, 68 / Math.max(0.65, sens));
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
          const r = data[gi];
          const g = data[gi + 1];
          const b = data[gi + 2];
          const dFill = perceptualDist(r, g, b, dominantFill.r, dominantFill.g, dominantFill.b);
          const dPal = minDistToPalette(r, g, b, palette);
          // Match core glyph fill AND inner anti-alias pixels strictly distinct from background palette
          if (dFill <= fillTol && dPal >= Math.max(24, 34 * sens)) {
            fillMask[y * w + x] = 1;
          }
        }
      }

      // Discard tiny floating sparkles/raindrops while keeping every letter/exclamation mark
      fillMask = removeSmallComponents(removeIsolatedSpeckles(fillMask, w, h, 2), w, h, 14);
    }

    // Fallback or supplement if SFX fill color wasn't concentrated (multi-color gradient SFX)
    let fillCount = 0;
    for (let i = 0; i < total; i++) fillCount += fillMask[i];

    if (fillCount < Math.max(20, total * 0.008)) {
      const fallback = new Uint8Array(total);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
          const r = data[gi];
          const g = data[gi + 1];
          const b = data[gi + 2];
          const axis = estimateAxisAlignedBg(x, y, w, h, perimeter);
          const est = estimateInterpolatedBg(x, y, w, h, perimeter);
          // Compare against best matching background model (horizontal, vertical, or bilinear)
          const minBgDist = Math.min(
            perceptualDist(r, g, b, axis.hBg[0], axis.hBg[1], axis.hBg[2]),
            perceptualDist(r, g, b, axis.vBg[0], axis.vBg[1], axis.vBg[2]),
            perceptualDist(r, g, b, est[0], est[1], est[2])
          );
          if (minBgDist > baseThresh * 1.15) {
            fallback[y * w + x] = 1;
          }
        }
      }
      fillMask = removeSmallComponents(removeIsolatedSpeckles(fallback, w, h, 2), w, h, 14);
    }

    // 2. Measure and completely flood-erase the tightly hugging dark/light outline!
    const maxOutlinePx = clampInt(Math.round(Math.max(10, Math.min(w, h) * 0.14) * Math.max(0.8, scale)), 8, 22);
    const withOutline = detectAndExpandSfxOutline(
      data,
      imgW,
      x0,
      y0,
      w,
      h,
      fillMask,
      perimeter,
      maxOutlinePx,
      sens
    );

    // 3. Final tight AA dilation (2–3px) to wipe residual dark/bright outer anti-alias halo
    let finalMask = dilateMask(
      removeIsolatedSpeckles(withOutline, w, h, 2),
      w,
      h,
      Math.max(2, options.dilateRadius ?? 2)
    );

    // Safety guard: never wipe out more than 65% of a complex background box
    let maskCount = 0;
    for (let i = 0; i < total; i++) maskCount += finalMask[i];
    if (maskCount / Math.max(1, total) > 0.65) {
      finalMask = dilateMask(fillMask, w, h, 2);
    }

    return { mask: finalMask, isFlat: false, flatBg: [perimeter.medR, perimeter.medG, perimeter.medB] };
  }

  // Non-SFX text over textured background: use axis-aligned + bilinear local contrast
  const coreMask = new Uint8Array(total);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      const r = data[gi];
      const g = data[gi + 1];
      const b = data[gi + 2];
      const axis = estimateAxisAlignedBg(x, y, w, h, perimeter);
      const est = estimateInterpolatedBg(x, y, w, h, perimeter);
      const minBgDist = Math.min(
        perceptualDist(r, g, b, axis.hBg[0], axis.hBg[1], axis.hBg[2]),
        perceptualDist(r, g, b, axis.vBg[0], axis.vBg[1], axis.vBg[2]),
        perceptualDist(r, g, b, est[0], est[1], est[2])
      );
      if (minBgDist > baseThresh) {
        coreMask[y * w + x] = 1;
      }
    }
  }

  const refined = removeSmallComponents(removeIsolatedSpeckles(coreMask, w, h, 2), w, h, 8);
  const finalMask = dilateMask(refined, w, h, options.dilateRadius ?? 2);
  return { mask: finalMask, isFlat: false, flatBg: [perimeter.medR, perimeter.medG, perimeter.medB] };
}

/**
 * Pure exemplar-based PatchMatch-lite inpainting over a full-image pixel buffer.
 * Copies crisp real textures (concrete ledges, rain streaks, gradients, walls, screentone)
 * from nearby untouched pixels instead of smearing blurry averages across the hole!
 */
function exemplarInpaint(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  origMask: Uint8Array,
  smoothPasses: number
): void {
  const total = w * h;
  const rBuf = new Float32Array(total);
  const gBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const known = new Uint8Array(total);
  const srcX = new Int16Array(total);
  const srcY = new Int16Array(total);
  srcX.fill(-1);
  srcY.fill(-1);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const li = y * w + x;
      const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
      rBuf[li] = data[gi];
      gBuf[li] = data[gi + 1];
      bBuf[li] = data[gi + 2];
      known[li] = origMask[li] === 0 ? 1 : 0;
    }
  }

  // Helper to sample RGB anywhere in the image (using already-filled rBuf/gBuf/bBuf inside box)
  const isGlobalKnown = (gx: number, gy: number): boolean => {
    if (gx < 0 || gx >= imgW || gy < 0 || gy >= imgH) return false;
    const lx = gx - x0;
    const ly = gy - y0;
    if (lx >= 0 && lx < w && ly >= 0 && ly < h) {
      return known[ly * w + lx] === 1;
    }
    return true;
  };

  // True untouched background pixel check (never copy from synthesized pixels or masked hole!)
  const isCleanSource = (gx: number, gy: number): boolean => {
    if (gx < 0 || gx >= imgW || gy < 0 || gy >= imgH) return false;
    const lx = gx - x0;
    const ly = gy - y0;
    if (lx >= 0 && lx < w && ly >= 0 && ly < h) {
      return origMask[ly * w + lx] === 0;
    }
    return true;
  };

  const getRgb = (gx: number, gy: number): [number, number, number] => {
    const cx = clampInt(gx, 0, imgW - 1);
    const cy = clampInt(gy, 0, imgH - 1);
    const lx = cx - x0;
    const ly = cy - y0;
    if (lx >= 0 && lx < w && ly >= 0 && ly < h) {
      const li = ly * w + lx;
      return [rBuf[li], gBuf[li], bBuf[li]];
    }
    const gi = (cy * imgW + cx) * 4;
    return [data[gi], data[gi + 1], data[gi + 2]];
  };

  // Search patch radius: 2 -> 5x5 patch (crisp & super fast)
  const pr = 2;

  // Evaluate patch match SSD strictly over already-known target pixels
  const scoreCandidate = (
    tx: number,
    ty: number,
    sgx: number,
    sgy: number,
    knownOffsets: Array<[number, number, number, number, number]>
  ): number => {
    let ssd = 0;
    for (let k = 0; k < knownOffsets.length; k++) {
      const off = knownOffsets[k];
      const csx = sgx + off[0];
      const csy = sgy + off[1];
      if (!isCleanSource(csx, csy)) return Number.POSITIVE_INFINITY;
      const gi = (csy * imgW + csx) * 4;
      const dr = data[gi] - off[2];
      const dg = data[gi + 1] - off[3];
      const db = data[gi + 2] - off[4];
      ssd += dr * dr + dg * dg + db * db;
    }
    const dist = Math.hypot(sgx - (x0 + tx), sgy - (y0 + ty));
    // Gentle distance regularization so horizontal ledges & local gradients pick the closest matching texture!
    return ssd / Math.max(1, knownOffsets.length) + dist * 6.5;
  };

  // Peel inward in layers, prioritizing pixels surrounded by the most known neighbors
  const maxPasses = Math.max(24, Math.min(120, Math.ceil(Math.max(w, h) * 0.75)));
  const searchRadius = Math.max(24, Math.min(54, Math.round(Math.max(w, h) * 0.28)));

  let remaining = 0;
  for (let i = 0; i < total; i++) {
    if (known[i] === 0) remaining++;
  }

  for (let pass = 0; pass < maxPasses && remaining > 0; pass++) {
    const frontier: Array<{ x: number; y: number; li: number; knownCount: number }> = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const li = y * w + x;
        if (known[li] === 1) continue;
        let kc = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (isGlobalKnown(x0 + x + dx, y0 + y + dy)) kc++;
          }
        }
        if (kc > 0) {
          frontier.push({ x, y, li, knownCount: kc });
        }
      }
    }

    if (frontier.length === 0) break;

    // Sort highest-confidence (most surrounded) boundary pixels first for cleaner convergence
    frontier.sort((a, b) => b.knownCount - a.knownCount);

    const updates: Array<{ li: number; r: number; g: number; b: number; sx: number; sy: number }> = [];

    for (let f = 0; f < frontier.length; f++) {
      const { x, y, li } = frontier[f];
      const tgx = x0 + x;
      const tgy = y0 + y;

      // Gather already-known pixels inside the 5x5 patch centered at target
      const knownOffsets: Array<[number, number, number, number, number]> = [];
      for (let dy = -pr; dy <= pr; dy++) {
        for (let dx = -pr; dx <= pr; dx++) {
          if (dx === 0 && dy === 0) continue;
          const ngx = tgx + dx;
          const ngy = tgy + dy;
          if (isGlobalKnown(ngx, ngy)) {
            const c = getRgb(ngx, ngy);
            knownOffsets.push([dx, dy, c[0], c[1], c[2]]);
          }
        }
      }

      let bestScore = Number.POSITIVE_INFINITY;
      let bestSx = -1;
      let bestSy = -1;
      let secondScore = Number.POSITIVE_INFINITY;
      let secondSx = -1;
      let secondSy = -1;

      const tryCand = (csx: number, csy: number) => {
        if (!isCleanSource(csx, csy)) return;
        const sc = scoreCandidate(x, y, csx, csy, knownOffsets);
        if (sc < bestScore) {
          if (bestSx !== csx || bestSy !== csy) {
            secondScore = bestScore;
            secondSx = bestSx;
            secondSy = bestSy;
          }
          bestScore = sc;
          bestSx = csx;
          bestSy = csy;
        } else if (sc < secondScore && (csx !== bestSx || csy !== bestSy)) {
          secondScore = sc;
          secondSx = csx;
          secondSy = csy;
        }
      };

      // 1. Coherence candidates from already-synthesized neighbor source offsets (PatchMatch propagation!)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nli = ny * w + nx;
          if (srcX[nli] >= 0) {
            tryCand(srcX[nli] - dx, srcY[nli] - dy);
          }
        }
      }

      // 2. Horizontal-aligned candidates (exact row continuation for ledges, horizons, walls!)
      for (let step = 4; step <= searchRadius; step += 6) {
        tryCand(tgx - step, tgy);
        tryCand(tgx + step, tgy);
        tryCand(tgx - step, tgy - 2);
        tryCand(tgx + step, tgy + 2);
      }

      // 3. Vertical-aligned candidates (exact column continuation for rain streaks, railings, pillars!)
      for (let step = 4; step <= searchRadius; step += 6) {
        tryCand(tgx, tgy - step);
        tryCand(tgx, tgy + step);
        tryCand(tgx - 2, tgy - step);
        tryCand(tgx + 2, tgy + step);
      }

      // 4. Local ring candidates
      const ringSteps = [6, 12, 20, 30];
      for (let r = 0; r < ringSteps.length; r++) {
        const rad = ringSteps[r];
        if (rad > searchRadius) break;
        tryCand(tgx - rad, tgy - rad);
        tryCand(tgx + rad, tgy - rad);
        tryCand(tgx - rad, tgy + rad);
        tryCand(tgx + rad, tgy + rad);
      }

      if (bestSx >= 0) {
        const gi1 = (bestSy * imgW + bestSx) * 4;
        if (secondSx >= 0 && secondScore < bestScore * 1.35) {
          const gi2 = (secondSy * imgW + secondSx) * 4;
          updates.push({
            li,
            r: data[gi1] * 0.62 + data[gi2] * 0.38,
            g: data[gi1 + 1] * 0.62 + data[gi2 + 1] * 0.38,
            b: data[gi1 + 2] * 0.62 + data[gi2 + 2] * 0.38,
            sx: bestSx,
            sy: bestSy,
          });
        } else {
          updates.push({
            li,
            r: data[gi1],
            g: data[gi1 + 1],
            b: data[gi1 + 2],
            sx: bestSx,
            sy: bestSy,
          });
        }
      } else {
        // Fallback: weighted average of known neighbors (never stuck)
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sw = 0;
        for (let k = 0; k < knownOffsets.length; k++) {
          const off = knownOffsets[k];
          const wt = 1 / (off[0] * off[0] + off[1] * off[1]);
          sr += off[2] * wt;
          sg += off[3] * wt;
          sb += off[4] * wt;
          sw += wt;
        }
        if (sw > 0) {
          updates.push({ li, r: sr / sw, g: sg / sw, b: sb / sw, sx: -1, sy: -1 });
        }
      }
    }

    if (updates.length === 0) break;
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i];
      rBuf[u.li] = u.r;
      gBuf[u.li] = u.g;
      bBuf[u.li] = u.b;
      srcX[u.li] = u.sx;
      srcY[u.li] = u.sy;
      known[u.li] = 1;
      remaining--;
    }
  }

  // Optional VERY gentle seam smoothing strictly proportional to user's feather setting
  // Default low (0–1 pass) so crisp real textures stay razor-sharp!
  const seamPasses = clampInt(smoothPasses, 0, 3);
  for (let p = 0; p < seamPasses; p++) {
    const nextR = new Float32Array(rBuf);
    const nextG = new Float32Array(gBuf);
    const nextB = new Float32Array(bBuf);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const li = y * w + x;
        if (origMask[li] === 0) continue;
        // Blend lightly (50% original crisp sample + 50% 4-neighbor mean)
        const nR = (rBuf[li - 1] + rBuf[li + 1] + rBuf[li - w] + rBuf[li + w]) * 0.25;
        const nG = (gBuf[li - 1] + gBuf[li + 1] + gBuf[li - w] + gBuf[li + w]) * 0.25;
        const nB = (bBuf[li - 1] + bBuf[li + 1] + bBuf[li - w] + bBuf[li + w]) * 0.25;
        nextR[li] = rBuf[li] * 0.55 + nR * 0.45;
        nextG[li] = gBuf[li] * 0.55 + nG * 0.45;
        nextB[li] = bBuf[li] * 0.55 + nB * 0.45;
      }
    }
    rBuf.set(nextR);
    gBuf.set(nextG);
    bBuf.set(nextB);
  }

  // Write back STRICTLY masked pixels; unmasked background pixels remain byte-for-byte untouched!
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const li = y * w + x;
      if (origMask[li] === 1) {
        const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
        data[gi] = clampInt(Math.round(rBuf[li]), 0, 255);
        data[gi + 1] = clampInt(Math.round(gBuf[li]), 0, 255);
        data[gi + 2] = clampInt(Math.round(bBuf[li]), 0, 255);
      }
    }
  }
}

/**
 * Pure pixel-level text-only eraser:
 * - For flat/uniform speech bubbles: exact background-color fill strictly on glyph pixels (borders protected).
 * - For outlined SFX / detailed art: color-locked glyph + dynamic outline-thickness flood removal
 *   paired with structure-preserving PatchMatch-lite exemplar texture synthesis.
 * Leaves every unmasked background pixel byte-for-byte untouched.
 */
export function inpaintTextOnlyRegion(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  box: InpaintBox,
  options: InpaintOptions = {}
): InpaintStats {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(imgW, Math.ceil(box.x + box.width));
  const y1 = Math.min(imgH, Math.ceil(box.y + box.height));
  const w = x1 - x0;
  const h = y1 - y0;

  if (w < 4 || h < 4) {
    return {
      backgroundType: 'flat',
      maskedPixels: 0,
      totalPixels: Math.max(0, w * h),
      maskRatio: 0,
      bgColor: [255, 255, 255],
    };
  }

  const ringPx = clampInt(options.borderWidth ?? 2, 1, 5);
  const perimeter = samplePerimeter(data, imgW, imgH, x0, y0, w, h, ringPx);
  const { mask: origMask, isFlat, flatBg } = buildTextOnlyMask(
    data,
    imgW,
    imgH,
    x0,
    y0,
    w,
    h,
    perimeter,
    options
  );

  const total = w * h;
  let maskedPixels = 0;
  for (let i = 0; i < total; i++) maskedPixels += origMask[i];

  if (maskedPixels === 0) {
    return {
      backgroundType: isFlat ? 'flat' : 'textured',
      maskedPixels: 0,
      totalPixels: total,
      maskRatio: 0,
      bgColor: [Math.round(flatBg[0]), Math.round(flatBg[1]), Math.round(flatBg[2])],
    };
  }

  // Flat bubble fast path: fill strictly masked text pixels with exact bubble background color
  if (isFlat) {
    const fr = Math.round(flatBg[0]);
    const fg = Math.round(flatBg[1]);
    const fb = Math.round(flatBg[2]);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const li = y * w + x;
        if (origMask[li] === 1) {
          const gi = ((y0 + y) * imgW + (x0 + x)) * 4;
          data[gi] = fr;
          data[gi + 1] = fg;
          data[gi + 2] = fb;
        }
      }
    }
    return {
      backgroundType: 'flat',
      maskedPixels,
      totalPixels: total,
      maskRatio: maskedPixels / total,
      bgColor: [fr, fg, fb],
    };
  }

  // Textured / detailed artwork path: crisp exemplar texture synthesis (NO blurry ink blotch!)
  exemplarInpaint(data, imgW, imgH, x0, y0, w, h, origMask, options.smoothPasses ?? 1);

  return {
    backgroundType: 'textured',
    maskedPixels,
    totalPixels: total,
    maskRatio: maskedPixels / total,
    bgColor: [Math.round(perimeter.medR), Math.round(perimeter.medG), Math.round(perimeter.medB)],
  };
}
