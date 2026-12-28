import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPdfFileName,
  computeSplitHeights,
  detectAntiBotChallenge,
  extractDirectImageUrlsFromText,
  extractImagesFromHtml,
  inferChapterMetaFromTitleAndUrl,
  isAllowedImageContentType,
  isPrivateOrReservedIp,
  parseBatchUrlList,
  parseChapterIdFromMangaDexUrl,
  pickBestSrcFromSrcset,
  validateExternalHttpUrl,
} from './scraperParser';

test('validateExternalHttpUrl allows public https URLs and blocks loopback, private, and non-http schemes', () => {
  assert.equal(validateExternalHttpUrl('https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc').ok, true);
  assert.equal(validateExternalHttpUrl('http://example.com/ch/1').ok, true);

  assert.equal(validateExternalHttpUrl('').ok, false);
  assert.equal(validateExternalHttpUrl('javascript:alert(1)').ok, false);
  assert.equal(validateExternalHttpUrl('file:///etc/passwd').ok, false);
  assert.equal(validateExternalHttpUrl('http://localhost:3000/api/health').ok, false);
  assert.equal(validateExternalHttpUrl('http://127.0.0.1/secret').ok, false);
  assert.equal(validateExternalHttpUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalHttpUrl('http://10.0.0.5/internal').ok, false);
  assert.equal(validateExternalHttpUrl('http://192.168.1.1/admin').ok, false);
  assert.equal(validateExternalHttpUrl('http://172.16.0.10/').ok, false);
  assert.equal(validateExternalHttpUrl('http://2130706433/').ok, false);
  assert.equal(validateExternalHttpUrl('https://user:pass@example.com/').ok, false);
});

test('isPrivateOrReservedIp accurately flags IPv4/IPv6 private and loopback ranges', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);

  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('104.21.44.12'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
});

test('parseChapterIdFromMangaDexUrl extracts UUID from valid chapter URLs', () => {
  assert.equal(
    parseChapterIdFromMangaDexUrl('https://mangadex.org/chapter/11111111-2222-3333-4444-555555555555/3'),
    '11111111-2222-3333-4444-555555555555'
  );
  assert.equal(parseChapterIdFromMangaDexUrl('https://example.com/chapter/11111111-2222-3333-4444-555555555555'), null);
});

test('pickBestSrcFromSrcset picks the highest resolution image candidate', () => {
  const best = pickBestSrcFromSrcset(
    'https://cdn.site.com/p1_400.jpg 400w, https://cdn.site.com/p1_1200.jpg 1200w, https://cdn.site.com/p1_800.jpg 800w'
  );
  assert.equal(best, 'https://cdn.site.com/p1_1200.jpg');
});

test('extractImagesFromHtml extracts lazy-loaded scans, resolves relative URLs, deduplicates, and filters junk', () => {
  const html = `
    <html>
      <head><meta property="og:title" content="Поднятие уровня в одиночку — Глава 42 | Читать онлайн" /></head>
      <body>
        <img src="/assets/logo.png" alt="logo" />
        <img src="/assets/favicon.ico" />
        <img src="/assets/placeholder.gif" data-src="https://cdn.comic.test/ch42/001.webp" />
        <img data-original="/ch42/002.jpg" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        <img src="https://cdn.comic.test/ch42/001.webp" />
        <picture>
          <source srcset="https://cdn.comic.test/ch42/003_sm.webp 480w, https://cdn.comic.test/ch42/003_lg.webp 1080w" />
        </picture>
        <img src="https://cdn.comic.test/banners/discord-banner.png" />
        <img src="https://cdn.comic.test/avatar/user1.png" />
        <img src="https://cdn.comic.test/ch42/004.jpg?w=64" />
      </body>
    </html>
  `;
  const pages = extractImagesFromHtml(html, 'https://comic.test/read/solo/ch42');
  assert.deepEqual(
    pages.map((p) => p.url),
    [
      'https://cdn.comic.test/ch42/001.webp',
      'https://comic.test/ch42/002.jpg',
      'https://cdn.comic.test/ch42/003_lg.webp',
    ]
  );
});

test('extractImagesFromHtml falls back to inline script JSON image arrays', () => {
  const html = `
    <html><body>
      <script>
        window.__DATA__ = {"images":["https:\\/\\/img.site.net\\/s\\/01.webp","https:\\/\\/img.site.net\\/s\\/02.webp"]};
      </script>
    </body></html>
  `;
  const pages = extractImagesFromHtml(html, 'https://site.net/manga/ch1');
  assert.equal(pages.length, 2);
  assert.equal(pages[0].url, 'https://img.site.net/s/01.webp');
  assert.equal(pages[1].url, 'https://img.site.net/s/02.webp');
});

test('extractDirectImageUrlsFromText extracts deduplicated URLs from pasted text', () => {
  const text = `
    https://cdn.example.com/01.jpg
    https://cdn.example.com/02.png
    https://cdn.example.com/01.jpg
    not a url
  `;
  const pages = extractDirectImageUrlsFromText(text);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].fileName, '001_01.jpg');
  assert.equal(pages[1].fileName, '002_02.png');
});

test('inferChapterMetaFromTitleAndUrl extracts Russian and English series titles and chapter numbers', () => {
  assert.deepEqual(
    inferChapterMetaFromTitleAndUrl(
      'Башня Бога — Глава 125.5 | Читать онлайн',
      'https://site.ru/tower-of-god/chapter-125'
    ),
    { seriesTitle: 'Башня Бога', chapterNumber: '125.5' }
  );

  assert.deepEqual(
    inferChapterMetaFromTitleAndUrl(
      'Omniscient Reader Vol. 2 Chapter 19 - Read Online',
      'https://example.org/read/omniscient-reader/ch-19'
    ),
    { seriesTitle: 'Omniscient Reader', chapterNumber: '19' }
  );
});

test('detectAntiBotChallenge detects Cloudflare protection pages', () => {
  assert.equal(detectAntiBotChallenge('<html><title>Just a moment...</title></html>', 403), true);
  assert.equal(detectAntiBotChallenge('<html><title>Chapter 1</title><img src="1.jpg"/></html>', 200), false);
});

test('isAllowedImageContentType allows raster image types and rejects SVG/HTML', () => {
  assert.equal(isAllowedImageContentType('image/jpeg; charset=utf-8'), true);
  assert.equal(isAllowedImageContentType('image/webp'), true);
  assert.equal(isAllowedImageContentType('image/png'), true);
  assert.equal(isAllowedImageContentType('image/svg+xml'), false);
  assert.equal(isAllowedImageContentType('text/html'), false);
});

test('buildPdfFileName and parseBatchUrlList produce clean outputs', () => {
  assert.equal(buildPdfFileName('Башня Бога: Начало', '12'), 'Башня_Бога_Начало_ch12.pdf');
  const list = parseBatchUrlList('https://a.com/ch1\n\ninvalid\nhttp://127.0.0.1/bad\nhttps://a.com/ch2\nhttps://a.com/ch1');
  assert.deepEqual(list, ['https://a.com/ch1', 'https://a.com/ch2']);
});

test('computeSplitHeights slices tall webtoon strips cleanly', () => {
  assert.deepEqual(computeSplitHeights(800, 1200, 3000), [{ sy: 0, sh: 1200 }]);
  assert.deepEqual(computeSplitHeights(800, 7500, 3000), [
    { sy: 0, sh: 3000 },
    { sy: 3000, sh: 3000 },
    { sy: 6000, sh: 1500 },
  ]);
});
