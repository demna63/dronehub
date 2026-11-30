import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Firestore } from '../../functions/node_modules/firebase-admin/lib/firestore/index';
import { PROJECT_ID } from './rulesEnv';

/**
 * Admin SDK against the emulator, loaded from functions/node_modules — the
 * same firebase-admin the Cloud Functions run with, so the handlers under test
 * get exactly the Firestore instance type they get in production.
 */
const requireFromFunctions = createRequire(resolve(__dirname, '../../functions/package.json'));

const { initializeApp, getApps } = requireFromFunctions('firebase-admin/app');
const { getFirestore } = requireFromFunctions('firebase-admin/firestore');

export type AdminDb = Firestore;

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run through `npm run test:emulator`.');
}

if (getApps().length === 0) initializeApp({ projectId: PROJECT_ID });
export const adminDb: AdminDb = getFirestore();

/** Load a functions/ module (CommonJS) by path relative to functions/. */
export const functionsModule = <T>(path: string): T => requireFromFunctions(`./${path}`) as T;

/** Wipe the emulator between tests. */
export const clearEmulator = async (): Promise<void> => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const res = await fetch(
    `http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`emulator clear failed: ${res.status}`);
};

export const userStats = async (uid: string): Promise<Record<string, Record<string, unknown>>> =>
  ((await adminDb.doc(`users/${uid}`).get()).get('stats') ?? {}) as Record<string, Record<string, unknown>>;

/** stats.{pillar}.last12m of a user, or {} when absent. */
export const recentOf = async (uid: string, pillar: 'fly' | 'learn' | 'trade'): Promise<Record<string, unknown>> =>
  ((await userStats(uid))[pillar]?.last12m ?? {}) as Record<string, unknown>;

/** Admin Auth against the Auth emulator (FIREBASE_AUTH_EMULATOR_HOST, set by emulators:exec). */
export const adminAuth = (() => {
  const { getAuth } = requireFromFunctions('firebase-admin/auth');
  return getAuth();
})() as {
  createUser: (props: { uid: string; phoneNumber?: string }) => Promise<unknown>;
  getUser: (uid: string) => Promise<{ phoneNumber?: string }>;
};

export const clearAuthEmulator = async (): Promise<void> => {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!host) throw new Error('FIREBASE_AUTH_EMULATOR_HOST is not set');
  const res = await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`auth emulator clear failed: ${res.status}`);
};
