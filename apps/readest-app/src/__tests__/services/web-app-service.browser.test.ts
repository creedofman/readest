import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WebAppService } from '@/services/webAppService';
import { fsTests } from './suites/fs-tests';
import { libraryTests, makeBook } from './suites/library-tests';
import { closeWebLibraryDB } from '@/services/webLibraryDB';
import { Book } from '@/types/book';
import { bookTests } from './suites/book-tests';

async function getBookFile(name: string): Promise<File> {
  const url = new URL(`../fixtures/data/${name}`, import.meta.url).href;
  const response = await fetch(url);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type });
}

/** Clear all records from the IndexedDB object store without deleting the database. */
async function clearLibraryDB() {
  await closeWebLibraryDB();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('ReadestLibrary');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

async function readLibraryDB<T>(store: string, key?: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('ReadestLibrary', 1);
    open.onsuccess = () => {
      const db = open.result;
      const s = db.transaction(store, 'readonly').objectStore(store);
      const req = key === undefined ? s.getAll() : s.getAll(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result as T[]);
      };
      req.onerror = () => reject(req.error);
    };
    open.onerror = () => reject(open.error);
  });
}

async function clearStore() {
  await clearLibraryDB();
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('AppFileSystem', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'path' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    request.onerror = () => reject(request.error);
  });
}

describe('WebAppService', () => {
  let service: WebAppService;

  beforeEach(async () => {
    await clearStore();
    service = new WebAppService();
    await service.init();
  });

  it('should resolve file paths with base prefix', async () => {
    const resolved = await service.resolveFilePath('test.json', 'Books');
    expect(resolved).toBe('Readest/Books/test.json');
  });

  it('should resolve empty Data path to prefix', async () => {
    const resolved = await service.resolveFilePath('', 'Data');
    expect(resolved).toBe('Readest');
  });

  it('should set localBooksDir after init', () => {
    expect(service.localBooksDir).toBe('Readest/Books');
  });

  fsTests(() => service);
  libraryTests(() => service);
  bookTests(() => service, getBookFile);

  describe('IndexedDB library store', () => {
    const putCount = () => vi.spyOn(IDBObjectStore.prototype, 'put');

    it('migrates library.json once and leaves it frozen', async () => {
      const legacy = {
        hash: 'legacy',
        format: 'EPUB',
        title: 'Old',
        author: 'A',
        createdAt: 1,
        lastUpdated: 5000,
      };
      const initial = [legacy, makeBook({ hash: 'b' }), makeBook({ hash: 'c', deletedAt: 9 })];
      await service.writeFile('library.json', 'Books', JSON.stringify(initial));

      const loaded = await service.loadLibraryBooks();
      expect(loaded).toHaveLength(3);
      expect(loaded.find((b) => b.hash === 'legacy')!.updatedAt).toBe(5000);

      await service.writeFile('library.json', 'Books', JSON.stringify([makeBook({ hash: 'zzz' })]));
      await closeWebLibraryDB();
      const again = await service.loadLibraryBooks();
      expect(again.map((b) => b.hash).sort()).toEqual(['b', 'c', 'legacy']);
      expect(await service.exists('library.json', 'Books')).toBe(true);
    });

    it('migration never overwrites a newer record', async () => {
      await service.saveLibraryBooks([makeBook({ hash: 'x', title: 'v2' })]);
      await closeWebLibraryDB();
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ReadestLibrary', 1);
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite');
          tx.objectStore('meta').clear();
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
      await service.writeFile(
        'library.json',
        'Books',
        JSON.stringify([makeBook({ hash: 'x', title: 'v1' })]),
      );
      const loaded = await service.loadLibraryBooks();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]!.title).toBe('v2');
    });

    it('strips coverImageUrl from stored records', async () => {
      await service.saveLibraryBooks([makeBook({ coverImageUrl: 'http://x/c.jpg' })]);
      const records = await readLibraryDB<{ book: Book }>('books');
      expect(records).toHaveLength(1);
      expect(records[0]!.book.coverImageUrl).toBeUndefined();
    });

    it('writes only changed records, including in-place mutations', async () => {
      const books = Array.from({ length: 1000 }, (_, i) => makeBook({ hash: `h${i}` }));
      await service.saveLibraryBooks(books);
      const spy = putCount();
      books[500]!.title = 'mutated';
      await service.saveLibraryBooks(books);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();

      await closeWebLibraryDB();
      const loaded = await service.loadLibraryBooks();
      expect(loaded).toHaveLength(1000);
      expect(loaded.find((b) => b.hash === 'h500')!.title).toBe('mutated');
    });

    it('honours the changedHashes hint', async () => {
      const books = Array.from({ length: 100 }, (_, i) => makeBook({ hash: `h${i}` }));
      await service.saveLibraryBooks(books);
      books[1]!.title = 'changed';
      books[2]!.title = 'unhinted';
      const spy = putCount();
      await service.saveLibraryBooks(books, { changedHashes: ['h1'] });
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('never deletes on routine save, and replace shrinks', async () => {
      await service.saveLibraryBooks([makeBook({ hash: 'a' }), makeBook({ hash: 'b' })]);
      await service.saveLibraryBooks([makeBook({ hash: 'a' })]);
      expect(await service.loadLibraryBooks()).toHaveLength(2);
      await service.saveLibraryBooks([makeBook({ hash: 'a' })], { replace: true });
      await closeWebLibraryDB();
      expect((await service.loadLibraryBooks()).map((b) => b.hash)).toEqual(['a']);
    });
  });
});
