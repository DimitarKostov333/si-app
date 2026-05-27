import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { supabase } from './supabase';
import { log } from './log';

const MAX_WIDTH = 900;
const JPEG_QUALITY = 0.6;
// Step down progressively: a 200MP camera (e.g. S25 Ultra) can produce JPEGs
// BitmapFactory refuses to decode in one shot. Smaller targets force a
// downsampled decode path and are far more likely to succeed under memory
// pressure. If even the smallest target fails we hand back the original URI
// so upload still proceeds — better to ship a big file than lose the capture.
const RESIZE_FALLBACK_WIDTHS = [MAX_WIDTH, 768, 512];

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

function getImageWidth(uri: string): Promise<number | null> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (w) => resolve(w),
      () => resolve(null),
    );
  });
}

export async function resizePhoto(uri: string): Promise<string> {
  const width = await getImageWidth(uri);
  if (width !== null && width <= MAX_WIDTH) {
    log('resize.skip', { reason: 'already_within_limit', width });
    return uri;
  }
  let lastError: unknown = null;
  for (const target of RESIZE_FALLBACK_WIDTHS) {
    try {
      const result = await manipulateAsync(
        uri,
        [{ resize: { width: target } }],
        { compress: JPEG_QUALITY, format: SaveFormat.JPEG }
      );
      if (target !== MAX_WIDTH) {
        log('resize.fallback', { width: target });
      }
      return result.uri;
    } catch (e) {
      lastError = e;
      log('resize.fail', { width: target, error: (e as any)?.message ?? String(e) });
    }
  }
  log('resize.skip', { reason: 'all_widths_failed', error: (lastError as any)?.message ?? String(lastError) });
  return uri;
}

// Stream the file from disk straight to Supabase Storage via the native
// upload path — keeps memory bounded regardless of file size, which matters
// when several photo_submissions flush concurrently.
export async function uploadFile(
  uri: string,
  bucket: string,
  filePath: string,
  onProgress?: (fraction: number) => void
): Promise<string> {
  if (onProgress) onProgress(0);
  log('upload.start', { bucket, filePath });

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    log('upload.fail', { bucket, filePath, reason: 'no_access_token' });
    throw new Error('Upload failed: not authenticated');
  }

  const url = `${SUPABASE_URL}/storage/v1/object/${bucket}/${filePath}`;
  let result;
  try {
    result = await FileSystem.uploadAsync(url, uri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'image/jpeg',
        'x-upsert': 'true',
      },
    });
  } catch (e: any) {
    log('upload.fail', { bucket, filePath, reason: 'exception', error: e?.message });
    throw e;
  }

  if (result.status < 200 || result.status >= 300) {
    log('upload.fail', { bucket, filePath, status: result.status, body: result.body?.slice(0, 200) });
    throw new Error(`Upload failed (${result.status}): ${result.body?.slice(0, 200) ?? 'no body'}`);
  }

  if (onProgress) onProgress(1);
  log('upload.ok', { bucket, filePath });
  const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
  return data.publicUrl;
}

export async function uploadPhoto(
  uri: string,
  bucket: string,
  filePath: string,
  onProgress?: (fraction: number) => void
): Promise<string> {
  const resized = await resizePhoto(uri);
  return uploadFile(resized, bucket, filePath, onProgress);
}

export function buildFolderName(storeName: string): string {
  const now = new Date();
  const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = (storeName ?? 'store').replace(/[^a-zA-Z0-9]/g, '_');
  return `${safeName}_${dateStr}`;
}

/**
 * Generate a uuid-style filename for a captured photo. Used to prevent
 * collisions when the same audit captures multiple photos in the same slot
 * (replace flow) and to give each upload a stable identifier we can log.
 */
export function buildPhotoFilename(): string {
  return `${Crypto.randomUUID()}.jpg`;
}

/**
 * Delete a local file if it lives somewhere we can safely remove it from
 * (cache / document directory). Anything outside our app's sandbox is left
 * alone. Designed to clean up ImagePicker temp files after a successful
 * remote upload so the device doesn't accumulate orphan photos.
 */
export async function cleanupLocalPhoto(uri: string | null | undefined): Promise<void> {
  if (!uri || !uri.startsWith('file://')) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // best effort — never block the user on a cleanup failure
  }
}

export type PhotoContext =
  | 'in_store_activity'
  | 'competitor_activity'
  | 'order'
  | 'stock'
  | 'trade_evaluation'
  | 'other';

export interface PhotoRecordInput {
  userId: string;
  storeId: number | null;
  bucket: string;
  path: string;
  url: string;
  context: PhotoContext;
  contextId?: number | null;
  label?: string | null;
  capturedAt?: string;
}

export async function recordPhotos(rows: PhotoRecordInput[]): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await supabase.from('photos').insert(
    rows.map((r) => ({
      user_id: r.userId,
      store_id: r.storeId,
      bucket: r.bucket,
      path: r.path,
      url: r.url,
      context: r.context,
      context_id: r.contextId ?? null,
      label: r.label ?? null,
      captured_at: r.capturedAt ?? new Date().toISOString(),
    }))
  );
  if (error) throw new Error(`photos insert failed: ${error.message}`);
}
