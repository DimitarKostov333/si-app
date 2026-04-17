import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system';
import { supabase } from './supabase';

const MAX_WIDTH = 1024;
const JPEG_QUALITY = 0.6;
const UPLOAD_URL = 'http://dashboard.stratetigicbw.com/api/photos/upload';

export async function resizePhoto(uri: string): Promise<string> {
  const result = await manipulateAsync(
    uri,
    [{ resize: { width: MAX_WIDTH } }],
    { compress: JPEG_QUALITY, format: SaveFormat.JPEG }
  );
  return result.uri;
}

export async function uploadPhoto(
  uri: string,
  bucket: string,
  filePath: string
): Promise<string> {
  const resizedUri = await resizePhoto(uri);

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');

  const fileInfo = await FileSystem.getInfoAsync(resizedUri);
  if (!fileInfo.exists) throw new Error('Resized file not found');

  const formData = new FormData();
  formData.append('file', {
    uri: resizedUri,
    name: 'photo.jpg',
    type: 'image/jpeg',
  } as any);
  formData.append('bucket', bucket);
  formData.append('path', filePath);

  const response = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Upload failed: ${text}`);
  }

  const result = await response.json();
  return result.path;
}

export function buildFolderName(storeName: string): string {
  const now = new Date();
  const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = (storeName ?? 'store').replace(/[^a-zA-Z0-9]/g, '_');
  return `${safeName}_${dateStr}`;
}
