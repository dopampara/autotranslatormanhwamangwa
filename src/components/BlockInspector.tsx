import { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  CopyCheck,
  Download,
  Eraser,
  ExternalLink,
  Italic,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLOCK_TYPE_LABELS,
  type BlockType,
  type CleanMode,
  type TextBlock,
} from '../types';
import type { FontLibraryItem } from '../utils/fontUtils';
import type { FontMatchCandidate, MatchFontResponse } from '../utils/fontManager';

interface BlockInspectorProps {
  blocks: TextBlock[];
  selectedBlockId: string | null;
  brushColor: string;
  brushSize: number;
  isBrushActive: boolean;
  retranslatingBlockId: string | null;
  alternatives: string[];
  onSelectBlock: (id: string) => void;
  onAddBlock: () => void;
  onDeleteBlock: (id: string) => void;
  onUpdateBlock: (id: string, patch: Partial<TextBlock>) => void;
  onUpdateBlockStyle: (id: string, patch: Partial<TextBlock['style']>) => void;
  onUpdateBlockClean: (id: string, patch: Partial<TextBlock['clean']>) => void;
  onApplyStyleToAll: (sourceBlockId: string) => void;
  onRetranslateBlock: (id: string, instruction?: string) => void;
  onClearAlternatives: () => void;
  onBrushColorChange: (color: string) => void;
  onBrushSizeChange: (size: number) => void;
  onClearBrushStrokes: () => void;
  brushStrokeCount: number;
  fonts: FontLibraryItem[];
  matchingFontBlockId: string | null;
  fontMatchResult: MatchFontResponse | null;
  onMatchFont: (blockId: string) => void;
  onApplyMatchedFont: (blockId: string, candidate: FontMatchCandidate) => void;
  onClearFontMatches: (blockId: string) => void;
  onDownloadFont: (family: string) => void;
}

export function BlockInspector({
  blocks,
  selectedBlockId,
  brushColor,
  brushSize,
  isBrushActive,
  retranslatingBlockId,
  alternatives,
  onSelectBlock,
  onAddBlock,
  onDeleteBlock,
  onUpdateBlock,
  onUpdateBlockStyle,
  onUpdateBlockClean,
  onApplyStyleToAll,
  onRetranslateBlock,
  onClearAlternatives,
  onBrushColorChange,
  onBrushSizeChange,
  onClearBrushStrokes,
  brushStrokeCount,
  fonts,
  matchingFontBlockId,
  fontMatchResult,
  onMatchFont,
  onApplyMatchedFont,
  onClearFontMatches,
  onDownloadFont,
}: BlockInspectorProps) {
  const [instruction, setInstruction] = useState('');
  const [styleAppliedToast, setStyleAppliedToast] = useState(false);

  const selected = blocks.find((b) => b.id === selectedBlockId) || null;
  const isRetranslating = Boolean(selected && retranslatingBlockId === selected.id);
  const isMatchingFont = Boolean(selected && matchingFontBlockId === selected.id);

  const handleApplyAll = () => {
    if (!selected) return;
    onApplyStyleToAll(selected.id);
    setStyleAppliedToast(true);
    setTimeout(() => setStyleAppliedToast(false), 1800);
  };

  return (
    <aside
      aria-label="Редактор текстовых блоков"
      className="flex h-full w-80 shrink-0 flex-col border-l border-[#262B36] bg-[#161920] xl:w-[340px]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#262B36] px-4 py-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-xs font-semibold text-[#ECEEF2]">Текстовые блоки</h2>
          <span className="font-mono text-[11px] text-[#8E97A8] tabular-nums">{blocks.length}</span>
        </div>
        <button
          type="button"
          onClick={onAddBlock}
          className="inline-flex items-center gap-1 rounded-md border border-[#313847] bg-[#1C2029] px-2.5 py-1 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E85D3F] whitespace-nowrap"
        >
          <Plus className="h-3 w-3 text-[#E85D3F]" aria-hidden="true" />
          Добавить блок
        </button>
      </div>

      {/* Brush tool settings when active */}
      {isBrushActive && (
        <div className="border-b border-[#262B36] bg-[#1B1F28] px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ECEEF2]">
              <Eraser className="h-3.5 w-3.5 text-[#E85D3F]" aria-hidden="true" />
              Кисть очистки
            </span>
            {brushStrokeCount > 0 && (
              <button
                type="button"
                onClick={onClearBrushStrokes}
                className="text-[11px] text-[#8E97A8] hover:text-[#EF4444]"
              >
                Очистить мазки ({brushStrokeCount})
              </button>
            )}
          </div>
          <div className="mt-2.5 flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-[#8E97A8]">
              Цвет
              <input
                type="color"
                value={brushColor}
                onChange={(e) => onBrushColorChange(e.target.value)}
                className="h-6 w-7 cursor-pointer rounded border border-[#323946] bg-transparent"
              />
            </label>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-[11px] text-[#8E97A8]">
              <span className="shrink-0">Размер</span>
              <input
                type="range"
                min={6}
                max={90}
                value={brushSize}
                onChange={(e) => onBrushSizeChange(Number(e.target.value))}
                className="w-full accent-[#E85D3F]"
              />
              <span className="w-6 shrink-0 text-right font-mono text-[11px] text-[#ECEEF2] tabular-nums">
                {brushSize}
              </span>
            </label>
          </div>
        </div>
      )}

      {/* Compact block selector list */}
      <div className="studio-scroll max-h-40 shrink-0 overflow-y-auto border-b border-[#262B36] px-2 py-2">
        {blocks.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-[#8E97A8]">
            Блоков пока нет. Нажмите «Сканировать и перевести» или создайте блок вручную.
          </p>
        ) : (
          <ul className="space-y-1">
            {blocks.map((block) => {
              const active = block.id === selectedBlockId;
              return (
                <li key={block.id}>
                  <button
                    type="button"
                    onClick={() => onSelectBlock(block.id)}
                    className={`flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                      active
                        ? 'bg-[#262C38] text-[#ECEEF2]'
                        : 'text-[#B5BECC] hover:bg-[#1C2029]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold tabular-nums ${
                        active ? 'bg-[#E85D3F] text-white' : 'bg-[#2A303D] text-[#A2ACBD]'
                      }`}
                    >
                      {block.order}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">
                        {block.translatedText || block.originalText || 'Пустой блок'}
                      </div>
                      <div className="text-[10px] text-[#8E97A8]">
                        {BLOCK_TYPE_LABELS[block.type]}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Selected block detail controls */}
      <div className="studio-scroll flex-1 overflow-y-auto">
        {!selected ? (
          <div className="flex h-48 items-center justify-center px-6 text-center text-xs text-[#8E97A8]">
            Выберите текстовый блок на холсте или в списке выше, чтобы отредактировать перевод и верстку.
          </div>
        ) : (
          <div className="divide-y divide-[#262B36]">
            {/* Type & Delete */}
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <select
                aria-label="Тип блока"
                value={selected.type}
                onChange={(e) => onUpdateBlock(selected.id, { type: e.target.value as BlockType })}
                className="flex-1 rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-1.5 text-xs text-[#ECEEF2] focus:border-[#E85D3F] focus:outline-none"
              >
                {Object.entries(BLOCK_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onDeleteBlock(selected.id)}
                aria-label="Удалить выбранный блок"
                className="inline-flex items-center gap-1 rounded-md border border-[#2C3340] px-2.5 py-1.5 text-xs text-[#9DA6B6] transition-colors hover:border-[#EF4444]/60 hover:text-[#EF4444]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Translation & OCR text */}
            <div className="space-y-3 px-4 py-3.5">
              <div>
                <label htmlFor="orig-text" className="block text-[11px] font-medium text-[#8E97A8]">
                  Оригинал (OCR)
                </label>
                <textarea
                  id="orig-text"
                  rows={2}
                  value={selected.originalText}
                  onChange={(e) => onUpdateBlock(selected.id, { originalText: e.target.value })}
                  placeholder="Распознанный текст..."
                  className="mt-1 w-full resize-y rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-1.5 text-xs leading-relaxed text-[#CBD2DF] placeholder-[#566073] focus:border-[#E85D3F] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="trans-text" className="text-[11px] font-medium text-[#ECEEF2]">
                    Перевод
                  </label>
                  <button
                    type="button"
                    disabled={isRetranslating || !selected.originalText.trim()}
                    onClick={() => onRetranslateBlock(selected.id, instruction)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E85D3F] transition-colors hover:text-[#F06D51] disabled:opacity-40 whitespace-nowrap"
                  >
                    {isRetranslating ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    )}
                    Переперевести
                  </button>
                </div>
                <textarea
                  id="trans-text"
                  rows={3}
                  value={selected.translatedText}
                  onChange={(e) => {
                    onUpdateBlock(selected.id, { translatedText: e.target.value });
                    if (alternatives.length > 0) onClearAlternatives();
                  }}
                  placeholder="Готовый текст на русском..."
                  className="mt-1 w-full resize-y rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-2 text-sm leading-snug text-white placeholder-[#566073] focus:border-[#E85D3F] focus:outline-none"
                />

                <input
                  type="text"
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="Пожелание к стилю (например: короче, грубее)…"
                  className="mt-1.5 w-full rounded-md border border-[#262B36] bg-[#12151B] px-2.5 py-1 text-[11px] text-[#CBD2DF] placeholder-[#5B6475] focus:border-[#E85D3F] focus:outline-none"
                />

                {alternatives.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="text-[10px] font-medium text-[#8E97A8]">Варианты перевода:</div>
                    {alternatives.map((alt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          onUpdateBlock(selected.id, { translatedText: alt });
                          onClearAlternatives();
                        }}
                        className="w-full rounded border border-[#2C3340] bg-[#1C2029] px-2 py-1.5 text-left text-[11px] text-[#ECEEF2] transition-colors hover:border-[#E85D3F]"
                      >
                        {alt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Inpainting / Cleaning section */}
            <div className="space-y-2.5 px-4 py-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#ECEEF2]">Очистка фона</h3>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B7C0CE]">
                  <input
                    type="checkbox"
                    checked={selected.clean.enabled}
                    onChange={(e) => onUpdateBlockClean(selected.id, { enabled: e.target.checked })}
                    className="accent-[#E85D3F]"
                  />
                  Включена
                </label>
              </div>

              {selected.clean.enabled && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-[#8E97A8]">
                      Режим
                      <select
                        value={selected.clean.mode}
                        onChange={(e) => onUpdateBlockClean(selected.id, { mode: e.target.value as CleanMode })}
                        className="mt-1 w-full rounded-md border border-[#2C3340] bg-[#0F1115] px-2 py-1 text-xs text-[#ECEEF2]"
                      >
                        <option value="inpaint">Только текст</option>
                        <option value="auto">Автоподбор</option>
                        <option value="solid">Заливка цветом</option>
                        <option value="blur">Размытие</option>
                        <option value="none">Без заливки</option>
                      </select>
                    </label>
                    {selected.clean.mode === 'inpaint' ? (
                      <label className="text-[11px] text-[#8E97A8]">
                        <div className="flex justify-between">
                          <span>Захват</span>
                          <span className="font-mono text-[#CBD2DF] tabular-nums">
                            {Math.round((selected.clean.strength ?? 1) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.65}
                          max={1.55}
                          step={0.05}
                          value={selected.clean.strength ?? 1}
                          onChange={(e) =>
                            onUpdateBlockClean(selected.id, { strength: Number(e.target.value) })
                          }
                          className="mt-2.5 w-full accent-[#E85D3F]"
                        />
                      </label>
                    ) : (
                      <label className="text-[11px] text-[#8E97A8]">
                        Форма
                        <select
                          value={selected.clean.shape}
                          onChange={(e) =>
                            onUpdateBlockClean(selected.id, { shape: e.target.value as 'rect' | 'ellipse' })
                          }
                          className="mt-1 w-full rounded-md border border-[#2C3340] bg-[#0F1115] px-2 py-1 text-xs text-[#ECEEF2]"
                        >
                          <option value="ellipse">Овал (бабл)</option>
                          <option value="rect">Прямоугольник</option>
                        </select>
                      </label>
                    )}
                  </div>

                  {selected.clean.mode === 'inpaint' && (
                    <p className="text-[11px] leading-snug text-[#8E97A8]">
                      Стирает только буквы и обводку, восстанавливая текстуру фона. «Захват» усиливает удаление толстого контура.
                    </p>
                  )}

                  {selected.clean.mode === 'solid' && (
                    <label className="flex items-center justify-between text-[11px] text-[#8E97A8]">
                      <span>Цвет заливки</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[#CBD2DF]">
                          {selected.clean.fillColor.toUpperCase()}
                        </span>
                        <input
                          type="color"
                          value={selected.clean.fillColor}
                          onChange={(e) => onUpdateBlockClean(selected.id, { fillColor: e.target.value })}
                          className="h-6 w-8 cursor-pointer rounded border border-[#2C3340] bg-transparent"
                        />
                      </div>
                    </label>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-[11px] text-[#8E97A8]">
                      <div className="flex justify-between">
                        <span>Отступ</span>
                        <span className="font-mono text-[#CBD2DF] tabular-nums">{selected.clean.padding}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={36}
                        value={selected.clean.padding}
                        onChange={(e) => onUpdateBlockClean(selected.id, { padding: Number(e.target.value) })}
                        className="mt-1 w-full accent-[#E85D3F]"
                      />
                    </label>
                    <label className="text-[11px] text-[#8E97A8]">
                      <div className="flex justify-between">
                        <span>Мягкость</span>
                        <span className="font-mono text-[#CBD2DF] tabular-nums">{selected.clean.feather}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={20}
                        value={selected.clean.feather}
                        onChange={(e) => onUpdateBlockClean(selected.id, { feather: Number(e.target.value) })}
                        className="mt-1 w-full accent-[#E85D3F]"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>

            {/* Typography / Typesetting section */}
            <div className="space-y-3 px-4 py-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#ECEEF2]">Типографика</h3>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B7C0CE]">
                  <input
                    type="checkbox"
                    checked={Boolean(selected.autoFit)}
                    onChange={(e) => onUpdateBlock(selected.id, { autoFit: e.target.checked })}
                    className="accent-[#E85D3F]"
                  />
                  Авторазмер
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="block-font-select" className="text-[11px] text-[#8E97A8]">
                    Шрифт
                  </label>
                  <button
                    type="button"
                    disabled={isMatchingFont}
                    onClick={() => onMatchFont(selected.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E85D3F] transition-colors hover:text-[#F06D51] disabled:opacity-45 whitespace-nowrap"
                  >
                    {isMatchingFont ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isMatchingFont ? 'Поиск шрифта…' : 'Подобрать шрифт (AI)'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    id="block-font-select"
                    value={selected.style.fontFamily}
                    onChange={(e) => onUpdateBlockStyle(selected.id, { fontFamily: e.target.value })}
                    className="min-w-0 flex-1 rounded-md border border-[#2C3340] bg-[#0F1115] px-2.5 py-1.5 text-xs text-[#ECEEF2] focus:border-[#E85D3F] focus:outline-none"
                  >
                    {fonts.map((font) => (
                      <option key={font.family} value={font.family}>
                        {font.source === 'ai'
                          ? `${font.family} (AI)`
                          : font.source === 'manual'
                            ? `${font.family} (Google)`
                            : font.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onDownloadFont(selected.style.fontFamily)}
                    title={`Скачать ${selected.style.fontFamily} (.ttf)`}
                    aria-label={`Скачать шрифт ${selected.style.fontFamily} в формате TTF`}
                    className="shrink-0 rounded-md border border-[#2C3340] bg-[#0F1115] p-1.5 text-[#9BA4B5] transition-colors hover:border-[#E85D3F] hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {fontMatchResult && (
                  <div className="space-y-2 rounded-md border border-[#2C3340] bg-[#12151B] p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[10px] font-semibold text-[#ECEEF2]">
                        Похожие шрифты из Google Fonts
                      </span>
                      <button
                        type="button"
                        onClick={() => onClearFontMatches(selected.id)}
                        aria-label="Скрыть подбор шрифтов"
                        className="rounded p-0.5 text-[#8E97A8] hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    {fontMatchResult.visualAnalysis && (
                      <p className="text-[11px] leading-snug text-[#8E97A8]">
                        {fontMatchResult.visualAnalysis}
                      </p>
                    )}
                    <div className="space-y-1.5">
                      {fontMatchResult.matches.map((cand) => {
                        const isActive =
                          selected.style.fontFamily.toLowerCase() === cand.family.toLowerCase();
                        return (
                          <div
                            key={cand.family}
                            className={`flex items-start justify-between gap-2 rounded border px-2 py-1.5 transition-colors ${
                              isActive
                                ? 'border-[#E85D3F] bg-[#E85D3F]/10'
                                : 'border-[#262B36] bg-[#161920] hover:border-[#3D4657]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onApplyMatchedFont(selected.id, cand)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div
                                className="truncate text-sm font-semibold text-white"
                                style={{ fontFamily: `"${cand.family}", "Montserrat", sans-serif` }}
                              >
                                {cand.family}
                              </div>
                              <div className="mt-0.5 text-[10px] leading-tight text-[#8E97A8]">
                                {cand.reason}
                              </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-1 pt-0.5">
                              <button
                                type="button"
                                onClick={() => onDownloadFont(cand.family)}
                                aria-label={`Скачать ${cand.family}.ttf`}
                                title="Скачать .ttf"
                                className="rounded p-1 text-[#8E97A8] hover:bg-white/10 hover:text-white"
                              >
                                <Download className="h-3 w-3" />
                              </button>
                              <a
                                href={cand.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Открыть ${cand.family} на Google Fonts`}
                                title="Открыть в Google Fonts"
                                className="rounded p-1 text-[#8E97A8] hover:bg-white/10 hover:text-white"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {fontMatchResult.sources.length > 0 && (
                      <div className="flex flex-wrap gap-x-2 gap-y-1 border-t border-[#262B36] pt-1.5 text-[10px] text-[#7D8799]">
                        <span>Источники:</span>
                        {fontMatchResult.sources.slice(0, 3).map((s, idx) => (
                          <a
                            key={s.url}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline decoration-[#3A4354] underline-offset-2 hover:text-[#CBD2DF]"
                          >
                            {s.title ? s.title.slice(0, 20) : `ссылка ${idx + 1}`}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="text-[11px] text-[#8E97A8]">
                  <div className="flex justify-between">
                    <span>Кегль</span>
                    <span className="font-mono text-[#CBD2DF] tabular-nums">{selected.style.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={72}
                    disabled={Boolean(selected.autoFit)}
                    value={selected.style.fontSize}
                    onChange={(e) => onUpdateBlockStyle(selected.id, { fontSize: Number(e.target.value) })}
                    className="mt-1 w-full accent-[#E85D3F] disabled:opacity-40"
                  />
                </label>
                <label className="text-[11px] text-[#8E97A8]">
                  <div className="flex justify-between">
                    <span>Интервал</span>
                    <span className="font-mono text-[#CBD2DF] tabular-nums">{selected.style.lineHeight.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.9}
                    max={1.8}
                    step={0.05}
                    value={selected.style.lineHeight}
                    onChange={(e) => onUpdateBlockStyle(selected.id, { lineHeight: Number(e.target.value) })}
                    className="mt-1 w-full accent-[#E85D3F]"
                  />
                </label>
              </div>

              {/* Formatting buttons */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex rounded-md border border-[#2C3340] bg-[#0F1115] p-0.5">
                  {(
                    [
                      ['left', AlignLeft, 'По левому краю'],
                      ['center', AlignCenter, 'По центру'],
                      ['right', AlignRight, 'По правому краю'],
                    ] as const
                  ).map(([align, Icon, label]) => (
                    <button
                      key={align}
                      type="button"
                      aria-label={label}
                      onClick={() => onUpdateBlockStyle(selected.id, { align })}
                      className={`rounded p-1.5 transition-colors ${
                        selected.style.align === align
                          ? 'bg-[#28303E] text-white'
                          : 'text-[#8E97A8] hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>

                <div className="flex rounded-md border border-[#2C3340] bg-[#0F1115] p-0.5">
                  <button
                    type="button"
                    aria-label="Жирный"
                    onClick={() => onUpdateBlockStyle(selected.id, { bold: !selected.style.bold })}
                    className={`rounded p-1.5 transition-colors ${
                      selected.style.bold ? 'bg-[#28303E] text-white' : 'text-[#8E97A8] hover:text-white'
                    }`}
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Курсив"
                    onClick={() => onUpdateBlockStyle(selected.id, { italic: !selected.style.italic })}
                    className={`rounded p-1.5 transition-colors ${
                      selected.style.italic ? 'bg-[#28303E] text-white' : 'text-[#8E97A8] hover:text-white'
                    }`}
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Заглавные буквы"
                    onClick={() => onUpdateBlockStyle(selected.id, { uppercase: !selected.style.uppercase })}
                    className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                      selected.style.uppercase ? 'bg-[#28303E] text-white' : 'text-[#8E97A8] hover:text-white'
                    }`}
                  >
                    АА
                  </button>
                </div>

                <input
                  type="color"
                  aria-label="Цвет текста"
                  value={selected.style.color}
                  onChange={(e) => onUpdateBlockStyle(selected.id, { color: e.target.value })}
                  className="h-8 w-9 cursor-pointer rounded border border-[#2C3340] bg-transparent"
                />
              </div>

              {/* Stroke / Outline & Rotation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B7C0CE]">
                    <input
                      type="checkbox"
                      checked={selected.style.strokeEnabled}
                      onChange={(e) => onUpdateBlockStyle(selected.id, { strokeEnabled: e.target.checked })}
                      className="accent-[#E85D3F]"
                    />
                    Обводка текста
                  </label>
                  {selected.style.strokeEnabled && (
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={1}
                        max={8}
                        value={selected.style.strokeWidth}
                        onChange={(e) =>
                          onUpdateBlockStyle(selected.id, { strokeWidth: Number(e.target.value) })
                        }
                        className="w-16 accent-[#E85D3F]"
                      />
                      <input
                        type="color"
                        aria-label="Цвет обводки"
                        value={selected.style.strokeColor}
                        onChange={(e) => onUpdateBlockStyle(selected.id, { strokeColor: e.target.value })}
                        className="h-6 w-7 cursor-pointer rounded border border-[#2C3340] bg-transparent"
                      />
                    </div>
                  )}
                </div>

                <label className="block text-[11px] text-[#8E97A8]">
                  <div className="flex justify-between">
                    <span>Поворот</span>
                    <span className="font-mono text-[#CBD2DF] tabular-nums">{selected.style.rotation}°</span>
                  </div>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    value={selected.style.rotation}
                    onChange={(e) => onUpdateBlockStyle(selected.id, { rotation: Number(e.target.value) })}
                    className="mt-1 w-full accent-[#E85D3F]"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={handleApplyAll}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#313847] bg-[#1C2029] px-3 py-2 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#E85D3F]"
              >
                <CopyCheck className="h-3.5 w-3.5 text-[#E85D3F]" aria-hidden="true" />
                {styleAppliedToast ? 'Стиль применен ко всей странице' : 'Применить шрифт ко всем блокам'}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
