// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextApiRequest, NextApiResponse } from 'next';

const USER = 'abcdef12-3456-7890-abcd-ef1234567890';
const HASH = '898687e811a6c3681f1926721d6a2942';
const getObjectMock = vi.fn();

vi.mock('@/utils/s3', () => ({
  s3Storage: {
    getObject: (...a: unknown[]) => getObjectMock(...a),
    putObject: vi.fn(),
  },
}));
vi.mock('@/utils/storage', () => ({ getStorageType: () => 's3' }));
vi.mock('sharp', () => ({ default: vi.fn() }));

const call = async (query: Record<string, string>) => {
  const { default: handler } = await import('@/pages/api/storage/cover-thumb');
  const res = {
    statusCode: 0,
    setHeader: vi.fn(),
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json: vi.fn(),
    send: vi.fn(),
  };
  await handler(
    { method: 'GET', query } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return res;
};

describe('GET /api/storage/cover-thumb', () => {
  beforeEach(() => {
    vi.stubEnv('COVER_THUMB_SECRET', 'test-secret');
    getObjectMock.mockReset();
  });

  it('rejects a bad token with 403', async () => {
    const res = await call({ u: USER, h: HASH, v: '', k: 'nope' });
    expect(res.statusCode).toBe(403);
    expect(getObjectMock).not.toHaveBeenCalled();
  });

  it('returns 404 when the cover is missing', async () => {
    const { coverThumbToken } = await import('@/utils/coverThumb');
    getObjectMock.mockRejectedValue(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
    const res = await call({
      u: USER,
      h: HASH,
      v: '',
      k: coverThumbToken(USER),
    });
    expect(res.statusCode).toBe(404);
  });
});
