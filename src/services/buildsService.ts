import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { BuildTune, LearnBuild } from '../types';
import { TUNE_MAX_BYTES } from '../utils/tune';

/**
 * LEARN builds (builds/{id}). Files live in the owner's folder:
 * builds/{uid}/{buildId}/photos/* (images ≤ 5 MB) and /tunes/* (text ≤ 200 KB).
 * The counter in stats.learn.builds is server-side (onLearnBuildWritten).
 */
const BUILDS = 'builds';
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS = 10;
export const MAX_PARTS = 40;
export const MAX_TUNES = 10;

export type BuildDraft = Omit<LearnBuild, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>;

const toBuild = (id: string, data: Record<string, unknown>): LearnBuild => ({ id, ...(data as Omit<LearnBuild, 'id'>) });

/** Firestore refuses `undefined`; drop it rather than fail the write. */
const clean = <T extends Record<string, unknown>>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

export const getBuild = async (buildId: string): Promise<LearnBuild | null> => {
  try {
    const snap = await getDoc(doc(db, BUILDS, buildId));
    return snap.exists() ? toBuild(snap.id, snap.data()) : null;
  } catch (error) {
    if ((error as { code?: string }).code === 'permission-denied') return null;
    throw error;
  }
};

/** Public, published builds, newest first. */
export const listPublicBuilds = async (max = 30): Promise<LearnBuild[]> => {
  const snap = await getDocs(query(
    collection(db, BUILDS), where('status', '==', 'published'), where('visibility', '==', 'public'), orderBy('createdAt', 'desc'), limit(max),
  ));
  return snap.docs.map((d) => toBuild(d.id, d.data()));
};

/** A pilot's builds: all of them for the owner, public + published for everyone else. */
export const listPilotBuilds = async (ownerUid: string, isOwner: boolean): Promise<LearnBuild[]> => {
  const q = isOwner
    ? query(collection(db, BUILDS), where('ownerUid', '==', ownerUid), orderBy('createdAt', 'desc'), limit(60))
    : query(collection(db, BUILDS), where('ownerUid', '==', ownerUid), where('status', '==', 'published'),
      where('visibility', '==', 'public'), orderBy('createdAt', 'desc'), limit(60));
  const snap = await getDocs(q);
  return snap.docs.map((d) => toBuild(d.id, d.data()));
};

export const createBuild = async (ownerUid: string, draft: BuildDraft): Promise<string> => {
  const ref = await addDoc(collection(db, BUILDS), clean({ ...draft, ownerUid, createdAt: serverTimestamp() }));
  return ref.id;
};

export const updateBuild = (buildId: string, draft: Partial<BuildDraft>): Promise<void> =>
  updateDoc(doc(db, BUILDS, buildId), clean({ ...draft, updatedAt: serverTimestamp() }));

export const deleteBuild = (buildId: string): Promise<void> => deleteDoc(doc(db, BUILDS, buildId));

const safeName = (name: string) => name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-60) || 'file';

export const uploadBuildPhoto = async (ownerUid: string, buildId: string, file: Blob, name: string): Promise<string> => {
  const { uploadToStorageAs } = await import('../lib/firebase/storage');
  return uploadToStorageAs(`builds/${ownerUid}/${buildId}/photos/${Date.now()}_${safeName(name)}`, file, file.type || 'image/jpeg');
};

/** Stores the tune as text/plain; returns the BuildTune entry to add to the build. */
export const uploadBuildTune = async (
  ownerUid: string, buildId: string, kind: BuildTune['kind'], text: string, firmwareVersion?: string,
): Promise<BuildTune> => {
  const { uploadToStorageAs } = await import('../lib/firebase/storage');
  const storagePath = `builds/${ownerUid}/${buildId}/tunes/${Date.now()}_${kind}.txt`;
  await uploadToStorageAs(storagePath, new Blob([text], { type: 'text/plain' }), 'text/plain; charset=utf-8');
  return { kind, storagePath, createdAt: Date.now(), ...(firmwareVersion ? { firmwareVersion } : {}) };
};

/**
 * A tune's text. The path must sit in this build's own folder: a build cannot
 * point its readers at someone else's file.
 */
export const readBuildTune = async (build: Pick<LearnBuild, 'id' | 'ownerUid'>, tune: BuildTune): Promise<string> => {
  if (!tune.storagePath.startsWith(`builds/${build.ownerUid}/${build.id}/tunes/`)) throw new Error('tune-path');
  const { readStorageText } = await import('../lib/firebase/storage');
  return readStorageText(tune.storagePath, TUNE_MAX_BYTES);
};

export const deleteBuildFile = async (path: string): Promise<void> => {
  const { deleteFromStorage } = await import('../lib/firebase/storage');
  await deleteFromStorage(path);
};
