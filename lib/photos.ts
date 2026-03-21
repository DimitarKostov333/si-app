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

export async function uploadPhoto(
  uri: string,
  bucket: string,
  filePath: string
): Promise<string> {
  const resizedUri = await resizePhoto(uri);
  const response = await fetch(resizedUri);
  const blob = await response.blob();
  const arrayBuffer = await new Response(blob).arrayBuffer();

  const { error } = await supabase.storage
    .from(bucket)
    .upload(filePath, arrayBuffer, {
      contentType: 'image/jpeg',
    });

  if (error) {
    throw new Error(error.message);
  }

  return filePath;
}

export function buildFolderName(storeName: string): string {
  const now = new Date();
  const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = (storeName ?? 'store').replace(/[^a-zA-Z0-9]/g, '_');
  return `${safeName}_${dateStr}`;
}
