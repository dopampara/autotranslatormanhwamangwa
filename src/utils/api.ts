import type {
  BlockType,
  GlossaryEntry,
  ModelId,
  NormalizedBox,
  ReadingDirection,
  SourceLang,
  TargetLang,
  TranslationTone,
} from '../types';

export interface ScannedBlockDTO {
  originalText: string;
  translatedText: string;
  type: BlockType;
  box: NormalizedBox;
  alignment: 'left' | 'center' | 'right';
  estimatedBgHex: string;
  isLightText: boolean;
  notes?: string;
}

export interface ScanTranslateResponse {
  modelUsed: ModelId;
  detectedLanguage: string;
  blocks: ScannedBlockDTO[];
}

export async function scanAndTranslatePage(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sourceLang: SourceLang;
  targetLang: TargetLang;
  modelId: ModelId;
  readingDirection: ReadingDirection;
  tone: TranslationTone;
  glossary: GlossaryEntry[];
  translateSfx?: boolean;
}): Promise<ScanTranslateResponse> {
  const response = await fetch('/api/scan-translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      sourceLang: params.sourceLang,
      targetLang: params.targetLang,
      modelId: params.modelId,
      readingDirection: params.readingDirection,
      tone: params.tone,
      translateSfx: params.translateSfx ?? true,
      glossary: params.glossary.map((g) => ({
        source: g.source,
        target: g.target,
        category: g.category,
        note: g.note,
      })),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<ScanTranslateResponse> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Ошибка сервера (${response.status})`);
  }
  return {
    modelUsed: data.modelUsed || params.modelId,
    detectedLanguage: data.detectedLanguage || params.sourceLang,
    blocks: Array.isArray(data.blocks) ? data.blocks : [],
  };
}

export interface RetranslateResponse {
  modelUsed: ModelId;
  translatedText: string;
  alternatives: string[];
  note: string;
}

export async function retranslateBlock(params: {
  originalText: string;
  currentTranslation: string;
  blockType: BlockType;
  contextLines: string[];
  targetLang: TargetLang;
  modelId: ModelId;
  tone: TranslationTone;
  instruction?: string;
  glossary: GlossaryEntry[];
}): Promise<RetranslateResponse> {
  const response = await fetch('/api/retranslate-block', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      originalText: params.originalText,
      currentTranslation: params.currentTranslation,
      blockType: params.blockType,
      contextLines: params.contextLines,
      targetLang: params.targetLang,
      modelId: params.modelId,
      tone: params.tone,
      instruction: params.instruction || '',
      glossary: params.glossary.map((g) => ({
        source: g.source,
        target: g.target,
        category: g.category,
        note: g.note,
      })),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<RetranslateResponse> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Ошибка сервера (${response.status})`);
  }
  return {
    modelUsed: data.modelUsed || params.modelId,
    translatedText: data.translatedText || params.currentTranslation,
    alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
    note: data.note || '',
  };
}
