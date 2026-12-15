import { MetadataProvider, SearchRequest, MetadataResult, Metadata } from '../types';

interface CalibreBook {
  title?: string;
  authors?: string[];
  comments?: string;
  publisher?: string;
  pubdate?: string;
  languages?: string[];
  identifiers?: Record<string, string>;
  tags?: string[];
  cover?: string;
}

const MAX_RESULTS = 5;

/**
 * Calibre content server provider (plain-HTTP, e.g. http://host:8081).
 * Covers are inlined as data URLs because the content server is usually only
 * reachable from the Readest server, not from the browser.
 */
export class CalibreProvider implements MetadataProvider {
  name = 'calibre';
  label = 'Calibre Server';

  private serverUrl: string;

  constructor(serverUrl: string) {
    this.serverUrl = serverUrl.replace(/\/+$/, '');
  }

  private async fetchCover(path?: string): Promise<string | undefined> {
    if (!path) return undefined;
    try {
      const res = await fetch(`${this.serverUrl}${path}`);
      if (!res.ok) return undefined;
      const type = res.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await res.arrayBuffer());
      return `data:${type};base64,${buf.toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  async search(request: SearchRequest): Promise<MetadataResult[]> {
    const query = request.isbn ? `identifiers:isbn:${request.isbn}` : request.title || '';
    if (!query) return [];

    try {
      const searchRes = await fetch(
        `${this.serverUrl}/ajax/search?query=${encodeURIComponent(query)}&num=${MAX_RESULTS}`,
      );
      if (!searchRes.ok) return [];
      const ids: number[] = ((await searchRes.json()) as { book_ids?: number[] }).book_ids ?? [];
      if (ids.length === 0) return [];

      const booksRes = await fetch(`${this.serverUrl}/ajax/books?ids=${ids.join(',')}`);
      if (!booksRes.ok) return [];
      const books = (await booksRes.json()) as Record<string, CalibreBook | null>;

      const results: MetadataResult[] = [];
      for (const id of ids) {
        const book = books[String(id)];
        if (!book) continue;
        const isbn = book.identifiers?.['isbn'] || '';
        const metadata: Metadata = {
          title: book.title || '',
          author: book.authors ? book.authors.join(', ') : '',
          description: (book.comments || '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
          publisher: book.publisher || '',
          published: book.pubdate ? book.pubdate.substring(0, 4) : '',
          language: book.languages?.[0] || '',
          identifier: isbn,
          isbn,
          subjects: book.tags || [],
          coverImageUrl: await this.fetchCover(book.cover),
        };
        results.push({
          metadata,
          providerName: this.name,
          providerLabel: this.label,
          confidence: 80,
        });
      }
      return results;
    } catch (error) {
      console.warn('Calibre provider failed:', error);
      return [];
    }
  }
}
