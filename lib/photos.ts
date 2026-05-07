import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { supabase } from './supabase';

const MAX_WIDTH = 1024;
const JPEG_QUALITY = 0.6;

export async function resizePhoto(uri: string): Promise<string> {
  const result = await manipulateAsync(
    uri,
    [{ resize: { width: MAX_WIDTH } }],
    { compress: JPEG_QUALITY, format: SaveFormat.JPEG }
  );
  return result.uri;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function uploadFile(
  uri: string,
  bucket: string,
  filePath: string,
  onProgress?: (fraction: number) => void
): Promise<string> {
  if (onProgress) onProgress(0);

  const { data: sessionData } = await supabase.auth.getSession();
  console.log('[upload] session present?', !!sessionData.session, 'user:', sessionData.session?.user?.id ?? 'none');

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const bytes = base64ToBytes(base64);

  const { error } = await supabase.storage
    .from(bucket)
    .upload(filePath, bytes, {
      contentType: 'image/jpeg',
      upsert: true,
    });

  if (error) throw new Error(`Upload failed: ${error.message}`);

  if (onProgress) onProgress(1);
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
