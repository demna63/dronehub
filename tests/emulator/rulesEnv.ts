import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

export const PROJECT_ID = 'demo-dronehub';

/**
 * A rules test environment over the real `firestore.rules`.
 *
 * `FIRESTORE_EMULATOR_HOST` is set by `firebase emulators:exec`; the explicit
 * host/port is only a fallback for running vitest against an emulator started
 * by hand.
 */
export const createRulesEnv = (): Promise<RulesTestEnvironment> => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  const [sHost, sPort] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? '127.0.0.1:9199').split(':');
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
      host,
      port: Number(port),
    },
    storage: {
      rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8'),
      host: sHost,
      port: Number(sPort),
    },
  });
};

/** Seed documents with rules disabled — the way the Admin SDK would write them. */
export const seed = async (
  env: RulesTestEnvironment,
  docs: Record<string, Record<string, unknown>>,
): Promise<void> => {
  await env.withSecurityRulesDisabled(async (ctx: RulesTestContext) => {
    const db = ctx.firestore();
    for (const [path, data] of Object.entries(docs)) {
      await db.doc(path).set(data);
    }
  });
};
