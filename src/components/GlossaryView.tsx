import { useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import {
  GLOSSARY_CATEGORY_LABELS,
  type GlossaryCategory,
  type GlossaryEntry,
} from '../types';

interface GlossaryViewProps {
  entries: GlossaryEntry[];
  onAdd: (entry: Omit<GlossaryEntry, 'id'>) => void;
  onDelete: (id: string) => void;
}

export function GlossaryView({ entries, onAdd, onDelete }: GlossaryViewProps) {
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [category, setCategory] = useState<GlossaryCategory>('character');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<GlossaryCategory | 'all'>('all');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!source.trim() || !target.trim()) return;
    onAdd({
      source: source.trim(),
      target: target.trim(),
      category,
      note: note.trim() || undefined,
    });
    setSource('');
    setTarget('');
    setNote('');
  };

  const filtered = entries.filter((entry) => {
    if (filterCat !== 'all' && entry.category !== filterCat) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      entry.source.toLowerCase().includes(q) ||
      entry.target.toLowerCase().includes(q) ||
      (entry.note || '').toLowerCase().includes(q)
    );
  });

  return (
    <main className="studio-scroll flex-1 overflow-y-auto bg-[#0F1115] px-6 py-8 md:px-12">
      <div className="mx-auto max-w-4xl">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262B36] pb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Глоссарий проекта</h1>
            <p className="mt-1 text-sm text-[#8E97A8]">
              Все термины автоматически передаются нейросетям при сканировании и перепереводе реплик, чтобы имена и навыки не менялись от главы к главе.
            </p>
          </div>
          <span className="font-mono text-xs text-[#8E97A8] tabular-nums">
            {entries.length}{' '}
            {(() => {
              const mod10 = entries.length % 10;
              const mod100 = entries.length % 100;
              if (mod10 === 1 && mod100 !== 11) return 'запись';
              if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'записи';
              return 'записей';
            })()}
          </span>
        </div>

        {/* Add term form */}
        <form
          onSubmit={handleSubmit}
          className="mt-6 grid grid-cols-1 gap-3 border-b border-[#262B36] pb-6 md:grid-cols-[1fr_1fr_150px_1fr_auto]"
        >
          <input
            type="text"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Оригинал (강진우)"
            aria-label="Термин в оригинале"
            required
            className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 text-sm text-white placeholder-[#5E6778] focus:border-[#E85D3F] focus:outline-none"
          />
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="Перевод (Кан Джину)"
            aria-label="Перевод термина"
            required
            className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 text-sm text-white placeholder-[#5E6778] focus:border-[#E85D3F] focus:outline-none"
          />
          <select
            aria-label="Категория термина"
            value={category}
            onChange={(e) => setCategory(e.target.value as GlossaryCategory)}
            className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 text-sm text-white focus:border-[#E85D3F] focus:outline-none"
          >
            {Object.entries(GLOSSARY_CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Примечание (необяз.)"
            aria-label="Примечание к термину"
            className="rounded-md border border-[#2C3340] bg-[#161920] px-3 py-2 text-sm text-white placeholder-[#5E6778] focus:border-[#E85D3F] focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#E85D3F] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#F06D51] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Добавить
          </button>
        </form>

        {/* Search & filter bar */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-[#161920] p-1">
            <button
              type="button"
              onClick={() => setFilterCat('all')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filterCat === 'all' ? 'bg-[#262C38] text-white' : 'text-[#8E97A8] hover:text-white'
              }`}
            >
              Все
            </button>
            {(Object.entries(GLOSSARY_CATEGORY_LABELS) as [GlossaryCategory, string][]).map(
              ([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterCat(key)}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    filterCat === key
                      ? 'bg-[#262C38] text-white'
                      : 'text-[#8E97A8] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              )
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8E97A8]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по терминам…"
              aria-label="Поиск по глоссарию"
              className="w-full rounded-md border border-[#2C3340] bg-[#161920] py-1.5 pr-3 pl-8 text-xs text-white placeholder-[#5E6778] focus:border-[#E85D3F] focus:outline-none"
            />
          </div>
        </div>

        {/* Clean table */}
        <div className="mt-4 overflow-x-auto rounded-lg border border-[#262B36] bg-[#161920]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#262B36] text-xs font-medium text-[#8E97A8]">
                <th className="px-4 py-3">Оригинал</th>
                <th className="px-4 py-3">Перевод</th>
                <th className="px-4 py-3">Категория</th>
                <th className="px-4 py-3">Примечание</th>
                <th className="w-12 px-4 py-3">
                  <span className="sr-only">Действия</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222731]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#8E97A8]">
                    Совпадений не найдено.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="transition-colors hover:bg-[#1C2029]">
                    <td className="px-4 py-3 font-medium text-[#ECEEF2]">{entry.source}</td>
                    <td className="px-4 py-3 font-semibold text-white">{entry.target}</td>
                    <td className="px-4 py-3 text-xs text-[#9AA3B3]">
                      {GLOSSARY_CATEGORY_LABELS[entry.category]}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#8E97A8]">{entry.note || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onDelete(entry.id)}
                        aria-label={`Удалить термин ${entry.target}`}
                        className="rounded p-1 text-[#8E97A8] transition-colors hover:bg-[#EF4444]/15 hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
