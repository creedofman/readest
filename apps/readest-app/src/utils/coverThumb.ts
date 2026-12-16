import { createHmac, timingSafeEqual } from 'crypto';
import { s3Storage } from './s3';

const getSecret = () => process.env['COVER_THUMB_SECRET'] || '';

export const isCoverThumbConfigured = () => getSecret().length > 0;

export const coverThumbToken = (userId: string): string =>
  createHmac('sha256', getSecret()).update(`cover-thumb:v1:${userId}`).digest('base64url');

export const verifyCoverThumbToken = (userId: string, token: string): boolean => {
  const expected = Buffer.from(coverThumbToken(userId));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

export const coverKey = (userId: string, bookHash: string) =>
  `${userId}/Readest/Books/${bookHash}/cover.png`;

export const thumbKey = (userId: string, bookHash: string) =>
  `${userId}/Readest/Books/${bookHash}/cover_thumb.webp`;

/** Best-effort removal of the cached thumbnail that sits next to a deleted cover.png. */
export const deleteCoverThumbFor = async (fileKey: string) => {
  if (!fileKey.endsWith('/cover.png')) return;
  try {
    await s3Storage.deleteObject(
      process.env['S3_BUCKET_NAME'] || '',
      fileKey.replace(/cover\.png$/, 'cover_thumb.webp'),
    );
  } catch {}
};
