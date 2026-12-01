import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  endAt,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAt,
  updateDoc,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { FlySpot, FlySpotDraft, SpotNote } from '../types';
import { geohashRangesForViewport, isInViewport, type Viewport } from '../utils/spotGeo';

/** Per geohash range; a dense city viewport rarely needs more. */
const RANGE_LIMIT = 300;

const toSpot = (id: string, data: Record<string, unknown>): FlySpot => ({ id, ...(data as Omit<FlySpot, 'id'>) });

/**
 * Approved spots inside the viewport. Signed-out visitors ask only for public
 * pins — the rules refuse a query that could return members-only ones.
 * Every range is one indexed query (moderationStatus[, visibility], geohash).
 */
export const getSpotsInViewport = async (viewport: Viewport, signedIn: boolean): Promise<FlySpot[]> => {
  const { ranges } = geohashRangesForViewport(viewport);
  const filters: QueryConstraint[] = [where('moderationStatus', '==', 'approved')];
  if (!signedIn) filters.push(where('visibility', '==', 'public'));
  const snaps = await Promise.all(ranges.map(([start, end]) => getDocs(query(
    collection(db, 'spots'), ...filters, orderBy('geohash'), startAt(start), endAt(end), limit(RANGE_LIMIT),
  ))));
  const byId = new Map<string, FlySpot>();
  for (const snap of snaps) {
    for (const d of snap.docs) {
      const spot = toSpot(d.id, d.data());
      if (isInViewport(spot, viewport)) byId.set(d.id, spot);
    }
  }
  return [...byId.values()];
};

/** One spot; null when it does not exist or the rules hide it from this viewer. */
export const getSpot = async (spotId: string): Promise<FlySpot | null> => {
  try {
    const snap = await getDoc(doc(db, 'spots', spotId));
    return snap.exists() ? toSpot(snap.id, snap.data()) : null;
  } catch (error) {
    if ((error as { code?: string }).code === 'permission-denied') return null;
    throw error;
  }
};

/** Approved spots by name, for pickers (the event form). Capped: the map is the browsing UI. */
export const listApprovedSpots = async (max = 200): Promise<FlySpot[]> => {
  const snap = await getDocs(query(collection(db, 'spots'), where('moderationStatus', '==', 'approved'), limit(max)));
  return snap.docs.map((d) => toSpot(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
};

/** The caller's own pins, any moderation status. */
export const getMySpots = async (uid: string): Promise<FlySpot[]> => {
  const snap = await getDocs(query(collection(db, 'spots'), where('authorId', '==', uid), orderBy('createdAt', 'desc'), limit(100)));
  return snap.docs.map((d) => toSpot(d.id, d.data()));
};

/**
 * Trust 1+ publishes directly; a new account's pin waits for a moderator.
 * The rules check the same thing, so a stale trust level fails loudly instead
 * of skipping moderation.
 */
export const createSpot = async (uid: string, trustLevel: number, draft: FlySpotDraft): Promise<string> => {
  const ref = await addDoc(collection(db, 'spots'), {
    ...draft,
    authorId: uid,
    moderationStatus: trustLevel >= 1 ? 'approved' : 'pending',
    createdAt: serverTimestamp(),
  });
  return ref.id;
};

export const updateSpot = (spotId: string, patch: Partial<FlySpotDraft>): Promise<void> =>
  updateDoc(doc(db, 'spots', spotId), { ...patch, updatedAt: serverTimestamp() });

export const deleteSpot = (spotId: string): Promise<void> => deleteDoc(doc(db, 'spots', spotId));

// ---- moderation ---------------------------------------------------------------

export const listPendingSpots = async (): Promise<FlySpot[]> => {
  const snap = await getDocs(query(
    collection(db, 'spots'), where('moderationStatus', '==', 'pending'), orderBy('createdAt', 'asc'), limit(50),
  ));
  return snap.docs.map((d) => toSpot(d.id, d.data()));
};

export const moderateSpot = (spotId: string, moderatorUid: string, decision: 'approved' | 'rejected'): Promise<void> =>
  updateDoc(doc(db, 'spots', spotId), {
    moderationStatus: decision,
    moderatedBy: moderatorUid,
    moderatedAt: serverTimestamp(),
  });

// ---- notes ----------------------------------------------------------------------

export const getSpotNotes = async (spotId: string): Promise<SpotNote[]> => {
  const snap = await getDocs(query(collection(db, 'spots', spotId, 'notes'), orderBy('createdAt', 'desc'), limit(50)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SpotNote, 'id'>) }));
};

export const addSpotNote = async (spotId: string, uid: string, text: string): Promise<string> => {
  const ref = await addDoc(collection(db, 'spots', spotId, 'notes'), { authorId: uid, text: text.trim(), createdAt: serverTimestamp() });
  return ref.id;
};

export const updateSpotNote = (spotId: string, noteId: string, text: string): Promise<void> =>
  updateDoc(doc(db, 'spots', spotId, 'notes', noteId), { text: text.trim(), updatedAt: serverTimestamp() });

export const deleteSpotNote = (spotId: string, noteId: string): Promise<void> =>
  deleteDoc(doc(db, 'spots', spotId, 'notes', noteId));
