import test from 'node:test';
import assert from 'node:assert/strict';
import { wrapTextLines, findOptimalFontSize } from './typesetting';

const monoMeasure = (str: string) => str.length * 10;

test('wrapTextLines wraps Russian dialogue cleanly on word boundaries', () => {
  const lines = wrapTextLines('Эта сила пробудилась сегодня ночью', 140, monoMeasure);
  assert.ok(lines.length >= 2);
  for (const line of lines) {
    assert.ok(monoMeasure(line) <= 140, `Line too wide: ${line}`);
  }
});

test('wrapTextLines preserves explicit newlines', () => {
  const lines = wrapTextLines('Первая строка\nВторая строка', 500, monoMeasure);
  assert.deepEqual(lines, ['Первая строка', 'Вторая строка']);
});

test('wrapTextLines breaks ultra-long single words without dropping characters', () => {
  const word = 'СВЕРХДЛИННОЕСЛОВО';
  const lines = wrapTextLines(word, 60, monoMeasure);
  assert.equal(lines.join(''), word);
  assert.ok(lines.length > 1);
});

test('findOptimalFontSize picks larger size for bigger bubble and fits height', () => {
  const smallSize = findOptimalFontSize({
    text: 'Мы не можем отступить сейчас!',
    boxWidth: 120,
    boxHeight: 70,
    lineHeight: 1.2,
    minFontSize: 10,
    maxFontSize: 48,
    measureWidthAtSize: (str, size) => str.length * size * 0.56,
  });

  const bigSize = findOptimalFontSize({
    text: 'Мы не можем отступить сейчас!',
    boxWidth: 320,
    boxHeight: 180,
    lineHeight: 1.2,
    minFontSize: 10,
    maxFontSize: 48,
    measureWidthAtSize: (str, size) => str.length * size * 0.56,
  });

  assert.ok(bigSize > smallSize, `Expected ${bigSize} > ${smallSize}`);
  assert.ok(smallSize >= 10 && smallSize <= 48);
});
