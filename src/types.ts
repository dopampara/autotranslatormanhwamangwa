export type BlockType = 'speech' | 'thought' | 'narration' | 'sfx' | 'sign';

export type CleanMode = 'inpaint' | 'auto' | 'solid' | 'blur' | 'none';

export type TextAlign = 'left' | 'center' | 'right';

export type ReadingDirection = 'ltr' | 'rtl';

export type ViewMode = 'original' | 'cleaned' | 'translated' | 'compare';

export type EditorTool = 'select' | 'add-box' | 'brush' | 'eyedropper' | 'hand' | 'zoom';

export type SourceLang = 'auto' | 'ko' | 'ja' | 'en' | 'zh';

export type TargetLang = 'ru' | 'en' | 'uk';

export type TranslationTone = 'natural' | 'colloquial' | 'dramatic' | 'formal';

export type PageStatus = 'pending' | 'processing' | 'review' | 'done' | 'error';

export type GlossaryCategory = 'character' | 'skill' | 'location' | 'term' | 'honorific';

export type ModelId = 'gemini-helium' | 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen';

export interface ModelPreset {
  id: ModelId;
  name: string;
  shortName: string;
  description: string;
  speedLabel: string;
  bestFor: string;
}

export interface NormalizedBox {
  ymin: number; // 0..1000
  xmin: number; // 0..1000
  ymax: number; // 0..1000
  xmax: number; // 0..1000
}

export interface TextBlockStyle {
  fontFamily: string;
  fontSize: number; // px relative to natural image width scaled around 900px base
  lineHeight: number; // multiplier e.g. 1.2
  letterSpacing: number; // px
  align: TextAlign;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  color: string;
  strokeEnabled: boolean;
  strokeColor: string;
  strokeWidth: number;
  rotation: number; // degrees -45..45
}

export interface TextBlockClean {
  enabled: boolean;
  mode: CleanMode;
  fillColor: string;
  padding: number; // px
  borderRadius: number; // px
  feather: number; // px
  shape: 'rect' | 'ellipse';
  strength?: number; // 0.6..1.6 multiplier for text-only inpainting mask sensitivity
}

export interface TextBlock {
  id: string;
  order: number;
  type: BlockType;
  box: NormalizedBox;
  originalText: string;
  translatedText: string;
  notes?: string;
  style: TextBlockStyle;
  clean: TextBlockClean;
  autoFit?: boolean;
}

export interface BrushPoint {
  x: number; // 0..1000 normalized
  y: number; // 0..1000 normalized
}

export interface BrushStroke {
  id: string;
  color: string;
  size: number; // px in normalized 1000-unit width space
  feather: number; // 0..1
  points: BrushPoint[];
}

export interface DemoBubbleOverlay {
  box: NormalizedBox;
  text: string;
  shape: 'ellipse' | 'rect' | 'burst' | 'sfx';
  tail?: { x: number; y: number }; // 0..1000
  bgColor: string;
  borderColor: string;
  textColor: string;
  fontSize: number;
  fontFamily: string;
  isVertical?: boolean;
  rotation?: number;
}

export interface ChapterPage {
  id: string;
  index: number;
  fileName: string;
  /** Raw source image URL or data URL (before cleaning/typesetting) */
  imageUrl: string;
  /** Clean background plate URL (used for demo pages where raw bubbles are composited dynamically) */
  cleanPlateUrl?: string;
  /** Optional demo bubble overlays drawn onto cleanPlateUrl to build an authentic raw source scan */
  demoRawBubbles?: DemoBubbleOverlay[];
  width: number;
  height: number;
  status: PageStatus;
  statusMessage?: string;
  blocks: TextBlock[];
  brushStrokes: BrushStroke[];
  lastModelUsed?: ModelId;
  sourceLangDetected?: string;
  updatedAt: number;
}

export interface GlossaryEntry {
  id: string;
  source: string;
  target: string;
  category: GlossaryCategory;
  note?: string;
}

export interface ChapterMeta {
  seriesTitle: string;
  chapterNumber: string;
  chapterTitle: string;
  readingDirection: ReadingDirection;
  sourceLang: SourceLang;
  targetLang: TargetLang;
  tone: TranslationTone;
  activeModel: ModelId;
}

export interface ProjectData {
  version: number;
  meta: ChapterMeta;
  pages: ChapterPage[];
  glossary: GlossaryEntry[];
  savedAt: number;
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'gemini-helium',
    name: 'Gemini Helium — Сбалансированная',
    shortName: 'Gemini Helium',
    description: 'Точный OCR для пузырей и фоновых надписей, естественный русский перевод.',
    speedLabel: 'Быстро',
    bestFor: 'Манхва и манга (по умолчанию)',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite — Скоростная',
    shortName: 'Flash Lite',
    description: 'Молниеносное распознавание черновиков и пакетная обработка длинных глав.',
    speedLabel: 'Очень быстро',
    bestFor: 'Черновой перевод и пакетный скан',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen — Литературная',
    shortName: 'Hydrogen',
    description: 'Глубокий контекст, адаптация идиом, точное соблюдение характеров и глоссария.',
    speedLabel: 'Глубоко',
    bestFor: 'Сложные диалоги и финал',
  },
];

export const COMIC_FONTS = [
  { id: 'Montserrat', label: 'Montserrat (Комикс / Классика)', css: '"Montserrat", sans-serif' },
  { id: 'Comfortaa', label: 'Comfortaa (Мягкий / Диалоги)', css: '"Comfortaa", sans-serif' },
  { id: 'Roboto Condensed', label: 'Roboto Condensed (Узкий / Баблы)', css: '"Roboto Condensed", sans-serif' },
  { id: 'Bad Script', label: 'Bad Script (Рукописный / Мысли)', css: '"Bad Script", cursive' },
  { id: 'Caveat', label: 'Caveat (Живой / Звуки и заметки)', css: '"Caveat", cursive' },
];

export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  speech: 'Речь',
  thought: 'Мысли',
  narration: 'Авторский текст',
  sfx: 'Звук (SFX)',
  sign: 'Вывеска / Надпись',
};

export const GLOSSARY_CATEGORY_LABELS: Record<GlossaryCategory, string> = {
  character: 'Персонаж',
  skill: 'Навык',
  location: 'Локация',
  term: 'Термин',
  honorific: 'Обращение',
};
