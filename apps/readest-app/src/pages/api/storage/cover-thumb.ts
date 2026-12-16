import type { NextApiRequest, NextApiResponse } from 'next';
import { getStorageType } from '@/utils/storage';
import { s3Storage } from '@/utils/s3';
import {
  coverKey,
  isCoverThumbConfigured,
  thumbKey,
  verifyCoverThumbToken,
} from '@/utils/coverThumb';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{32}$/;
const THUMB_LONG_EDGE = 512;
const MAX_CONCURRENT_RESIZES = 2;

let activeResizes = 0;
const waiting: Array<() => void> = [];
const acquire = async () => {
  if (activeResizes >= MAX_CONCURRENT_RESIZES) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  activeResizes++;
};
const release = () => {
  activeResizes--;
  waiting.shift()?.();
};

let sharpConfigured = false;

const isNotFound = (error: unknown) => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
};

const sendThumb = (res: NextApiResponse, body: Uint8Array) => {
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).send(Buffer.from(body));
};

const sendError = (res: NextApiResponse, status: number, error: string, cacheable = false) => {
  if (cacheable) res.setHeader('Cache-Control', 'public, max-age=600');
  return res.status(status).json({ error });
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!isCoverThumbConfigured() || getStorageType() !== 's3') {
    return res.status(503).json({ error: 'Cover thumbnails are not configured' });
  }

  const { u, h, v = '', k } = req.query;
  if (
    typeof u !== 'string' ||
    typeof h !== 'string' ||
    typeof v !== 'string' ||
    typeof k !== 'string' ||
    !UUID_RE.test(u) ||
    !HASH_RE.test(h) ||
    (v !== '' && !HASH_RE.test(v)) ||
    !verifyCoverThumbToken(u, k)
  ) {
    return sendError(res, 403, 'Forbidden');
  }

  const bucket = process.env['S3_BUCKET_NAME'] || '';
  try {
    try {
      const cached = await s3Storage.getObject(bucket, thumbKey(u, h));
      if (!v || cached.metadata['cover-hash'] === v) {
        return sendThumb(res, cached.body);
      }
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }

    let original: Uint8Array;
    try {
      original = (await s3Storage.getObject(bucket, coverKey(u, h))).body;
    } catch (error) {
      if (isNotFound(error)) return sendError(res, 404, 'Cover not found', true);
      throw error;
    }

    const sharp = (await import('sharp')).default;
    if (!sharpConfigured) {
      sharp.cache(false);
      sharp.concurrency(1);
      sharpConfigured = true;
    }

    let thumb: Buffer;
    await acquire();
    try {
      thumb = await sharp(original)
        .rotate()
        .resize(THUMB_LONG_EDGE, THUMB_LONG_EDGE, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 75 })
        .toBuffer();
    } catch (error) {
      console.error('Cannot decode cover %s:', coverKey(u, h), error);
      return sendError(res, 415, 'Unsupported cover image', true);
    } finally {
      release();
    }

    await s3Storage.putObject(
      bucket,
      thumbKey(u, h),
      thumb.buffer.slice(thumb.byteOffset, thumb.byteOffset + thumb.byteLength) as ArrayBuffer,
      'image/webp',
      { 'cover-hash': v || 'legacy' },
    );
    return sendThumb(res, thumb);
  } catch (error) {
    console.error(error);
    return sendError(res, 500, 'Something went wrong');
  }
}
