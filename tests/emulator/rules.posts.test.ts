import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, serverTimestamp } from 'firebase/firestore';
import { createRulesEnv } from './rulesEnv';

let env: RulesTestEnvironment;

beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid: string) => env.authenticatedContext(uid).firestore();

/** What apiService.addPost writes. */
const post = (authorId: string, extra: Record<string, unknown> = {}) => ({
  title: 'Bando session', content: 'body', category: 'fpv', subCategory: 'freestyle', tags: [],
  facets: ['fpv'], image: '', authorId, author: authorId, authorAvatar: '',
  views: 0, commentsCount: 0, comments: [], likes: 0, votes: 0,
  telemetry: { utility: 0, skill: 0, vision: 0, count: 0 }, telemetryScore: 50,
  createdAt: serverTimestamp(), ...extra,
});

describe('posts: create', () => {
  it('accepts the post the app writes', async () => {
    await assertSucceeds(as('alice').collection('posts').add(post('alice')));
  });

  it('refuses an anonymous (demo) sign-in', async () => {
    const db = env.authenticatedContext('anon1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertFails(db.collection('posts').add(post('anon1')));
  });

  it.each([
    ['a createdAt in 2099', { createdAt: Timestamp.fromMillis(Date.UTC(2099, 0, 1)) }],
    ['a map as createdAt', { createdAt: { seconds: 9e9 } }],
    ['no createdAt', { createdAt: undefined }],
    ["source: 'news-agent'", { source: 'news-agent' }],
    ["type: 'news'", { type: 'news' }],
    ['likes > 0', { likes: 500 }],
    ['views > 0', { views: 10000 }],
    ['commentsCount > 0', { commentsCount: 42 }],
    ['votes > 0', { votes: 7 }],
  ])('refuses %s', async (_label, patch) => {
    const data: Record<string, unknown> = post('alice', patch);
    if (data.createdAt === undefined) delete data.createdAt;
    await assertFails(as('alice').collection('posts').add(data));
  });
});
