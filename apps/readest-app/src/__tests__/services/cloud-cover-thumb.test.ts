import { describe, it, expect, vi } from 'vitest';
import { usesCloudCoverThumb } from '@/services/bookService';
import type { Book } from '@/types/book';

vi.mock('@/utils/supabase', () => ({ supabase: {} }));
vi.mock('@/libs/storage', () => ({ getCloudCoverThumbUrl: vi.fn() }));

const book = (over: Partial<Book> = {}) => ({ hash: 'h', uploadedAt: 1, ...over }) as Book;

describe('usesCloudCoverThumb', () => {
  it('web uses the thumbnail for every uploaded book', () => {
    expect(usesCloudCoverThumb('web', book())).toBe(true);
    expect(usesCloudCoverThumb('web', book({ downloadedAt: 5, coverDownloadedAt: 5 }))).toBe(true);
  });

  it('native uses it only for cloud-only books', () => {
    expect(usesCloudCoverThumb('tauri', book())).toBe(true);
    expect(usesCloudCoverThumb('tauri', book({ downloadedAt: 5 }))).toBe(false);
    expect(usesCloudCoverThumb('tauri', book({ coverDownloadedAt: 5 }))).toBe(false);
  });

  it('excludes books without a cloud copy and deleted books', () => {
    expect(usesCloudCoverThumb('web', book({ uploadedAt: null }))).toBe(false);
    expect(usesCloudCoverThumb('web', book({ deletedAt: 9 }))).toBe(false);
  });
});
