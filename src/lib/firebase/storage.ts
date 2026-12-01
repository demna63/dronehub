import type { FirebaseStorage } from 'firebase/storage';
import { app } from './index';

/**
 * Cloud Storage, loaded on first upload.
 *
 * Only signed-in users who post, list, build or change an avatar ever upload,
 * yet `getStorage(app)` in the eager Firebase init put the whole Storage SDK
 * on every first paint. The dynamic import gives it its own chunk (see
 * `manualChunks` in vite.config.ts), fetched the first time someone uploads.
 */
let storagePromise: Promise<{ storage: FirebaseStorage; sdk: typeof import('firebase/storage') }> | null = null;

const loadStorage = () => {
  if (!storagePromise) {
    storagePromise = import('firebase/storage')
      .then((sdk) => ({ storage: sdk.getStorage(app), sdk }))
      .catch((error: unknown) => {
        // A failed chunk fetch (offline, deploy mid-session) must not poison
        // every later upload attempt.
        storagePromise = null;
        throw error;
      });
  }
  return storagePromise;
};

/** Uploads `file` to `path` and returns its public download URL. */
export const uploadToStorage = async (path: string, file: Blob): Promise<string> => {
  const { storage, sdk } = await loadStorage();
  const fileRef = sdk.ref(storage, path);
  const result = await sdk.uploadBytes(fileRef, file);
  return sdk.getDownloadURL(result.ref);
};

/** Uploads with an explicit content type (rules check it, e.g. text/plain tunes). */
export const uploadToStorageAs = async (path: string, file: Blob, contentType: string): Promise<string> => {
  const { storage, sdk } = await loadStorage();
  const result = await sdk.uploadBytes(sdk.ref(storage, path), file, { contentType });
  return sdk.getDownloadURL(result.ref);
};

/**
 * Uploads without asking for a download URL — for write-only inboxes the
 * server processes and deletes (listing-uploads/), which nobody may read.
 */
export const uploadWithoutUrl = async (path: string, file: Blob, contentType: string): Promise<void> => {
  const { storage, sdk } = await loadStorage();
  await sdk.uploadBytes(sdk.ref(storage, path), file, { contentType });
};

/** A small text object (≤ maxBytes) as a string. */
export const readStorageText = async (path: string, maxBytes: number): Promise<string> => {
  const { storage, sdk } = await loadStorage();
  const bytes = await sdk.getBytes(sdk.ref(storage, path), maxBytes);
  return new TextDecoder('utf-8').decode(bytes);
};

/** Removes the caller's own file (rules allow it only in their own folder). */
export const deleteFromStorage = async (path: string): Promise<void> => {
  const { storage, sdk } = await loadStorage();
  await sdk.deleteObject(sdk.ref(storage, path));
};
