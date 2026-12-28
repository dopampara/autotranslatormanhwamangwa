import type { ChapterMeta, ChapterPage, GlossaryEntry } from '../types';

export interface SavedChapterRecord {
  id: 'current';
  meta: ChapterMeta;
  pages: ChapterPage[];
  glossary: GlossaryEntry[];
  activePageId: string | null;
  savedAt: number;
}

const DB_NAME = 'inkshift_storage_v1';
const DB_VERSION = 1;
const STORE_NAME = 'chapters';

function openChapterDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступен в этом браузере.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Не удалось открыть локальное хранилище.'));
  });
}

export function buildSavedChapterRecord(params: {
  meta: ChapterMeta;
  pages: ChapterPage[];
  glossary: GlossaryEntry[];
  activePageId: string | null;
  savedAt?: number;
}): SavedChapterRecord {
  return {
    id: 'current',
    meta: params.meta,
    pages: params.pages,
    glossary: params.glossary,
    activePageId: params.activePageId,
    savedAt: params.savedAt ?? Date.now(),
  };
}

export function formatSavedTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export async function saveChapterToStorage(record: SavedChapterRecord): Promise<void> {
  const db = await openChapterDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Не удалось сохранить главу в браузере.'));
    };
  });
}

export async function loadSavedChapter(): Promise<SavedChapterRecord | null> {
  try {
    const db = await openChapterDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get('current');
      req.onsuccess = () => {
        db.close();
        const result = req.result as SavedChapterRecord | undefined;
        if (result && Array.isArray(result.pages) && result.pages.length > 0 && result.meta) {
          resolve(result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Ошибка чтения сохраненной главы.'));
      };
    });
  } catch {
    return null;
  }
}
