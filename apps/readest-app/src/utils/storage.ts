import { getRuntimeConfig } from '@/services/runtimeConfig';

type ObjectStorageType = 'r2' | 's3';

export const getStorageType = (): ObjectStorageType => {
  // Client: read from runtime config injected via /runtime-config.js at container start.
  // Server: fall back to the OBJECT_STORAGE_TYPE process env var.
  // Native builds have neither, so they read the build-time NEXT_PUBLIC_ variable.
  const runtimeType =
    getRuntimeConfig()?.objectStorageType ??
    (process.env['OBJECT_STORAGE_TYPE'] || process.env['NEXT_PUBLIC_OBJECT_STORAGE_TYPE']);
  return (runtimeType as ObjectStorageType) || 'r2';
};
