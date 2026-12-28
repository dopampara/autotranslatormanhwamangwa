import 'dotenv/config';
import dns from 'dns/promises';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  buildGoogleFontCssUrl,
  buildGoogleFontSimpleCssUrl,
  extractJsonObject,
  filterBlocksBySfxPreference,
  hasCyrillicUnicodeRange,
  sanitizeFontFamily,
} from './src/utils/fontUtils';
import {
  deriveFileNameFromUrl,
  detectAntiBotChallenge,
  extractImagesFromHtml,
  extractPageTitleFromHtml,
  inferChapterMetaFromTitleAndUrl,
  isAllowedImageContentType,
  isPrivateOrReservedIp,
  parseChapterIdFromMangaDexUrl,
  validateExternalHttpUrl,
} from './src/utils/scraperParser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

const MODEL_INFO = [
  {
    id: 'gemini-helium',
    name: 'Gemini Helium — Сбалансированная',
    description: 'Точный OCR для пузырей и фоновых надписей, естественный перевод.',
    speedLabel: 'Быстро',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite — Скоростная',
    description: 'Молниеносное распознавание черновиков и пакетный скан длинных глав.',
    speedLabel: 'Очень быстро',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen — Литературная',
    description: 'Глубокий контекст, адаптация идиом, точное соблюдение характеров и глоссария.',
    speedLabel: 'Глубоко',
  },
];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw Object.assign(
      new Error('Ключ GEMINI_API_KEY не настроен. Добавьте его в панели Settings > Secrets.'),
      { statusCode: 503 }
    );
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCode =
    typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
      ? err.statusCode
      : typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;

  if (statusCode === 503 || raw.includes('GEMINI_API_KEY')) {
    return { status: 503, message: 'Ключ GEMINI_API_KEY не задан. Проверьте панель Settings > Secrets.' };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || statusCode === 403) {
    return { status: 403, message: 'Недействительный или ограниченный API-ключ Gemini. Проверьте Settings > Secrets.' };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusCode === 429) {
    return { status: 429, message: 'Превышена квота Gemini API. Попробуйте модель Flash Lite или подождите минуту.' };
  }
  return { status: statusCode >= 400 && statusCode < 600 ? statusCode : 500, message: `Ошибка нейросети: ${raw}` };
}

const GlossarySchema = z.array(
  z.object({
    source: z.string().min(1).max(160),
    target: z.string().min(1).max(160),
    category: z.string().max(40).optional(),
    note: z.string().max(240).optional(),
  })
).max(200);

const ScanTranslateRequestSchema = z.object({
  imageBase64: z.string().min(16).max(20_000_000),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  sourceLang: z.enum(['auto', 'ko', 'ja', 'en', 'zh']).default('auto'),
  targetLang: z.enum(['ru', 'en', 'uk']).default('ru'),
  modelId: z.enum(ALLOWED_MODELS).default('gemini-helium'),
  readingDirection: z.enum(['ltr', 'rtl']).default('ltr'),
  tone: z.enum(['natural', 'colloquial', 'dramatic', 'formal']).default('natural'),
  translateSfx: z.boolean().default(true),
  glossary: GlossarySchema.optional().default([]),
});

const RetranslateBlockRequestSchema = z.object({
  originalText: z.string().min(1).max(2000),
  currentTranslation: z.string().max(2000).optional().default(''),
  blockType: z.enum(['speech', 'thought', 'narration', 'sfx', 'sign']).default('speech'),
  contextLines: z.array(z.string().max(400)).max(12).optional().default([]),
  targetLang: z.enum(['ru', 'en', 'uk']).default('ru'),
  modelId: z.enum(ALLOWED_MODELS).default('gemini-helium'),
  tone: z.enum(['natural', 'colloquial', 'dramatic', 'formal']).default('natural'),
  instruction: z.string().max(300).optional().default(''),
  glossary: GlossarySchema.optional().default([]),
});

const LANG_LABEL: Record<string, string> = {
  auto: 'определи автоматически (корейский, японский, английский или китайский)',
  ko: 'корейский (манхва)',
  ja: 'японский (манга)',
  en: 'английский',
  zh: 'китайский (маньхуа)',
  ru: 'русский',
  uk: 'украинский',
};

const TONE_LABEL: Record<string, string> = {
  natural: 'живой, естественный, как в качественном официальном переводе комиксов',
  colloquial: 'разговорный, легкий, с уместным сленгом для современных вебтунов',
  dramatic: 'выразительный, напряженный и драматичный',
  formal: 'сдержанный, книжный, литературный',
};

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));

app.get('/api/models', (_req: Request, res: Response) => {
  res.json({ models: MODEL_INFO });
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()) });
});

app.post('/api/scan-translate', async (req: Request, res: Response) => {
  const parsed = ScanTranslateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные параметры запроса.', details: parsed.error.flatten() });
    return;
  }

  const {
    imageBase64,
    mimeType,
    sourceLang,
    targetLang,
    modelId,
    readingDirection,
    tone,
    translateSfx,
    glossary,
  } = parsed.data;

  try {
    const ai = getGeminiClient();

    const glossarySection =
      glossary.length > 0
        ? `\nГЛОССАРИЙ (строго соблюдай эти переводы терминов и имен):\n${glossary
            .map((g) => `- "${g.source}" -> "${g.target}"${g.note ? ` (${g.note})` : ''}`)
            .join('\n')}`
        : '';

    const sfxTargetList = translateSfx
      ? 'реплики в баблах, мысли, авторский текст, вывески и крупные звуковые эффекты SFX'
      : 'реплики в баблах, мысли, авторский текст и смысловые вывески (ПОЛНОСТЬЮ ПРОПУСКАЯ звуковые эффекты SFX)';
    const sfxRuleLine = translateSfx
      ? '7. Для звуков (sfx) подбирай выразительный русский эквивалент (например: ВЖУХ, ТРЕСК, БАМ, ШЕЛЕСТ).'
      : '7. Звуковые эффекты и ономатопею (sfx — рисованные звуки вроде вжух, грохот, шаги, вздохи на фоне) НЕ распознавай и НЕ включай в результат, оставляя их на оригинальном арте.';

    const systemInstruction = `Ты — опытный старший редактор и тайпсеттер сканлейта манги и манхвы.
Твоя задача: внимательно просканировать изображение страницы, найти ВСЕ текстовые блоки (${sfxTargetList}), точно определить их координаты и выполнить качественный перевод на ${LANG_LABEL[targetLang]}.

Правила:
1. Координаты box_2d указывай строго в формате [ymin, xmin, ymax, xmax] в нормализованной шкале от 0 до 1000. Рамка должна плотно охватывать именно текст (внутри бабла, не захватывая сам черный контур пузыря, чтобы его было удобно очистить).
2. Стиль перевода: ${TONE_LABEL[tone]}. Текст должен быть лаконичным, чтобы красиво помещался в пузырь.
3. Исходный язык: ${LANG_LABEL[sourceLang]}.
4. Порядок чтения блоков: ${readingDirection === 'rtl' ? 'справа налево, сверху вниз (манга)' : 'сверху вниз, слева направо (манхва / вебтун)'}.
5. Для каждого блока оцени estimatedBgHex — доминирующий цвет фона под текстом (например #FFFFFF для белого пузыря или #121212 для черного).
6. Для каждого блока укажи isLightText (true если текст должен быть белым/светлым на темном фоне, иначе false).
${sfxRuleLine}${glossarySection}`;

    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction: systemInstruction,
      input: [
        {
          type: 'image',
          mime_type: mimeType,
          data: imageBase64,
        },
        {
          type: 'text',
          text: translateSfx
            ? 'Найди все текстовые блоки на этой странице манги/манхвы, распознай оригинал и переведи каждый блок. Верни строго JSON по заданной схеме.'
            : 'Найди текстовые блоки диалогов, мыслей, нарратива и вывесок (без звуковых эффектов SFX), распознай оригинал и переведи их. Верни строго JSON по заданной схеме.',
        },
      ],
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            detectedLanguage: { type: 'string', description: 'Обнаруженный язык оригинала (ko, ja, en, zh или unknown)' },
            blocks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  originalText: { type: 'string' },
                  translatedText: { type: 'string' },
                  type: { type: 'string', enum: ['speech', 'thought', 'narration', 'sfx', 'sign'] },
                  box_2d: {
                    type: 'array',
                    items: { type: 'number' },
                    description: '[ymin, xmin, ymax, xmax] normalized 0..1000',
                  },
                  alignment: { type: 'string', enum: ['left', 'center', 'right'] },
                  estimatedBgHex: { type: 'string', description: 'Hex color e.g. #FFFFFF' },
                  isLightText: { type: 'boolean' },
                  notes: { type: 'string' },
                },
                required: ['originalText', 'translatedText', 'type', 'box_2d'],
              },
            },
          },
          required: ['detectedLanguage', 'blocks'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    let json: { detectedLanguage?: string; blocks?: unknown[] };
    try {
      json = JSON.parse(rawText);
    } catch {
      res.status(502).json({ error: 'Не удалось разобрать ответ нейросети. Попробуйте снова или смените модель.' });
      return;
    }

    const rawBlocks = Array.isArray(json.blocks) ? json.blocks : [];
    const safeBlocks = rawBlocks
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const b = item as Record<string, unknown>;
        const coords = Array.isArray(b.box_2d) ? b.box_2d.map(Number) : [];
        if (coords.length !== 4 || coords.some((n) => !Number.isFinite(n))) return null;
        const ymin = Math.max(0, Math.min(990, Math.min(coords[0], coords[2])));
        const xmin = Math.max(0, Math.min(990, Math.min(coords[1], coords[3])));
        const ymax = Math.max(ymin + 15, Math.min(1000, Math.max(coords[0], coords[2])));
        const xmax = Math.max(xmin + 15, Math.min(1000, Math.max(coords[1], coords[3])));
        const rawBg = typeof b.estimatedBgHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.estimatedBgHex)
          ? b.estimatedBgHex
          : '#FFFFFF';
        const validTypes = ['speech', 'thought', 'narration', 'sfx', 'sign'] as const;
        const blockType = typeof b.type === 'string' && (validTypes as readonly string[]).includes(b.type)
          ? b.type
          : 'speech';
        const validAlign = ['left', 'center', 'right'] as const;
        const alignment = typeof b.alignment === 'string' && (validAlign as readonly string[]).includes(b.alignment)
          ? b.alignment
          : 'center';

        return {
          originalText: typeof b.originalText === 'string' ? b.originalText.trim() : '',
          translatedText: typeof b.translatedText === 'string' ? b.translatedText.trim() : '',
          type: blockType,
          box: { ymin, xmin, ymax, xmax },
          alignment,
          estimatedBgHex: rawBg,
          isLightText: Boolean(b.isLightText),
          notes: typeof b.notes === 'string' ? b.notes.trim() : '',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && Boolean(x.originalText || x.translatedText));

    const filteredBlocks = filterBlocksBySfxPreference(safeBlocks, translateSfx);

    res.json({
      modelUsed: modelId,
      detectedLanguage: typeof json.detectedLanguage === 'string' ? json.detectedLanguage : sourceLang,
      blocks: filteredBlocks,
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post('/api/retranslate-block', async (req: Request, res: Response) => {
  const parsed = RetranslateBlockRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные данные блока.', details: parsed.error.flatten() });
    return;
  }

  const { originalText, currentTranslation, blockType, contextLines, targetLang, modelId, tone, instruction, glossary } =
    parsed.data;

  try {
    const ai = getGeminiClient();

    const glossarySection =
      glossary.length > 0
        ? `\nГлоссарий:\n${glossary.map((g) => `- "${g.source}" -> "${g.target}"`).join('\n')}`
        : '';

    const contextSection =
      contextLines.length > 0
        ? `\nСоседние реплики на странице для контекста:\n${contextLines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`
        : '';

    const prompt = `Переведи реплику комикса (тип: ${blockType}) на ${LANG_LABEL[targetLang]}.
Стиль: ${TONE_LABEL[tone]}.
Оригинал: "${originalText}"
${currentTranslation ? `Текущий вариант (улучши его): "${currentTranslation}"` : ''}
${instruction ? `Дополнительное пожелание редактора: "${instruction}"` : ''}${contextSection}${glossarySection}

Верни основной вариант и еще 2 альтернативных коротких варианта для тайпсеттера.`;

    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction: 'Ты профессиональный переводчик манги и манхвы. Давай лаконичные и выразительные переводы, подходящие для вставки в пузырь.',
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            translatedText: { type: 'string' },
            alternatives: {
              type: 'array',
              items: { type: 'string' },
            },
            note: { type: 'string' },
          },
          required: ['translatedText', 'alternatives'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const json = JSON.parse(rawText) as { translatedText?: string; alternatives?: string[]; note?: string };
    res.json({
      modelUsed: modelId,
      translatedText: typeof json.translatedText === 'string' ? json.translatedText.trim() : currentTranslation,
      alternatives: Array.isArray(json.alternatives)
        ? json.alternatives.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
        : [],
      note: typeof json.note === 'string' ? json.note.trim() : '',
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

const MatchFontRequestSchema = z.object({
  imageBase64: z.string().min(16).max(12_000_000),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  blockType: z.enum(['speech', 'thought', 'narration', 'sfx', 'sign']).default('speech'),
  originalText: z.string().max(500).optional().default(''),
  translatedText: z.string().max(500).optional().default(''),
  targetLang: z.enum(['ru', 'en', 'uk']).default('ru'),
  modelId: z.enum(ALLOWED_MODELS).default('gemini-helium'),
});

const VerifyFontRequestSchema = z.object({
  family: z.string().min(1).max(80),
});

async function fetchGoogleFontInfo(rawFamily: string): Promise<{
  verified: boolean;
  family: string;
  hasCyrillic: boolean;
  cssUrl: string;
  cssText?: string;
}> {
  const family = sanitizeFontFamily(rawFamily);
  if (!family) {
    return { verified: false, family: '', hasCyrillic: false, cssUrl: '' };
  }
  const cssUrl = buildGoogleFontCssUrl(family);
  const simpleUrl = buildGoogleFontSimpleCssUrl(family);
  const browserUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  for (const url of [cssUrl, simpleUrl]) {
    const parsedUrl = new URL(url);
    if (parsedUrl.hostname !== 'fonts.googleapis.com') {
      continue;
    }
    try {
      const resp = await fetch(parsedUrl.toString(), {
        headers: { 'User-Agent': browserUa },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const cssText = await resp.text();
        if (cssText.includes('@font-face')) {
          return {
            verified: true,
            family,
            hasCyrillic: hasCyrillicUnicodeRange(cssText),
            cssUrl: url,
            cssText,
          };
        }
      }
    } catch {
      // try next URL variant
    }
  }

  return { verified: false, family, hasCyrillic: false, cssUrl: '' };
}

app.post('/api/verify-font', async (req: Request, res: Response) => {
  const parsed = VerifyFontRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Укажите корректное название шрифта.' });
    return;
  }

  const info = await fetchGoogleFontInfo(parsed.data.family);
  if (!info.verified) {
    res.status(404).json({
      error: `Шрифт «${sanitizeFontFamily(parsed.data.family)}» не найден в каталоге Google Fonts.`,
    });
    return;
  }

  res.json({
    ok: true,
    family: info.family,
    hasCyrillic: info.hasCyrillic,
    cssUrl: info.cssUrl,
  });
});

app.get('/api/font-download', async (req: Request, res: Response) => {
  const rawFamily = typeof req.query.family === 'string' ? req.query.family : '';
  const family = sanitizeFontFamily(rawFamily);
  if (!family || !/^[A-Za-z0-9 \-]+$/.test(family)) {
    res.status(400).json({ error: 'Некорректное имя шрифта.' });
    return;
  }

  try {
    // Request legacy CSS so Google Fonts serves a direct downloadable .ttf file
    const cssUrl = new URL(buildGoogleFontSimpleCssUrl(family));
    if (cssUrl.hostname !== 'fonts.googleapis.com') {
      res.status(400).json({ error: 'Недопустимый источник шрифта.' });
      return;
    }

    const cssResp = await fetch(cssUrl.toString(), {
      headers: { 'User-Agent': 'InkShift-FontDownloader/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!cssResp.ok) {
      res.status(404).json({ error: 'Не удалось найти файл шрифта в Google Fonts.' });
      return;
    }

    const cssText = await cssResp.text();
    const urlMatch = cssText.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.(?:ttf|woff2|otf))\)/i);
    if (!urlMatch || !urlMatch[1]) {
      res.status(404).json({ error: 'Прямой файл шрифта не найден.' });
      return;
    }

    const fileUrl = new URL(urlMatch[1]);
    if (fileUrl.hostname !== 'fonts.gstatic.com' || fileUrl.protocol !== 'https:') {
      res.status(400).json({ error: 'Недопустимый хост файла шрифта.' });
      return;
    }

    const fileResp = await fetch(fileUrl.toString(), { signal: AbortSignal.timeout(12000) });
    if (!fileResp.ok) {
      res.status(502).json({ error: 'Не удалось скачать файл шрифта.' });
      return;
    }

    const ext = fileUrl.pathname.endsWith('.woff2') ? 'woff2' : fileUrl.pathname.endsWith('.otf') ? 'otf' : 'ttf';
    const contentType = ext === 'woff2' ? 'font/woff2' : ext === 'otf' ? 'font/otf' : 'font/ttf';
    const safeFileName = family.replace(/\s+/g, '_') + '.' + ext;
    const buffer = Buffer.from(await fileResp.arrayBuffer());

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка скачивания шрифта.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/match-font', async (req: Request, res: Response) => {
  const parsed = MatchFontRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные данные блока для подбора шрифта.' });
    return;
  }

  const { imageBase64, mimeType, blockType, originalText, translatedText, targetLang, modelId } = parsed.data;

  try {
    const ai = getGeminiClient();

    const needCyrillic = targetLang === 'ru' || targetLang === 'uk';
    const prompt = `Посмотри на этот фрагмент страницы манги/манхвы (тип блока: ${blockType}, оригинал: "${originalText}", перевод: "${translatedText}").
Проанализируй визуальный стиль оригинального шрифта / леттеринга: толщина штриха, засечки (serif / sans-serif), округлость, рукописность, наклон, ширина, комиксный или драматический характер, декоративность (для SFX).

Найди в интернете через поиск Google ${needCyrillic ? 'реальные БЕСПЛАТНЫЕ шрифты из каталога Google Fonts С ПОДДЕРЖКОЙ КИРИЛЛИЦЫ (Cyrillic)' : 'реальные бесплатные шрифты из каталога Google Fonts'}, максимально похожие на стиль леттеринга на изображении!
Предложи 4–5 РАЗНЫХ реальных названий семейств из Google Fonts (например из стилей вроде: Neucha, Pangolin, Amatic SC, Kelly Slab, Russo One, Oswald, Rubik, Playfair Display, Cormorant Garamond, Marck Script, Lobster, Pacifico, Press Start 2P, Shantell Sans, Yanone Kaffeesatz, Cuprum, Sofia Sans Condensed, Dela Gothic One, Bellota, Alice, Poiret One, Seymour One, Prosto One, Kurale, El Messiri, Bad Script, Caveat, Comfortaa, Montserrat, Roboto Condensed).

Верни СТРОГО JSON-объект без лишнего текста (внутри markdown json блока или чистый JSON):
{
  "visualAnalysis": "Краткое описание стиля оригинального леттеринга на русском (1 предложение)",
  "candidates": [
    {
      "family": "Точное английское имя семейства в Google Fonts",
      "category": "comic | sans | serif | handwriting | display",
      "reason": "Почему подходит (на русском, кратко)",
      "bold": true,
      "italic": false,
      "uppercase": true
    }
  ]
}`;

    const interaction = await ai.interactions.create({
      model: modelId,
      system_instruction:
        'Ты эксперт по типографике комиксов, манги и вебтунов. Подбирай только реально существующие бесплатные шрифты из Google Fonts с поддержкой кириллицы (если язык русский или украинский).',
      input: [
        {
          type: 'image',
          mime_type: mimeType,
          data: imageBase64,
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
      tools: [{ type: 'google_search' }],
      store: false,
    });

    // Extract grounded web search citation URLs
    const sources: Array<{ url: string; title?: string }> = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                sources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }

    const parsedJson = extractJsonObject<{
      visualAnalysis?: string;
      candidates?: Array<{
        family?: string;
        category?: string;
        reason?: string;
        bold?: boolean;
        italic?: boolean;
        uppercase?: boolean;
      }>;
    }>(interaction.output_text || '');

    const rawCandidates = Array.isArray(parsedJson?.candidates) ? parsedJson.candidates : [];
    const seen = new Set<string>();
    const uniqueCandidates = rawCandidates
      .map((c) => ({
        family: sanitizeFontFamily(String(c.family || '')),
        category:
          c.category === 'serif' ||
          c.category === 'sans' ||
          c.category === 'handwriting' ||
          c.category === 'display'
            ? c.category
            : 'comic',
        reason: typeof c.reason === 'string' ? c.reason.trim() : 'Близок по характеру и весу штриха',
        bold: Boolean(c.bold ?? true),
        italic: Boolean(c.italic ?? false),
        uppercase: Boolean(c.uppercase ?? (blockType === 'speech' || blockType === 'sfx')),
      }))
      .filter((c) => {
        if (!c.family) return false;
        const k = c.family.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 6);

    // Actually verify each candidate against Google Fonts CSS API server-side
    const verifiedResults = await Promise.all(
      uniqueCandidates.map(async (c) => {
        const info = await fetchGoogleFontInfo(c.family);
        if (!info.verified) return null;
        if (needCyrillic && !info.hasCyrillic) return null;
        return {
          ...c,
          family: info.family,
          hasCyrillic: info.hasCyrillic,
          cssUrl: info.cssUrl,
          sourceUrl: `https://fonts.google.com/specimen/${encodeURIComponent(info.family).replace(/%20/g, '+')}`,
        };
      })
    );

    const matches = verifiedResults.filter((x): x is NonNullable<typeof x> => x !== null).slice(0, 4);

    if (matches.length === 0) {
      res.status(404).json({
        error: 'Нейросеть не нашла подходящих проверенных шрифтов с поддержкой кириллицы в Google Fonts. Попробуйте снова.',
      });
      return;
    }

    res.json({
      modelUsed: modelId,
      visualAnalysis: typeof parsedJson?.visualAnalysis === 'string' ? parsedJson.visualAnalysis.trim() : '',
      matches,
      sources: sources.slice(0, 4),
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// =============================================================================
// Manhwa Scan Downloader & PDF Assembler (SSRF-guarded proxy + HTML/MangaDex)
// =============================================================================

const SCRAPE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 4;

async function assertSafePublicDestination(rawUrl: string): Promise<URL> {
  const validated = validateExternalHttpUrl(rawUrl);
  if (!validated.ok) {
    throw Object.assign(new Error(validated.error), { statusCode: 400 });
  }
  const url = validated.url;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  // If not already an IP literal, resolve DNS and block any private/loopback/metadata IP
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  if (!isIpLiteral) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw Object.assign(new Error(`Не удалось найти домен «${host}». Проверьте правильность ссылки.`), {
        statusCode: 502,
      });
    }
    if (!records || records.length === 0) {
      throw Object.assign(new Error(`Домен «${host}» не возвращает IP-адрес.`), { statusCode: 502 });
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw Object.assign(new Error('Доступ к локальным и приватным IP-адресам запрещён.'), {
          statusCode: 400,
        });
      }
    }
  }
  return url;
}

async function safeFetchWithRedirects(
  rawUrl: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicDestination(currentUrl);
    const resp = await fetch(safeUrl.toString(), {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        return { response: resp, finalUrl: safeUrl.toString() };
      }
      if (hop === MAX_REDIRECTS) {
        throw Object.assign(new Error('Слишком много перенаправлений при загрузке страницы.'), {
          statusCode: 502,
        });
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    return { response: resp, finalUrl: safeUrl.toString() };
  }
  throw Object.assign(new Error('Не удалось загрузить страницу.'), { statusCode: 502 });
}

async function readResponseBytesWithLimit(resp: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(resp.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    throw Object.assign(new Error(`Файл превышает допустимый лимит (${Math.round(maxBytes / 1024 / 1024)} МБ).`), {
      statusCode: 413,
    });
  }
  if (!resp.body) {
    const arr = await resp.arrayBuffer();
    if (arr.byteLength > maxBytes) {
      throw Object.assign(new Error('Размер ответа превышает допустимый лимит.'), { statusCode: 413 });
    }
    return Buffer.from(arr);
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw Object.assign(new Error('Размер ответа превышает допустимый лимит.'), { statusCode: 413 });
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

const ScrapeParseRequestSchema = z.object({
  url: z.string().min(4).max(2048),
  useDataSaver: z.boolean().optional().default(false),
});

const ScrapeImageRequestSchema = z.object({
  url: z.string().min(4).max(2048),
  referer: z.string().max(2048).optional(),
});

async function fetchMangaDexChapter(chapterId: string, sourceUrl: string, useDataSaver: boolean) {
  const [metaResp, serverResp] = await Promise.all([
    fetch(`https://api.mangadex.org/chapter/${encodeURIComponent(chapterId)}?includes[]=manga`, {
      headers: { 'User-Agent': 'InkShift-ManhwaPDF/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    }),
    fetch(`https://api.mangadex.org/at-home/server/${encodeURIComponent(chapterId)}`, {
      headers: { 'User-Agent': 'InkShift-ManhwaPDF/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    }),
  ]);

  if (!serverResp.ok) {
    throw Object.assign(
      new Error(`Не удалось получить список сканов из MangaDex (HTTP ${serverResp.status}).`),
      { statusCode: serverResp.status === 404 ? 404 : 502 }
    );
  }

  const serverJson = (await serverResp.json()) as {
    baseUrl?: string;
    chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
  };
  const baseUrl = serverJson.baseUrl;
  const hash = serverJson.chapter?.hash;
  const list = useDataSaver && serverJson.chapter?.dataSaver?.length
    ? serverJson.chapter.dataSaver
    : serverJson.chapter?.data || [];
  const folder = useDataSaver && serverJson.chapter?.dataSaver?.length ? 'data-saver' : 'data';

  if (!baseUrl || !hash || list.length === 0) {
    throw Object.assign(new Error('В этой главе MangaDex не найдено доступных изображений.'), { statusCode: 404 });
  }

  let seriesTitle = 'Манхва';
  let chapterNumber = '1';
  let pageTitle = '';

  if (metaResp.ok) {
    const metaJson = (await metaResp.json()) as {
      data?: {
        attributes?: { chapter?: string | null; title?: string | null };
        relationships?: Array<{
          type?: string;
          attributes?: { title?: Record<string, string>; altTitles?: Array<Record<string, string>> };
        }>;
      };
    };
    const chNum = metaJson.data?.attributes?.chapter;
    if (chNum) chapterNumber = String(chNum);
    const chTitle = metaJson.data?.attributes?.title || '';
    const mangaRel = metaJson.data?.relationships?.find((r) => r.type === 'manga');
    const titles = mangaRel?.attributes?.title || {};
    const ruAlt = mangaRel?.attributes?.altTitles?.find((t) => t.ru)?.ru;
    seriesTitle = ruAlt || titles.ru || titles.en || Object.values(titles)[0] || 'Манхва';
    pageTitle = chTitle ? `${seriesTitle} — Глава ${chapterNumber}: ${chTitle}` : `${seriesTitle} — Глава ${chapterNumber}`;
  }

  const digits = Math.max(3, String(list.length).length);
  const pages = list.map((file, idx) => {
    const imageUrl = `${baseUrl.replace(/\/$/, '')}/${folder}/${hash}/${file}`;
    return {
      id: `md-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
      index: idx,
      url: imageUrl,
      fileName: deriveFileNameFromUrl(imageUrl, idx, digits),
      sourceKind: 'mangadex' as const,
      selected: true,
    };
  });

  return {
    sourceUrl,
    siteType: 'mangadex' as const,
    seriesTitle,
    chapterNumber,
    pageTitle: pageTitle || `${seriesTitle} — Глава ${chapterNumber}`,
    pages,
  };
}

app.post('/api/scrape/parse', async (req: Request, res: Response) => {
  const parsed = ScrapeParseRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Укажите корректную ссылку на страницу главы.' });
    return;
  }

  const { url: rawUrl, useDataSaver } = parsed.data;
  try {
    const safeUrl = await assertSafePublicDestination(rawUrl);

    // Special fast path: MangaDex official public API
    const mangaDexId = parseChapterIdFromMangaDexUrl(safeUrl.toString());
    if (mangaDexId) {
      const result = await fetchMangaDexChapter(mangaDexId, safeUrl.toString(), useDataSaver);
      res.json(result);
      return;
    }

    const { response, finalUrl } = await safeFetchWithRedirects(safeUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': SCRAPE_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: `${safeUrl.origin}/`,
      },
    });

    const contentType = response.headers.get('content-type') || '';

    // If the user pasted a direct image URL
    if (isAllowedImageContentType(contentType)) {
      const fileName = deriveFileNameFromUrl(finalUrl, 0, 3);
      res.json({
        sourceUrl: finalUrl,
        siteType: 'html',
        seriesTitle: 'Манхва',
        chapterNumber: '1',
        pageTitle: fileName,
        pages: [
          {
            id: `direct-1-${Math.random().toString(36).slice(2, 6)}`,
            index: 0,
            url: finalUrl,
            fileName,
            sourceKind: 'img',
            selected: true,
          },
        ],
      });
      return;
    }

    const bodyBuffer = await readResponseBytesWithLimit(response, MAX_HTML_BYTES);
    const html = bodyBuffer.toString('utf8');

    if (detectAntiBotChallenge(html, response.status)) {
      res.status(403).json({
        error:
          'Сайт защищён проверкой Cloudflare / антиботом. Вы можете скопировать ссылки на сканы или исходный HTML страницы и вставить их в режиме «Вручную / HTML».',
      });
      return;
    }

    if (!response.ok) {
      res.status(response.status >= 400 && response.status < 600 ? response.status : 502).json({
        error: `Не удалось открыть страницу (HTTP ${response.status}). Проверьте ссылку или вставьте сканы вручную.`,
      });
      return;
    }

    const pageTitle = extractPageTitleFromHtml(html);
    const meta = inferChapterMetaFromTitleAndUrl(pageTitle, finalUrl);
    const pages = extractImagesFromHtml(html, finalUrl);

    if (pages.length === 0) {
      res.status(422).json({
        error:
          'На странице не найдено изображений сканов. Возможно, сайт подгружает главы через JavaScript — скопируйте ссылки на картинки или HTML-код читалки в режим «Вручную / HTML».',
      });
      return;
    }

    res.json({
      sourceUrl: finalUrl,
      siteType: 'html',
      seriesTitle: meta.seriesTitle,
      chapterNumber: meta.chapterNumber,
      pageTitle: pageTitle || `${meta.seriesTitle} — Глава ${meta.chapterNumber}`,
      pages,
      warning:
        pages.length > 150
          ? 'Найдено очень много изображений — отключите лишние иконки или обложки перед сборкой PDF.'
          : undefined,
    });
  } catch (err) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Не удалось проанализировать страницу.';
    res.status(statusCode).json({ error: message });
  }
});

async function fetchScrapedImageBinary(imageUrl: string, referer?: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const safeImgUrl = await assertSafePublicDestination(imageUrl);
  let safeRefererOrigin = `${safeImgUrl.origin}/`;
  if (referer && referer.trim()) {
    const refCheck = validateExternalHttpUrl(referer);
    if (refCheck.ok) {
      safeRefererOrigin = refCheck.url.toString();
    }
  }

  const { response } = await safeFetchWithRedirects(
    safeImgUrl.toString(),
    {
      method: 'GET',
      headers: {
        'User-Agent': SCRAPE_USER_AGENT,
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
        Referer: safeRefererOrigin,
      },
    },
    18000
  );

  if (!response.ok) {
    throw Object.assign(new Error(`Не удалось скачать скан (HTTP ${response.status}).`), { statusCode: 502 });
  }

  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!isAllowedImageContentType(contentType)) {
    throw Object.assign(new Error(`Сервер вернул не изображение (${contentType || 'неизвестный тип'}).`), {
      statusCode: 415,
    });
  }

  const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES);
  const normalizedMime = contentType === 'image/jpg' ? 'image/jpeg' : contentType;
  return { buffer, mimeType: normalizedMime };
}

app.post('/api/scrape/image', async (req: Request, res: Response) => {
  const parsed = ScrapeImageRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректный адрес изображения.' });
    return;
  }

  try {
    const { buffer, mimeType } = await fetchScrapedImageBinary(parsed.data.url, parsed.data.referer);
    res.json({
      mimeType,
      bytes: buffer.byteLength,
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
    });
  } catch (err) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Ошибка загрузки изображения.';
    res.status(statusCode).json({ error: message });
  }
});

app.get('/api/scrape/image-proxy', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  const rawReferer = typeof req.query.referer === 'string' ? req.query.referer : undefined;
  if (!rawUrl) {
    res.status(400).json({ error: 'Отсутствует параметр url.' });
    return;
  }

  try {
    const { buffer, mimeType } = await fetchScrapedImageBinary(rawUrl, rawReferer);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  } catch (err) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 502;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'Ошибка прокси изображения.' });
  }
});


async function startServer() {
  if (!IS_PROD) {
    // Disable HMR/WebSocket cleanly in middlewareMode before vite.config.ts evaluates
    process.env.DISABLE_HMR = 'true';

    // Serve a zero-WebSocket /@vite/client module so Vite 8 in middlewareMode
    // never attempts to connect to ws://localhost:24678 when HMR is disabled.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`InkShift Studio server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
