import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const mod = () => env.authenticatedContext('mod', { moderator: true }).firestore();

const q = (authorUid: string, extra: Record<string, unknown> = {}) => ({
  authorUid, title: 'Propwash on 5"', body: 'Details', lang: 'ka', tags: ['propwash'], status: 'open', ...extra,
});

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    'users/bad': { id: 'bad', restricted: true },
    'questions/q1': q('alice'),
    'questions/q2': q('alice', { status: 'closed' }),
    'questions/q3': q('alice', { status: 'answered', acceptedAnswerId: 'a1', answersCount: 1 }),
    'questions/q1/answers/a1': { authorUid: 'bob', body: 'Lower D' },
  });
});

describe('questions', () => {
  it('anyone reads; a member asks', async () => {
    await assertSucceeds(anon().doc('questions/q1').get());
    await assertSucceeds(as('carol').collection('questions').add(q('carol')));
  });

  it.each([
    ['restricted account', 'bad', q('bad')],
    ['in another name', 'carol', q('alice')],
    ['already answered', 'carol', q('carol', { status: 'answered' })],
    ['with an accepted answer', 'carol', q('carol', { acceptedAnswerId: 'x' })],
    ['with answersCount', 'carol', q('carol', { answersCount: 5 })],
    ['9 tags', 'carol', q('carol', { tags: Array(9).fill('t') })],
    ['an unknown lang', 'carol', q('carol', { lang: 'de' })],
  ])('refuses %s', async (_l, uid, data) => {
    await assertFails(as(uid as string).collection('questions').add(data));
  });

  it('the author closes and reopens to what the server last set', async () => {
    await assertSucceeds(as('alice').doc('questions/q1').update({ status: 'closed' }));
    await assertSucceeds(as('alice').doc('questions/q2').update({ status: 'open' }));
    await assertFails(as('alice').doc('questions/q1').update({ status: 'answered' }));
  });

  it('nobody but the server sets the accepted answer or the count', async () => {
    await assertFails(as('alice').doc('questions/q1').update({ acceptedAnswerId: 'a1' }));
    await assertFails(as('alice').doc('questions/q1').update({ answersCount: 3 }));
    await assertFails(as('bob').doc('questions/q1').update({ title: 'hijacked title' }));
  });

  it('the author deletes an unanswered question; a moderator any', async () => {
    await assertFails(as('alice').doc('questions/q3').delete());
    await assertSucceeds(mod().doc('questions/q3').delete());
    await assertSucceeds(as('alice').doc('questions/q1').delete());
  });
});

describe('answers', () => {
  it('a member answers an open question; never a closed one', async () => {
    await assertSucceeds(as('carol').collection('questions/q1/answers').add({ authorUid: 'carol', body: 'Check filters' }));
    await assertFails(as('carol').collection('questions/q2/answers').add({ authorUid: 'carol', body: 'x' }));
  });

  it('restricted accounts and impostors cannot answer; no vote fields', async () => {
    await assertFails(as('bad').collection('questions/q1/answers').add({ authorUid: 'bad', body: 'x' }));
    await assertFails(as('carol').collection('questions/q1/answers').add({ authorUid: 'bob', body: 'x' }));
    await assertFails(as('carol').collection('questions/q1/answers').add({ authorUid: 'carol', body: 'x', voteScore: 99 }));
  });

  it('the author edits the body only; votes are server-only, even on your own answer', async () => {
    await assertSucceeds(as('bob').doc('questions/q1/answers/a1').update({ body: 'Lower D a bit' }));
    await assertFails(as('bob').doc('questions/q1/answers/a1').update({ voteScore: 10 }));
    await assertFails(as('bob').doc('questions/q1/answers/a1/votes/bob').set({ value: 1 }));
    await assertFails(as('carol').doc('questions/q1/answers/a1/votes/carol').set({ value: 1 }));
  });
});
