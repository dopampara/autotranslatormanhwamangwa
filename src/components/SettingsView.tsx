import { useState } from 'react';
import {
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  MODEL_PRESETS,
  type ChapterMeta,
  type ModelId,
  type ReadingDirection,
  type SourceLang,
  type TargetLang,
  type TranslationTone,
} from '../types';
import {
  formatFilenameFromTemplate,
  type AppSettings,
  type FontLibraryItem,
} from '../utils/fontUtils';
import { triggerFontFileDownload } from '../utils/fontManager';

interface SettingsViewProps {
  settings: AppSettings;
  meta: ChapterMeta;
  fonts: FontLibraryItem[];
  hasServerApiKey: boolean | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateMeta: (patch: Partial<ChapterMeta>) => void;
  onAddFontManual: (family: string) => Promise<{ family: string; hasCyrillic: boolean }>;
  onDeleteFont: (family: string) => void;
  onResetSettings: () => void;
}

const CATEGORY_LABELS: Record<FontLibraryItem['category'], string> = {
  comic: 'Комикс',
  sans: 'Без засечек',
  serif: 'С засечками',
  handwriting: 'Рукописный',
  display: 'Акцидентный',
};

const SOURCE_LABELS: Record<FontLibraryItem['source'], string> = {
  builtin: 'Встроенный',
  ai: 'Подобран AI',
  manual: 'Google Fonts',
};

export function SettingsView({
  settings,
  meta,
  fonts,
  hasServerApiKey,
  onUpdateSettings,
  onUpdateMeta,
  onAddFontManual,
  onDeleteFont,
  onResetSettings,
}: SettingsViewProps) {
  const [fontInput, setFontInput] = useState('');
  const [addingFont, setAddingFont] = useState(false);
  const [fontFeedback, setFontFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(null);
  const [resetToast, setResetToast] = useState(false);

  const handleAddFont = async (e: React.FormEvent) => {
    e.preventDefault();
    const family = fontInput.trim();
    if (!family || addingFont) return;

    setAddingFont(true);
    setFontFeedback(null);
    try {
      const added = await onAddFontManual(family);
      setFontInput('');
      setFontFeedback({
        kind: 'success',
        message: added.hasCyrillic
          ? `Шрифт «${added.family}» загружен и добавлен в библиотеку (кириллица поддерживается).`
          : `Шрифт «${added.family}» добавлен, но в нем нет полного набора кириллицы.`,
      });
    } catch (err) {
      setFontFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Не удалось загрузить шрифт.',
      });
    } finally {
      setAddingFont(false);
    }
  };

  const handleReset = () => {
    onResetSettings();
    setResetToast(true);
    setTimeout(() => setResetToast(false), 2000);
  };

  const previewFilename = formatFilenameFromTemplate(
    settings.filenameTemplate,
    meta.seriesTitle,
    meta.chapterNumber
  );

  return (
    <div className="studio-scroll flex-1 overflow-y-auto bg-[#0F1115]">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262B36] pb-5">
          <div>
            <h1 className="text-xl font-bold text-white">Настройки студии</h1>
            <p className="mt-1 text-sm text-[#8E97A8]">
              Параметры нейросетей, библиотека загружаемых шрифтов, верстка по умолчанию и экспорт.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#313847] bg-[#161920] px-3 py-1.5 text-xs font-medium text-[#CBD2DF] transition-colors hover:border-[#E85D3F] hover:text-white whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {resetToast ? 'Настройки сброшены' : 'Сбросить настройки'}
          </button>
        </div>

        <div className="divide-y divide-[#262B36]">
          {/* Section 1: Neural & Translation */}
          <section aria-labelledby="settings-neural-heading" className="py-7 space-y-5">
            <div>
              <h2 id="settings-neural-heading" className="text-sm font-semibold text-white">
                Нейросети и перевод
              </h2>
              <p className="mt-1 text-xs text-[#8E97A8]">
                Конфигурация моделей OCR/перевода и автоматического подбора похожих шрифтов через веб-поиск.
              </p>
            </div>

            {/* Read-only Gemini API key notice (NO input field allowed by platform security policy) */}
            <div className="flex items-start gap-3 rounded-lg border border-[#2C3340] bg-[#161920] p-4">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[#E85D3F]" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    Ключ Gemini API (серверное хранилище)
                  </span>
                  <span className="text-[11px] font-medium text-[#9BA4B5]">
                    {hasServerApiKey === null
                      ? 'Проверка…'
                      : hasServerApiKey
                        ? 'Обнаружен в окружении сервера'
                        : 'Не задан в секретах'}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-[#8E97A8]">
                  Из соображений безопасности ключ <code className="rounded bg-[#0F1115] px-1 py-0.5 font-mono text-[11px] text-[#CBD2DF]">GEMINI_API_KEY</code> не вводится внутри интерфейса приложения.
                  Чтобы указать или обновить его, откройте панель <strong className="font-medium text-[#ECEEF2]">Settings → Secrets</strong> в среде разработки и перезапустите сервер.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-xs text-[#9BA4B5]">
                Модель по умолчанию
                <select
                  value={meta.activeModel}
                  onChange={(e) => onUpdateMeta({ activeModel: e.target.value as ModelId })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  {MODEL_PRESETS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.shortName} ({m.speedLabel})
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Исходный язык
                <select
                  value={meta.sourceLang}
                  onChange={(e) => onUpdateMeta({ sourceLang: e.target.value as SourceLang })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="auto">Авто (KR / JA / EN / ZH)</option>
                  <option value="ko">Корейский (манхва)</option>
                  <option value="ja">Японский (манга)</option>
                  <option value="en">Английский</option>
                  <option value="zh">Китайский (маньхуа)</option>
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Язык перевода
                <select
                  value={meta.targetLang}
                  onChange={(e) => onUpdateMeta({ targetLang: e.target.value as TargetLang })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                  <option value="uk">Українська</option>
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Тональность
                <select
                  value={meta.tone}
                  onChange={(e) => onUpdateMeta({ tone: e.target.value as TranslationTone })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="natural">Естественный</option>
                  <option value="colloquial">Разговорный</option>
                  <option value="dramatic">Драматичный</option>
                  <option value="formal">Литературный</option>
                </select>
              </label>
            </div>

            <div className="space-y-3 pt-1">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={settings.autoMatchFontsOnScan}
                  onChange={(e) => onUpdateSettings({ autoMatchFontsOnScan: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#E85D3F]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-[#ECEEF2]">
                    Автоматически подбирать похожие шрифты после сканирования страницы
                  </span>
                  <span className="block text-[11px] text-[#8E97A8]">
                    После OCR нейросеть ищет в Google Fonts похожий шрифт с кириллицей, скачивает и применяет к ключевым блокам.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={settings.useGlossaryOnTranslate}
                  onChange={(e) => onUpdateSettings({ useGlossaryOnTranslate: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#E85D3F]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-[#ECEEF2]">
                    Учитывать глоссарий при переводе
                  </span>
                  <span className="block text-[11px] text-[#8E97A8]">
                    Передает список имен и терминов в каждый запрос сканирования и переперевода.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={settings.translateSfxByDefault}
                  onChange={(e) => onUpdateSettings({ translateSfxByDefault: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#E85D3F]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-[#ECEEF2]">
                    Переводить звуковые эффекты (SFX) по умолчанию
                  </span>
                  <span className="block text-[11px] text-[#8E97A8]">
                    Если выключено, при сканировании страниц звуки на фоне пропускаются и остаются в оригинале.
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* Section 2: Font Library */}
          <section aria-labelledby="settings-fonts-heading" className="py-7 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 id="settings-fonts-heading" className="text-sm font-semibold text-white">
                  Библиотека шрифтов (Google Fonts + AI)
                </h2>
                <p className="mt-1 text-xs text-[#8E97A8]">
                  Загруженные шрифты сразу доступны в редакторе, на холсте, в PDF/CBZ-экспорте и для скачивания в .ttf.
                </p>
              </div>
              <span className="font-mono text-xs text-[#8E97A8] tabular-nums">
                {fonts.length} {fonts.length === 1 ? 'шрифт' : fonts.length >= 2 && fonts.length <= 4 ? 'шрифта' : 'шрифтов'}
              </span>
            </div>

            <form onSubmit={handleAddFont} className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                aria-label="Название шрифта Google Fonts"
                value={fontInput}
                onChange={(e) => setFontInput(e.target.value)}
                placeholder="Название в Google Fonts (например: Neucha, Russo One, Amatic SC, Oswald)"
                className="flex-1 rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 text-xs text-white placeholder-[#606A7C] focus:border-[#E85D3F] focus:outline-none"
              />
              <button
                type="submit"
                disabled={addingFont || !fontInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#E85D3F] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#F06D51] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                {addingFont ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Скачать и добавить
              </button>
            </form>

            {fontFeedback && (
              <div
                role={fontFeedback.kind === 'error' ? 'alert' : 'status'}
                className={`rounded-md border px-3 py-2 text-xs ${
                  fontFeedback.kind === 'error'
                    ? 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FCA5A5]'
                    : 'border-[#22C55E]/35 bg-[#22C55E]/10 text-[#86EFAC]'
                }`}
              >
                {fontFeedback.message}
              </div>
            )}

            <div className="divide-y divide-[#262B36] rounded-lg border border-[#262B36] bg-[#161920]">
              {[...fonts]
                .sort((a, b) => {
                  const aCustom = a.source !== 'builtin' ? 1 : 0;
                  const bCustom = b.source !== 'builtin' ? 1 : 0;
                  if (aCustom !== bCustom) return bCustom - aCustom;
                  return (b.addedAt || 0) - (a.addedAt || 0);
                })
                .map((font) => (
                <div
                  key={font.family}
                  className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <span className="text-xs font-semibold text-white">{font.family}</span>
                      <span className="text-[11px] text-[#8E97A8]">
                        {CATEGORY_LABELS[font.category]} · {SOURCE_LABELS[font.source]}
                      </span>
                      {!font.hasCyrillic && (
                        <span className="text-[11px] text-[#F59E0B]">Без полной кириллицы</span>
                      )}
                    </div>
                    <div
                      className="truncate text-base text-[#DCE1EA]"
                      style={{ fontFamily: `"${font.family}", "Montserrat", sans-serif` }}
                    >
                      Привет, охотник! Грохот портала — 0123
                    </div>
                    {font.reason && (
                      <p className="text-[11px] text-[#8E97A8]">{font.reason}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {font.sourceUrl && (
                      <a
                        href={font.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Открыть ${font.family} в Google Fonts`}
                        title="Открыть в Google Fonts"
                        className="rounded-md border border-[#2C3340] p-1.5 text-[#9BA4B5] transition-colors hover:border-[#414B5E] hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => triggerFontFileDownload(font.family)}
                      aria-label={`Скачать ${font.family} в формате TTF`}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2C3340] bg-[#12151B] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD2DF] transition-colors hover:border-[#E85D3F] hover:text-white whitespace-nowrap"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      .ttf
                    </button>
                    {font.source !== 'builtin' && (
                      <button
                        type="button"
                        onClick={() => onDeleteFont(font.family)}
                        aria-label={`Удалить шрифт ${font.family}`}
                        className="rounded-md border border-[#2C3340] p-1.5 text-[#9BA4B5] transition-colors hover:border-[#EF4444]/60 hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 3: Cleaning & Typography defaults */}
          <section aria-labelledby="settings-type-heading" className="py-7 space-y-5">
            <div>
              <h2 id="settings-type-heading" className="text-sm font-semibold text-white">
                Очистка и типографика по умолчанию
              </h2>
              <p className="mt-1 text-xs text-[#8E97A8]">
                Применяются ко всем новым текстовым блокам и свежим результатам автосканирования.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="text-xs text-[#9BA4B5]">
                Режим очистки фона
                <select
                  value={settings.defaultCleanMode}
                  onChange={(e) =>
                    onUpdateSettings({
                      defaultCleanMode: e.target.value as AppSettings['defaultCleanMode'],
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="inpaint">Только текст (инпейнтинг)</option>
                  <option value="auto">Автоподбор цвета</option>
                  <option value="solid">Заливка цветом</option>
                  <option value="blur">Размытие</option>
                  <option value="none">Без заливки</option>
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                <div className="flex justify-between">
                  <span>Отступ очистки</span>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {settings.defaultCleanPadding}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={30}
                  value={settings.defaultCleanPadding}
                  onChange={(e) => onUpdateSettings({ defaultCleanPadding: Number(e.target.value) })}
                  className="mt-3 w-full accent-[#E85D3F]"
                />
              </label>

              <label className="text-xs text-[#9BA4B5]">
                <div className="flex justify-between">
                  <span>Мягкость края</span>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {settings.defaultCleanFeather}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={16}
                  value={settings.defaultCleanFeather}
                  onChange={(e) => onUpdateSettings({ defaultCleanFeather: Number(e.target.value) })}
                  className="mt-3 w-full accent-[#E85D3F]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="text-xs text-[#9BA4B5]">
                Шрифт для диалогов
                <select
                  value={settings.defaultDialogueFont}
                  onChange={(e) => onUpdateSettings({ defaultDialogueFont: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  {fonts.map((f) => (
                    <option key={f.family} value={f.family}>
                      {f.family}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Шрифт для авторского текста
                <select
                  value={settings.defaultNarrationFont}
                  onChange={(e) => onUpdateSettings({ defaultNarrationFont: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  {fonts.map((f) => (
                    <option key={f.family} value={f.family}>
                      {f.family}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Шрифт для звуков (SFX)
                <select
                  value={settings.defaultSfxFont}
                  onChange={(e) => onUpdateSettings({ defaultSfxFont: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  {fonts.map((f) => (
                    <option key={f.family} value={f.family}>
                      {f.family}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#ECEEF2]">
                <input
                  type="checkbox"
                  checked={settings.defaultAutoFit}
                  onChange={(e) => onUpdateSettings({ defaultAutoFit: e.target.checked })}
                  className="h-4 w-4 accent-[#E85D3F]"
                />
                Автоподбор размера шрифта
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#ECEEF2]">
                <input
                  type="checkbox"
                  checked={settings.defaultUppercase}
                  onChange={(e) => onUpdateSettings({ defaultUppercase: e.target.checked })}
                  className="h-4 w-4 accent-[#E85D3F]"
                />
                Прописные буквы (КАПС)
              </label>

              <label className="text-xs text-[#9BA4B5]">
                <div className="flex justify-between">
                  <span>Межстрочный интервал</span>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {settings.defaultLineHeight.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.95}
                  max={1.65}
                  step={0.05}
                  value={settings.defaultLineHeight}
                  onChange={(e) => onUpdateSettings({ defaultLineHeight: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[#E85D3F]"
                />
              </label>
            </div>
          </section>

          {/* Section 4: Export & Workspace */}
          <section aria-labelledby="settings-export-heading" className="py-7 space-y-5">
            <div>
              <h2 id="settings-export-heading" className="text-sm font-semibold text-white">
                Экспорт и рабочее пространство
              </h2>
              <p className="mt-1 text-xs text-[#8E97A8]">
                Формат по умолчанию, шаблон имен файлов и отображение холста.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="text-xs text-[#9BA4B5]">
                Формат экспорта по умолчанию
                <select
                  value={settings.defaultExportFormat}
                  onChange={(e) =>
                    onUpdateSettings({
                      defaultExportFormat: e.target.value as AppSettings['defaultExportFormat'],
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="pdf">PDF-глава</option>
                  <option value="cbz">CBZ-архив</option>
                  <option value="png-zip">Все страницы PNG (ZIP)</option>
                  <option value="png-current">Текущая страница (PNG)</option>
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Страницы PDF
                <select
                  value={settings.defaultPdfPageSize}
                  onChange={(e) =>
                    onUpdateSettings({
                      defaultPdfPageSize: e.target.value as AppSettings['defaultPdfPageSize'],
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="original">По оригиналу (манхва)</option>
                  <option value="a4">Формат A4</option>
                </select>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                <div className="flex justify-between">
                  <span>Качество JPEG в PDF</span>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {Math.round(settings.defaultPdfQuality * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.65}
                  max={0.96}
                  step={0.01}
                  value={settings.defaultPdfQuality}
                  onChange={(e) => onUpdateSettings({ defaultPdfQuality: Number(e.target.value) })}
                  className="mt-3 w-full accent-[#E85D3F]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="text-xs text-[#9BA4B5]">
                Шаблон имени файла
                <input
                  type="text"
                  value={settings.filenameTemplate}
                  onChange={(e) => onUpdateSettings({ filenameTemplate: e.target.value })}
                  placeholder="{series}_ch{chapter}"
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 font-mono text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                />
                <span className="mt-1 block text-[11px] text-[#7A8496]">
                  Переменные: <code className="font-mono">{'{series}'}</code>, <code className="font-mono">{'{chapter}'}</code> · Пример: <span className="font-mono text-[#CBD2DF]">{previewFilename}.pdf</span>
                </span>
              </label>

              <label className="text-xs text-[#9BA4B5]">
                Направление чтения
                <select
                  value={meta.readingDirection}
                  onChange={(e) =>
                    onUpdateMeta({ readingDirection: e.target.value as ReadingDirection })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#2C3340] bg-[#161920] px-2.5 py-2 text-xs text-white focus:border-[#E85D3F] focus:outline-none"
                >
                  <option value="ltr">Слева направо (манхва / вебтун)</option>
                  <option value="rtl">Справа налево (манга)</option>
                </select>
              </label>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#ECEEF2]">
              <input
                type="checkbox"
                checked={settings.showCanvasGrid}
                onChange={(e) => onUpdateSettings({ showCanvasGrid: e.target.checked })}
                className="h-4 w-4 accent-[#E85D3F]"
              />
              Показывать точечную сетку на фоне холста
            </label>
          </section>
        </div>
      </div>
    </div>
  );
}
