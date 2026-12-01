import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, clearEmulator, functionsModule, userStats } from './adminEnv';

interface QaModule {
  acceptAnswer: (db: unknown, i: { questionId: string; answerId: string | null; callerUid: string }) => Promise<{ creditedUid: string | null; changed: boolean }>;
  releaseAcceptedOnDelete: (db: unknown, i: { questionId: string; answerId: string | null }) => Promise<string>;
  voteAnswer: (db: unknown, i: { questionId: string; answerId: string; voterUid: string; value: number }) => Promise<{ voteScore: number; voteCount: number }>;
  recountAnswers: (db: unknown, questionId: string) => Promise<number>;
}
const qa = functionsModule<QaModule>('reputation/qa.js');

const accepted = async (uid: string) => (await userStats(uid)).learn?.acceptedAnswers ?? 0;
const reasonOf = async (p: Promise<unknown>) => { try { await p; return 'resolved'; } catch (e) { return (e as { details?: { reason?: string } }).details?.reason; } };
const accept = (answerId: string | null, callerUid = 'asker') => qa.acceptAnswer(adminDb, { questionId: 'q1', answerId, callerUid });

beforeEach(async () => {
  await clearEmulator();
  await Promise.all([
    ...['asker', 'bob', 'carol', 'newbie'].map((uid) => adminDb.doc(`users/${uid}`).set({ id: uid, ...(uid === 'newbie' ? {} : { trustLevel: 1 }) })),
    adminDb.doc('questions/q1').set({ authorUid: 'asker', title: 'Propwash', body: 'x', lang: 'ka', status: 'open' }),
    adminDb.doc('questions/q1/answers/a_bob').set({ authorUid: 'bob', body: 'Lower D' }),
    adminDb.doc('questions/q1/answers/a_carol').set({ authorUid: 'carol', body: 'RPM filter' }),
    adminDb.doc('questions/q1/answers/a_self').set({ authorUid: 'asker', body: 'Fixed it myself' }),
  ]);
});

describe('acceptAnswer', () => {
  it('credits the answer author once, even when delivered twice or concurrently', async () => {
    await Promise.all([accept('a_bob'), accept('a_bob'), accept('a_bob')]);
    expect(await accept('a_bob')).toMatchObject({ creditedUid: 'bob', changed: false });
    expect(await accepted('bob')).toBe(1);
    expect((await adminDb.doc('questions/q1').get()).data()).toMatchObject({ acceptedAnswerId: 'a_bob', status: 'answered' });
  });

  it('changing the accepted answer moves −1 / +1', async () => {
    await accept('a_bob');
    await accept('a_carol');
    expect([await accepted('bob'), await accepted('carol')]).toEqual([0, 1]);
  });

  it('accepting your own answer marks it solved but credits nobody', async () => {
    await accept('a_bob');
    expect((await accept('a_self')).creditedUid).toBeNull();
    expect([await accepted('bob'), await accepted('asker')]).toEqual([0, 0]);
    expect((await adminDb.doc('questions/q1').get()).get('status')).toBe('answered');
  });

  it('un-accepting takes the credit back and reopens', async () => {
    await accept('a_bob');
    await accept(null);
    expect(await accepted('bob')).toBe(0);
    expect((await adminDb.doc('questions/q1').get()).get('status')).toBe('open');
  });

  it('only the question author accepts; never on a closed question or a missing answer', async () => {
    expect(await reasonOf(accept('a_bob', 'carol'))).toBe('not-question-author');
    expect(await reasonOf(accept('nope'))).toBe('answer-not-found');
    await adminDb.doc('questions/q1').update({ status: 'closed' });
    expect(await reasonOf(accept('a_bob'))).toBe('question-closed');
  });

  it('deleting the accepted answer (or the question) takes the credit back, once', async () => {
    await accept('a_bob');
    await adminDb.doc('questions/q1/answers/a_bob').delete();
    expect(await qa.releaseAcceptedOnDelete(adminDb, { questionId: 'q1', answerId: 'a_bob' })).toBe('released');
    expect(await qa.releaseAcceptedOnDelete(adminDb, { questionId: 'q1', answerId: 'a_bob' })).not.toBe('released');
    expect(await accepted('bob')).toBe(0);
    await accept('a_carol');
    await adminDb.doc('questions/q1').delete();
    await qa.releaseAcceptedOnDelete(adminDb, { questionId: 'q1', answerId: null });
    expect(await accepted('carol')).toBe(0);
  });

  it('deleting a different answer leaves the credit alone', async () => {
    await accept('a_bob');
    expect(await qa.releaseAcceptedOnDelete(adminDb, { questionId: 'q1', answerId: 'a_carol' })).toBe('unaffected');
    expect(await accepted('bob')).toBe(1);
  });

  it('writes a dated ledger entry for last12m', async () => {
    await accept('a_bob');
    expect((await adminDb.doc('reputationLedger/accepted_q1').get()).data()).toMatchObject({ kind: 'accepted', uid: 'bob', pillar: 'learn' });
  });
});

describe('voteAnswer', () => {
  const vote = (voterUid: string, value: number, answerId = 'a_bob') => qa.voteAnswer(adminDb, { questionId: 'q1', answerId, voterUid, value });

  it('weights by trust level and replaces a re-vote', async () => {
    await vote('carol', 1);   // trust 1 → 1
    await vote('newbie', 1);  // trust 0 → 0.5
    expect(await vote('newbie', -1)).toEqual({ voteScore: 0.5, voteCount: 2 });
    expect(await vote('newbie', 0)).toEqual({ voteScore: 1, voteCount: 1 });
  });

  it('a vote sent three times at once counts once', async () => {
    await Promise.all([vote('carol', 1), vote('carol', 1), vote('carol', 1)]);
    expect((await adminDb.doc('questions/q1/answers/a_bob').get()).data()).toMatchObject({ voteScore: 1, voteCount: 1 });
  });

  it('never on your own answer; never from a restricted account', async () => {
    expect(await reasonOf(vote('bob', 1))).toBe('own-content');
    await adminDb.doc('users/carol').update({ restricted: true });
    expect(await reasonOf(vote('carol', 1))).toBe('restricted');
  });
});

describe('answersCount', () => {
  it('is recounted, so re-delivery cannot drift it', async () => {
    expect(await qa.recountAnswers(adminDb, 'q1')).toBe(3);
    expect(await qa.recountAnswers(adminDb, 'q1')).toBe(3);
    expect((await adminDb.doc('questions/q1').get()).get('answersCount')).toBe(3);
  });
});
