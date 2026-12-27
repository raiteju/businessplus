import * as ImagePicker from 'expo-image-picker';

import type { MediaAsset, Paginated } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/**
 * Photo uploads, the same flow as the website:
 *   1. POST /uploads/sign   → the API signs an upload into the user's own folder
 *   2. POST the file straight to Cloudinary with that signature
 *   3. POST /uploads/record → the API verifies and saves it to the media library
 * The file never passes through our API, and only the API knows the secret.
 */

/** Same limit as the website's attachment picker. */
export const MAX_ATTACHMENTS = 10;

/** Cloudinary's per-image limit on our plan. */
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Uploading a photo on a slow mobile connection can take a while. */
const UPLOAD_TIMEOUT_MS = 90_000;

type SignedUpload = {
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  uploadUrl: string;
};

type CloudinaryResponse = {
  public_id?: string;
  secure_url?: string;
  bytes?: number;
  format?: string;
  error?: { message?: string };
};

export type PhotoSource = 'camera' | 'library';

/**
 * Lets the user take a photo or choose photos from the phone.
 * Returns an empty list when they cancel.
 */
export async function pickPhotos(source: PhotoSource, limit: number): Promise<ImagePicker.ImagePickerAsset[]> {
  if (limit <= 0) return [];

  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new Error('Camera access is turned off. You can allow it in your phone’s Settings.');
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    return result.canceled ? [] : result.assets.slice(0, 1);
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.8,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    orderedSelection: true,
  });
  return result.canceled ? [] : result.assets.slice(0, limit);
}

/** Uploads one photo and adds it to the user's media library. */
export async function uploadPhoto(asset: ImagePicker.ImagePickerAsset): Promise<MediaAsset> {
  if (asset.fileSize !== undefined && asset.fileSize > MAX_PHOTO_BYTES) {
    throw new Error('This photo is larger than 10 MB. Please choose a smaller one.');
  }

  const signed = await apiRequest<SignedUpload>('/api/v1/uploads/sign', {
    method: 'POST',
    json: { resourceType: 'image' },
  });

  const name = cleanFileName(asset.fileName) ?? `photo-${Date.now()}.jpg`;
  const form = new FormData();
  // React Native sends a { uri, name, type } object as a file part.
  form.append('file', { uri: asset.uri, name, type: asset.mimeType ?? 'image/jpeg' } as unknown as Blob);
  form.append('api_key', signed.apiKey);
  form.append('timestamp', String(signed.timestamp));
  form.append('signature', signed.signature);
  form.append('folder', signed.folder);

  let response: { status: number; text: string };
  try {
    response = await postForm(signed.uploadUrl, form, UPLOAD_TIMEOUT_MS);
  } catch (err) {
    console.warn('[uploads] Cloudinary upload failed:', err);
    throw new Error('The upload did not finish. Check your connection and try again.');
  }

  let body: CloudinaryResponse = {};
  try {
    body = JSON.parse(response.text) as CloudinaryResponse;
  } catch {
    // Handled below.
  }
  const ok = response.status >= 200 && response.status < 300;
  if (!ok || !body.public_id || !body.secure_url) {
    console.warn('[uploads] Cloudinary rejected the upload:', response.status, body.error?.message);
    throw new Error(body.error?.message || 'The photo could not be uploaded. Please try again.');
  }

  return apiRequest<MediaAsset>('/api/v1/uploads/record', {
    method: 'POST',
    json: {
      publicId: body.public_id,
      secureUrl: body.secure_url,
      resourceType: 'image',
      bytes: Math.max(0, Math.round(body.bytes ?? asset.fileSize ?? 0)),
      format: (body.format || 'jpg').slice(0, 32),
      originalName: name.slice(0, 255),
    },
  });
}

/** The user's own uploaded photos, newest first. */
export async function fetchMyPhotos(): Promise<readonly MediaAsset[]> {
  const page = await apiRequest<Paginated<MediaAsset>>('/api/v1/uploads/mine?resourceTypes=image&pageSize=100');
  return page.items;
}

/** A small, cropped version of a Cloudinary image for thumbnails. */
export function thumbnailUrl(asset: MediaAsset, size = 240): string {
  const marker = '/image/upload/';
  const at = asset.secureUrl.indexOf(marker);
  if (asset.resourceType !== 'image' || at === -1) return asset.secureUrl;
  const head = asset.secureUrl.slice(0, at + marker.length);
  const tail = asset.secureUrl.slice(at + marker.length);
  return `${head}c_fill,w_${size},h_${size},f_auto,q_auto/${tail}`;
}

/**
 * Sends a multipart form with the phone's native networking (XMLHttpRequest).
 * It reliably sends photo files given as { uri, name, type }, which the
 * newer fetch implementation does not.
 */
function postForm(url: string, form: FormData, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = timeoutMs;
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new Error('Network request failed'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.send(form);
  });
}

function cleanFileName(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return trimmed.replace(/[\\/]/g, '_');
}

// ─────────────────────────────────────────────────────────────────────────────
// Media library (the website's /account/media)
// ─────────────────────────────────────────────────────────────────────────────

/** Same page size as the website's library page. */
export const LIBRARY_PAGE_SIZE = 60;

/** Every upload of the signed-in user (photos, videos and files), newest first. */
export async function fetchMyUploads(): Promise<Paginated<MediaAsset>> {
  return apiRequest<Paginated<MediaAsset>>(`/api/v1/uploads/mine?page=1&pageSize=${LIBRARY_PAGE_SIZE}`);
}

/** Deletes one of the user's uploads (the API only allows the owner). */
export async function deleteUpload(id: string): Promise<void> {
  await apiRequest<unknown>(`/api/v1/uploads/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Large image address for full-screen viewing (other types: the original file). */
export function fullSizeUrl(asset: MediaAsset): string {
  const marker = '/image/upload/';
  const at = asset.secureUrl.indexOf(marker);
  if (asset.resourceType !== 'image' || at === -1) return asset.secureUrl;
  return `${asset.secureUrl.slice(0, at + marker.length)}c_limit,w_1600,h_1600,f_auto,q_auto/${asset.secureUrl.slice(at + marker.length)}`;
}

/** "512 B", "1.4 KB", "2.3 MB" — same as the website. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
