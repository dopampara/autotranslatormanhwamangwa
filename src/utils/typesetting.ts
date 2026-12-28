export interface WrapResult {
  lines: string[];
  maxLineWidth: number;
  totalHeight: number;
}

/**
 * Pure word-wrapping routine decoupled from DOM/Canvas so it can be unit tested.
 */
export function wrapTextLines(
  text: string,
  maxWidth: number,
  measureWidth: (str: string) => number
): string[] {
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (measureWidth(candidate) <= safeMax) {
        currentLine = candidate;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = '';
        }
        // If single word exceeds maxWidth, break cleanly by characters
        if (measureWidth(word) > safeMax) {
          let chunk = '';
          for (const ch of word) {
            const next = chunk + ch;
            if (chunk && measureWidth(next) > safeMax) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length > 0 ? lines : [''];
}

export interface AutoFitOptions {
  text: string;
  boxWidth: number;
  boxHeight: number;
  lineHeight: number;
  minFontSize?: number;
  maxFontSize?: number;
  measureWidthAtSize: (str: string, fontSize: number) => number;
}

/**
 * Binary-search optimal font size that wraps cleanly inside a speech bubble box.
 */
export function findOptimalFontSize(options: AutoFitOptions): number {
  const {
    text,
    boxWidth,
    boxHeight,
    lineHeight,
    minFontSize = 10,
    maxFontSize = 64,
    measureWidthAtSize,
  } = options;

  if (!text.trim() || boxWidth <= 8 || boxHeight <= 8) {
    return minFontSize;
  }

  const usableWidth = boxWidth * 0.9;
  const usableHeight = boxHeight * 0.9;
  let low = minFontSize;
  let high = maxFontSize;
  let best = minFontSize;

  for (let i = 0; i < 14 && low <= high; i++) {
    const mid = Math.floor((low + high) / 2);
    const lines = wrapTextLines(text, usableWidth, (s) => measureWidthAtSize(s, mid));
    const maxLineW = Math.max(...lines.map((l) => measureWidthAtSize(l, mid)), 0);
    const totalH = lines.length * mid * lineHeight;

    if (totalH <= usableHeight && maxLineW <= usableWidth * 1.02) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}
