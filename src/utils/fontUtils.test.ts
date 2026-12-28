import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFontFamily,
  buildGoogleFontCssUrl,
  hasCyrillicUnicodeRange,
  extractJsonObject,
  mergeFontLibraries,
  formatFilenameFromTemplate,
  filterBlocksBySfxPreference,
  BUILTIN_FONTS,
  DEFAULT_APP_SETTINGS,
} from './fontUtils';

test('sanitizeFontFamily removes unsafe CSS/HTML characters', () => {
  assert.equal(sanitizeFontFamily("  Amatic SC'; drop table  "), 'Amatic SC drop table');
  assert.equal(sanitizeFontFamily('"Roboto Condensed"'), 'Roboto Condensed');
});

test('buildGoogleFontCssUrl encodes spaces cleanly for Google Fonts v2', () => {
  const url = buildGoogleFontCssUrl('Press Start 2P');
  assert.ok(url.startsWith('https://fonts.googleapis.com/css2?family=Press+Start+2P'));
  assert.ok(url.includes('cyrillic'));
});

test('hasCyrillicUnicodeRange detects Cyrillic comment and unicode-range markers', () => {
  assert.equal(hasCyrillicUnicodeRange('/* cyrillic */\n@font-face { src: url(x.woff2); }'), true);
  assert.equal(hasCyrillicUnicodeRange('unicode-range: U+0400-045F;'), true);
  assert.equal(hasCyrillicUnicodeRange('/* latin */\nunicode-range: U+0000-00FF;'), false);
});

test('extractJsonObject parses raw JSON, fenced JSON, and prose-wrapped JSON', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('Вот подбор:\n```json\n{"fonts":["Neucha"]}\n```'), {
    fonts: ['Neucha'],
  });
  assert.deepEqual(extractJsonObject('Результат: {"ok":true} готово.'), { ok: true });
  assert.equal(extractJsonObject('no json here'), null);
});

test('mergeFontLibraries deduplicates case-insensitively', () => {
  const merged = mergeFontLibraries(BUILTIN_FONTS, [
    {
      id: 'montserrat',
      family: 'montserrat',
      label: 'Dup',
      category: 'sans',
      source: 'ai',
      hasCyrillic: true,
    },
    {
      id: 'Neucha',
      family: 'Neucha',
      label: 'Neucha',
      category: 'handwriting',
      source: 'ai',
      hasCyrillic: true,
    },
  ]);
  assert.equal(merged.length, BUILTIN_FONTS.length + 1);
  assert.ok(merged.some((f) => f.family === 'Neucha'));
});

test('formatFilenameFromTemplate substitutes series and chapter safely', () => {
  assert.equal(
    formatFilenameFromTemplate('{series}_глава_{chapter}', 'Ночной Клинок', '05'),
    'Ночной_Клинок_глава_05'
  );
  assert.equal(formatFilenameFromTemplate('{series}/{chapter}?', 'Тень', '2'), 'Тень_2');
});

test('filterBlocksBySfxPreference keeps or strips sfx blocks depending on toggle', () => {
  assert.equal(DEFAULT_APP_SETTINGS.translateSfxByDefault, true);
  const sample = [
    { id: '1', type: 'speech' },
    { id: '2', type: 'sfx' },
    { id: '3', type: 'narration' },
    { id: '4', type: 'sfx' },
  ];
  assert.equal(filterBlocksBySfxPreference(sample, true).length, 4);
  assert.deepEqual(
    filterBlocksBySfxPreference(sample, false).map((b) => b.id),
    ['1', '3']
  );
});
