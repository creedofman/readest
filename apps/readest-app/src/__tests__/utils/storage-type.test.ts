import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStorageType } from '@/utils/storage';

describe('getStorageType', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to r2', () => {
    expect(getStorageType()).toBe('r2');
  });

  it('reads the build-time NEXT_PUBLIC_OBJECT_STORAGE_TYPE (native builds)', () => {
    vi.stubEnv('NEXT_PUBLIC_OBJECT_STORAGE_TYPE', 's3');
    expect(getStorageType()).toBe('s3');
  });

  it('prefers the server OBJECT_STORAGE_TYPE', () => {
    vi.stubEnv('OBJECT_STORAGE_TYPE', 'r2');
    vi.stubEnv('NEXT_PUBLIC_OBJECT_STORAGE_TYPE', 's3');
    expect(getStorageType()).toBe('r2');
  });
});
