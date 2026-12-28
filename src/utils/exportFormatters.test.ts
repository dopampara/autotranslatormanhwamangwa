import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFilename,
  padPageNumber,
  escapeXml,
  buildComicInfoXml,
  buildTranslationScriptText,
  serializeProject,
  parseProjectJson,
} from './exportFormatters';
import type { ChapterMeta, ChapterPage } from '../types';

const sampleMeta: ChapterMeta = {
  seriesTitle: 'Ночной Клинок: <Сеул>',
  chapterNumber: '12',
  chapterTitle: 'Дождь & Огонь',
  readingDirection: 'rtl',
  sourceLang: 'ja',
  targetLang: 'ru',
  tone: 'natural',
  activeModel: 'gemini-helium',
};

test('sanitizeFilename strips invalid filesystem characters while preserving Cyrillic', () => {
  assert.equal(sanitizeFilename('Глава 12: Клинок / Тень?'), 'Глава_12_Клинок_Тень');
  assert.equal(sanitizeFilename('   '), 'chapter');
});

test('padPageNumber pads with leading zeros cleanly', () => {
  assert.equal(padPageNumber(0, 5), '001');
  assert.equal(padPageNumber(9, 120), '010');
});

test('buildComicInfoXml escapes XML special characters and sets manga flag', () => {
  const xml = buildComicInfoXml(sampleMeta, 3);
  assert.ok(xml.includes('&lt;Сеул&gt;'));
  assert.ok(xml.includes('Дождь &amp; Огонь'));
  assert.ok(xml.includes('<PageCount>3</PageCount>'));
  assert.ok(xml.includes('<Manga>YesAndRightToLeft</Manga>'));
  assert.equal(escapeXml('a"b\'c'), 'a&quot;b&apos;c');
});

test('serializeProject and parseProjectJson round-trip intact', () => {
  const pages: ChapterPage[] = [
    {
      id: 'p1',
      index: 0,
      fileName: '01.png',
      imageUrl: 'data:image/png;base64,abc',
      width: 800,
      height: 1000,
      status: 'done',
      blocks: [],
      brushStrokes: [],
      updatedAt: 1000,
    },
  ];
  const raw = serializeProject(sampleMeta, pages, [{ id: 'g1', source: '강진', target: 'Кан Джин', category: 'character' }]);
  const parsed = parseProjectJson(raw);
  assert.equal(parsed.meta.seriesTitle, sampleMeta.seriesTitle);
  assert.equal(parsed.pages.length, 1);
  assert.equal(parsed.glossary[0].target, 'Кан Джин');
});

test('buildTranslationScriptText formats ordered dialogue lines', () => {
  const text = buildTranslationScriptText(sampleMeta, []);
  assert.ok(text.includes('Ночной Клинок'));
});
