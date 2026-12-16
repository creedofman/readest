import { Book } from '@/types/book';
import { FileSystem, SaveLibraryBooksOptions } from '@/types/system';
import { getLibraryFilename } from '@/utils/book';
import { safeLoadJSON } from './persistence';

const DB_NAME = 'ReadestLibrary';
const DB_VERSION = 1;
const BOOKS = 'books';
const META = 'meta';
const LOAD_PAGE = 5000;
const SAVE_CHUNK = 2000;
const MIGRATE_CHUNK = 5000;

interface BookRecord {
  hash: string;
  fp: number;
  book: Book;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let fps: Map<string, number> | null = null;
let migrated = false;
let queue: Promise<void> = Promise.resolve();

const openDB = (): Promise<IDBDatabase> => {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BOOKS)) db.createObjectStore(BOOKS, { keyPath: 'hash' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
};

export async function closeWebLibraryDB(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise.catch(() => null);
    db?.close();
  }
  dbPromise = null;
  fps = null;
  migrated = false;
  queue = Promise.resolve();
}

const yieldToUI = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// cyrb53: small non-cryptographic 53-bit string hash.
const cyrb53 = (str: string): number => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};

const toRecord = (book: Book): BookRecord => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { coverImageUrl, ...rest } = book;
  return { hash: book.hash, fp: cyrb53(JSON.stringify(rest)), book: rest as Book };
};

const txDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // Request errors bubble to tx.onerror even when preventDefault()ed; only abort is fatal.
    tx.onabort = () => reject(tx.error);
  });

async function ensureMigrated(fs: FileSystem): Promise<void> {
  if (migrated) return;
  const db = await openDB();
  const marker = await new Promise<unknown>((resolve, reject) => {
    const req = db.transaction(META, 'readonly').objectStore(META).get('migration');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  if (marker) {
    migrated = true;
    return;
  }
  performance.mark('readest:lib-migrate-start');
  if (!(await fs.exists('', 'Books'))) {
    await fs.createDir('', 'Books', true);
  }
  const books = await safeLoadJSON<Book[]>(fs, getLibraryFilename(), 'Books', []);
  for (let i = 0; i < books.length; i += MIGRATE_CHUNK) {
    const tx = db.transaction(BOOKS, 'readwrite');
    const store = tx.objectStore(BOOKS);
    for (const book of books.slice(i, i + MIGRATE_CHUNK)) {
      book.updatedAt ??= book.lastUpdated || Date.now();
      const req = store.add(toRecord(book));
      // Never overwrite a record a newer save (e.g. another tab) already wrote.
      req.onerror = (event) => {
        if (req.error?.name === 'ConstraintError') event.preventDefault();
      };
    }
    await txDone(tx);
    await yieldToUI();
  }
  const tx = db.transaction(META, 'readwrite');
  tx.objectStore(META).put({
    key: 'migration',
    source: books.length ? 'library.json' : 'empty',
    count: books.length,
    at: Date.now(),
  });
  await txDone(tx);
  migrated = true;
  void navigator.storage?.persist?.()?.catch?.(() => {});
  performance.measure('readest:lib-migrate', 'readest:lib-migrate-start');
}

async function readAll(db: IDBDatabase): Promise<BookRecord[]> {
  const all: BookRecord[] = [];
  let lastKey: IDBValidKey | undefined;
  for (;;) {
    const range = lastKey === undefined ? undefined : IDBKeyRange.lowerBound(lastKey, true);
    const page = await new Promise<BookRecord[]>((resolve, reject) => {
      const req = db.transaction(BOOKS, 'readonly').objectStore(BOOKS).getAll(range, LOAD_PAGE);
      req.onsuccess = () => resolve(req.result as BookRecord[]);
      req.onerror = () => reject(req.error);
    });
    for (const rec of page) all.push(rec);
    if (page.length < LOAD_PAGE) break;
    lastKey = page[page.length - 1]!.hash;
    await yieldToUI();
  }
  return all;
}

async function loadRecords(fs: FileSystem): Promise<Book[]> {
  await ensureMigrated(fs);
  const db = await openDB();
  const records = await readAll(db);
  fps = new Map(records.map((r) => [r.hash, r.fp]));
  const books = records.map((r) => r.book);
  for (const book of books) book.updatedAt ??= book.lastUpdated || Date.now();
  books.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return books;
}

export async function loadWebLibrary(fs: FileSystem): Promise<Book[]> {
  performance.mark('readest:lib-load-start');
  const books = await loadRecords(fs);
  performance.measure('readest:lib-load', 'readest:lib-load-start');
  return books;
}

async function putRecords(db: IDBDatabase, records: BookRecord[], clear = false) {
  const tx = db.transaction(BOOKS, 'readwrite');
  const store = tx.objectStore(BOOKS);
  if (clear) store.clear();
  for (const rec of records) store.put(rec);
  await txDone(tx);
}

async function doSave(fs: FileSystem, books: Book[], options?: SaveLibraryBooksOptions) {
  if (!fps) await loadRecords(fs);
  const db = await openDB();

  if (options?.replace) {
    const records = books.map(toRecord);
    await putRecords(db, records.slice(0, SAVE_CHUNK), true);
    for (let i = SAVE_CHUNK; i < records.length; i += SAVE_CHUNK) {
      await yieldToUI();
      await putRecords(db, records.slice(i, i + SAVE_CHUNK));
    }
    fps = new Map(records.map((r) => [r.hash, r.fp]));
    return;
  }

  let candidates = books;
  if (options?.changedHashes) {
    const wanted = new Set(options.changedHashes);
    candidates = books.filter((b) => wanted.has(b.hash));
  }
  for (let i = 0; i < candidates.length; i += SAVE_CHUNK) {
    const changed: BookRecord[] = [];
    for (const book of candidates.slice(i, i + SAVE_CHUNK)) {
      const rec = toRecord(book);
      if (fps!.get(rec.hash) !== rec.fp) changed.push(rec);
    }
    if (changed.length) {
      await putRecords(db, changed);
      for (const rec of changed) fps!.set(rec.hash, rec.fp);
    }
    if (i + SAVE_CHUNK < candidates.length) await yieldToUI();
  }
}

export function saveWebLibrary(
  fs: FileSystem,
  books: Book[],
  options?: SaveLibraryBooksOptions,
): Promise<void> {
  const run = queue.then(async () => {
    performance.mark('readest:lib-save-start');
    await doSave(fs, books, options);
    performance.measure('readest:lib-save', 'readest:lib-save-start');
  });
  queue = run.catch(() => {});
  return run;
}
