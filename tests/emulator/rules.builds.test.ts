import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;

beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed(env, {
    'users/alice': { id: 'alice', trustLevel: 0 },
    'users/bad': { id: 'bad', trustLevel: 2, restricted: true },
    'builds/pub': build('alice'),
    'builds/unl': build('alice', { visibility: 'unlisted' }),
    'builds/draft': build('alice', { status: 'draft' }),
  });
});

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const mod = () => env.authenticatedContext('mod', { moderator: true }).firestore();

const spec = {
  v: 1, firmware: 'betaflight', frame: { sizeInch: 5, type: 'freestyle' }, motor: { stator: '2207', kv: 1950 },
  prop: { diameterInch: 5.1, pitch: 3.6, blades: 3 }, battery: { cells: 6 }, fc: {}, esc: {}, vtx: {},
};

function build(ownerUid: string, extra: Record<string, unknown> = {}) {
  return {
    ownerUid, title: 'Apex 5', description: '', lang: 'ka', discipline: 'freestyle', photos: ['https://x/1.jpg'],
    spec, parts: [{ category: 'frame', brand: 'ImpulseRC', model: 'Apex' }], tunes: [],
    visibility: 'public', status: 'published', ...extra,
  };
}

describe('builds: read', () => {
  it('anyone gets a published build, public or unlisted; a draft only its owner', async () => {
    await assertSucceeds(anon().doc('builds/pub').get());
    await assertSucceeds(anon().doc('builds/unl').get());
    await assertFails(anon().doc('builds/draft').get());
    await assertSucceeds(as('alice').doc('builds/draft').get());
    await assertSucceeds(mod().doc('builds/draft').get());
  });

  it('lists show public builds only; the owner lists their own', async () => {
    await assertSucceeds(anon().collection('builds').where('status', '==', 'published').where('visibility', '==', 'public').get());
    await assertFails(anon().collection('builds').where('status', '==', 'published').get());
    await assertSucceeds(as('alice').collection('builds').where('ownerUid', '==', 'alice').get());
    await assertFails(as('bob').collection('builds').where('ownerUid', '==', 'alice').get());
  });
});

describe('builds: write', () => {
  it('a member creates their own build, trust 0 included', async () => {
    await assertSucceeds(as('alice').collection('builds').add(build('alice')));
  });

  it('a restricted account cannot create a build', async () => {
    await assertFails(as('bad').collection('builds').add(build('bad')));
  });

  it("nobody writes into someone else's build or files one in their name", async () => {
    await assertFails(as('bob').collection('builds').add(build('alice')));
    await assertFails(as('bob').doc('builds/pub').update({ title: 'mine now' }));
    await assertFails(as('alice').doc('builds/pub').update({ ownerUid: 'bob' }));
  });

  it.each([
    ['a stats field', { stats: { learn: { builds: 99 } } }],
    ['a counted marker', { counted: true }],
    ['spec v2', { spec: { ...spec, v: 2 } }],
    ['unknown firmware', { spec: { ...spec, firmware: 'kiss' } }],
    ['bad visibility', { visibility: 'secret' }],
    ['bad lang', { lang: 'ru' }],
    ['11 photos', { photos: Array(11).fill('https://x/y.jpg') }],
    ['a javascript: photo', { photos: ['javascript:alert(1)'] }],
    ['a javascript: tenth photo', { photos: [...Array(9).fill('https://x/y.jpg'), 'javascript:alert(1)'] }],
    ['41 parts', { parts: Array(41).fill({ category: 'other', brand: '', model: 'x' }) }],
    ['empty title', { title: '' }],
  ])('refuses %s', async (_l, patch) => {
    await assertFails(as('alice').collection('builds').add(build('alice', patch)));
  });

  it('the owner or a moderator deletes', async () => {
    await assertFails(as('bob').doc('builds/pub').delete());
    await assertSucceeds(mod().doc('builds/unl').delete());
    await assertSucceeds(as('alice').doc('builds/pub').delete());
  });
});

describe('users: stats stay server-owned', () => {
  it('a client cannot write stats.learn', async () => {
    await assertFails(as('alice').doc('users/alice').update({ 'stats.learn.builds': 5 }));
    await assertFails(as('alice').doc('users/alice').update({ 'stats.learn.acceptedAnswers': 5 }));
  });
});

describe('Storage: build files', () => {
  const store = (uid: string | null) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage();
  const bytes = (n: number) => new Uint8Array(n);
  /** UploadTask is thenable but not a Promise; assert* want a Promise. */
  const put = (ref: { put: (d: Uint8Array, m: object) => PromiseLike<unknown> }, size: number, contentType: string) =>
    Promise.resolve(ref.put(bytes(size), { contentType }));

  it('the owner uploads a photo ≤ 5 MB and a text tune ≤ 200 KB', async () => {
    await assertSucceeds(put(store('alice').ref('builds/alice/b1/photos/1.jpg'), 1024, 'image/jpeg'));
    await assertSucceeds(put(store('alice').ref('builds/alice/b1/tunes/t.txt'), 1024, 'text/plain'));
  });

  it.each([
    ['a photo over 5 MB', 'builds/alice/b1/photos/big.jpg', 5 * 1024 * 1024 + 1, 'image/jpeg'],
    ['a non-image photo', 'builds/alice/b1/photos/x.html', 100, 'text/html'],
    ['a tune over 200 KB', 'builds/alice/b1/tunes/big.txt', 200 * 1024 + 1, 'text/plain'],
    ['an HTML tune', 'builds/alice/b1/tunes/x.html', 100, 'text/html'],
    ['a script tune', 'builds/alice/b1/tunes/x.js', 100, 'application/javascript'],
  ])('refuses %s', async (_l, path, size, contentType) => {
    await assertFails(put(store('alice').ref(path), size, contentType));
  });

  it("nobody writes into another pilot's folder; anyone reads", async () => {
    await assertFails(put(store('bob').ref('builds/alice/b1/photos/1.jpg'), 10, 'image/jpeg'));
    await assertFails(put(store(null).ref('builds/alice/b1/tunes/t.txt'), 10, 'text/plain'));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.storage().ref('builds/alice/b1/photos/1.jpg').put(bytes(10), { contentType: 'image/jpeg' });
    });
    await assertSucceeds(store(null).ref('builds/alice/b1/photos/1.jpg').getMetadata());
    await assertFails(store('bob').ref('builds/alice/b1/photos/1.jpg').delete());
  });
});
