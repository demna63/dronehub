import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp } from 'firebase/firestore';
import { createRulesEnv, seed } from './rulesEnv';

let env: RulesTestEnvironment;

beforeAll(async () => { env = await createRulesEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const moderator = (uid: string) => env.authenticatedContext(uid, { moderator: true }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

const profile = (uid: string, extra: Record<string, unknown> = {}) => ({ id: uid, name: uid, ...extra });

const spot = (authorId: string, extra: Record<string, unknown> = {}) => ({
  name: 'Lisi field', description: '', lat: 41.73, lng: 44.73, type: 'field',
  disciplines: ['freestyle'], hazards: ['trees'], permission: 'public', access: 'open',
  visibility: 'public', authorId, moderationStatus: 'approved', ...extra,
});

const at = (ms: number) => Timestamp.fromMillis(Date.now() + ms);
const H = 3_600_000;

const event = (hostUid: string, extra: Record<string, unknown> = {}) => ({
  hostUid, title: 'Sunday flight', description: '', spotId: 'approved',
  startsAt: at(H), endsAt: at(3 * H), level: 'all', capacity: 10, status: 'scheduled', ...extra,
});

beforeEach(async () => {
  await seed(env, {
    'users/newbie': profile('newbie'),
    'users/pilot': profile('pilot', { trustLevel: 1 }),
    'users/bad': profile('bad', { trustLevel: 2, restricted: true }),
    'spots/approved': spot('pilot'),
    'spots/members': spot('pilot', { visibility: 'members' }),
    'spots/pending': spot('newbie', { moderationStatus: 'pending' }),
  });
});

// =============================================================================
describe('spots: create', () => {
  it('trust 1+ publishes directly', async () => {
    await assertSucceeds(as('pilot').collection('spots').add(spot('pilot')));
    await assertFails(as('pilot').collection('spots').add(spot('pilot', { moderationStatus: 'pending' })));
  });

  it('a trust 0 pin goes to pending, never straight to approved', async () => {
    await assertSucceeds(as('newbie').collection('spots').add(spot('newbie', { moderationStatus: 'pending' })));
    await assertFails(as('newbie').collection('spots').add(spot('newbie')));
  });

  it('an account without a profile is trust 0', async () => {
    await assertFails(as('ghost').collection('spots').add(spot('ghost')));
    await assertSucceeds(as('ghost').collection('spots').add(spot('ghost', { moderationStatus: 'pending' })));
  });

  it('a restricted account cannot create a spot, whatever its trust', async () => {
    await assertFails(as('bad').collection('spots').add(spot('bad')));
    await assertFails(as('bad').collection('spots').add(spot('bad', { moderationStatus: 'pending' })));
  });

  it('nobody files a pin for someone else or writes the geohash', async () => {
    await assertFails(as('pilot').collection('spots').add(spot('newbie')));
    await assertFails(as('pilot').collection('spots').add(spot('pilot', { geohash: 'szrg' })));
  });

  it.each([
    ['unknown type', { type: 'volcano' }],
    ['unknown hazard', { hazards: ['dragons'] }],
    ['unknown discipline', { disciplines: ['drifting'] }],
    ['unknown permission', { permission: 'whatever' }],
    ['unknown visibility', { visibility: 'secret' }],
    ['seven photos', { photos: Array(7).fill('https://x/y.jpg') }],
    ['a non-string photo', { photos: [42] }],
    ['a javascript: photo', { photos: ['javascript:alert(document.domain)'] }],
    ['a data: photo', { photos: ['https://x/ok.jpg', 'data:text/html,<script>1</script>'] }],
    ['a plain http photo', { photos: ['http://x/y.jpg'] }],
    ['an unknown field', { phone: '+995555000000' }],
    ['latitude out of range', { lat: 91 }],
  ])('refuses %s', async (_label, patch) => {
    await assertFails(as('pilot').collection('spots').add(spot('pilot', patch)));
  });
});

// =============================================================================
describe('spots: read', () => {
  it('anonymous visitors see approved public pins only', async () => {
    await assertSucceeds(anon().doc('spots/approved').get());
    await assertFails(anon().doc('spots/members').get());
    await assertFails(anon().doc('spots/pending').get());
    await assertSucceeds(anon().collection('spots')
      .where('moderationStatus', '==', 'approved').where('visibility', '==', 'public').get());
    await assertFails(anon().collection('spots').get());
  });

  it('members see members-only pins; a pending pin only its author and moderators', async () => {
    await assertSucceeds(as('pilot').doc('spots/members').get());
    await assertFails(as('pilot').doc('spots/pending').get());
    await assertSucceeds(as('newbie').doc('spots/pending').get());
    await assertSucceeds(moderator('mod').doc('spots/pending').get());
    await assertSucceeds(as('pilot').collection('spots').where('moderationStatus', '==', 'approved').get());
    await assertSucceeds(moderator('mod').collection('spots').where('moderationStatus', '==', 'pending').get());
  });
});

// =============================================================================
describe('spots: update and moderation', () => {
  it('a new account edits its pin only while pending', async () => {
    await assertSucceeds(as('newbie').doc('spots/pending').update({ name: 'Renamed' }));
    await seed(env, { 'spots/pending': spot('newbie', { moderationStatus: 'approved' }) });
    await assertFails(as('newbie').doc('spots/pending').update({ lat: 42 }));
  });

  it('the author cannot approve their own pin or set the geohash', async () => {
    await assertFails(as('newbie').doc('spots/pending').update({ moderationStatus: 'approved' }));
    await assertFails(as('pilot').doc('spots/approved').update({ geohash: 'szrg' }));
  });

  it('a moderator approves or rejects, and touches nothing else', async () => {
    await assertSucceeds(moderator('mod').doc('spots/pending').update({ moderationStatus: 'approved', moderatedBy: 'mod' }));
    await assertFails(moderator('mod').doc('spots/approved').update({ moderationStatus: 'rejected', moderatedBy: 'mod', name: 'x' }));
    await assertFails(moderator('mod').doc('spots/approved').update({ moderationStatus: 'rejected', moderatedBy: 'someone' }));
    await assertFails(as('pilot').doc('spots/pending').update({ moderationStatus: 'approved', moderatedBy: 'pilot' }));
  });
});

// =============================================================================
describe('spot notes', () => {
  const note = (authorId: string) => ({ authorId, text: 'Wind from the north after 5pm' });

  it('a member adds a note to an approved spot only', async () => {
    await assertSucceeds(as('newbie').collection('spots/approved/notes').add(note('newbie')));
    await assertFails(as('pilot').collection('spots/pending/notes').add(note('pilot')));
    await assertFails(anon().collection('spots/approved/notes').add(note('x')));
  });

  it('restricted accounts and impostors cannot write notes', async () => {
    await assertFails(as('bad').collection('spots/approved/notes').add(note('bad')));
    await assertFails(as('pilot').collection('spots/approved/notes').add(note('newbie')));
  });

  it('notes are readable where the spot is', async () => {
    await seed(env, { 'spots/members/notes/n1': note('pilot'), 'spots/approved/notes/n1': note('pilot') });
    await assertSucceeds(anon().doc('spots/approved/notes/n1').get());
    await assertFails(anon().doc('spots/members/notes/n1').get());
    await assertSucceeds(as('newbie').collection('spots/members/notes').get());
  });

  it('the author edits; the author or a moderator deletes', async () => {
    await seed(env, { 'spots/approved/notes/n1': note('newbie'), 'spots/approved/notes/n2': note('newbie') });
    await assertSucceeds(as('newbie').doc('spots/approved/notes/n1').update({ text: 'Updated' }));
    await assertFails(as('pilot').doc('spots/approved/notes/n1').update({ text: 'Hijack' }));
    await assertFails(as('pilot').doc('spots/approved/notes/n1').delete());
    await assertSucceeds(moderator('mod').doc('spots/approved/notes/n1').delete());
    await assertSucceeds(as('newbie').doc('spots/approved/notes/n2').delete());
  });
});

// =============================================================================
describe('events: create', () => {
  it('trust 1 hosts on an approved spot', async () => {
    await assertSucceeds(as('pilot').collection('events').add(event('pilot', { coHostUids: ['newbie'] })));
  });

  it('trust 0 cannot host', async () => {
    await assertFails(as('newbie').collection('events').add(event('newbie')));
  });

  it('restricted accounts cannot host, whatever their trust', async () => {
    await assertFails(as('bad').collection('events').add(event('bad')));
  });

  it('refuses a pending or missing spot', async () => {
    await assertFails(as('pilot').collection('events').add(event('pilot', { spotId: 'pending' })));
    await assertFails(as('pilot').collection('events').add(event('pilot', { spotId: 'nope' })));
  });

  it.each([
    ['another host', { hostUid: 'newbie' }],
    ['a past start', { startsAt: at(-60_000) }],
    ['an end before the start', { endsAt: at(H / 2) }],
    ['longer than 12 hours', { endsAt: at(14 * H) }],
    ['an unknown level', { level: 'pro' }],
    ['capacity 1', { capacity: 1 }],
    ['capacity 101', { capacity: 101 }],
    ['four co-hosts', { coHostUids: ['a', 'b', 'c', 'd'] }],
    ['the host as a co-host', { coHostUids: ['pilot'] }],
    ['status completed', { status: 'completed' }],
    ['a goingCount', { goingCount: 0 }],
  ])('refuses %s', async (_label, patch) => {
    await assertFails(as('pilot').collection('events').add(event('pilot', patch)));
  });

  it('capacity is optional (no limit)', async () => {
    const { capacity: _omit, ...uncapped } = event('pilot');
    expect(_omit).toBe(10);
    await assertSucceeds(as('pilot').collection('events').add(uncapped));
  });
});

// =============================================================================
describe('events: update', () => {
  beforeEach(async () => { await seed(env, { 'events/e1': event('pilot') }); });

  it('the host edits text, level and co-hosts, or cancels', async () => {
    await assertSucceeds(as('pilot').doc('events/e1').update({ title: 'New title', level: 'beginner', coHostUids: ['newbie'] }));
    await assertSucceeds(as('pilot').doc('events/e1').update({ status: 'cancelled' }));
  });

  it.each([
    ['time', { startsAt: at(2 * H) }],
    ['end', { endsAt: at(4 * H) }],
    ['place', { spotId: 'members' }],
    ['capacity', { capacity: 3 }],
    ['completion', { status: 'completed' }],
    ['counters', { goingCount: 5 }],
  ])('the host cannot change %s', async (_label, patch) => {
    await assertFails(as('pilot').doc('events/e1').update(patch));
  });

  it('a cancelled or completed flight is frozen', async () => {
    await seed(env, { 'events/e1': event('pilot', { status: 'completed' }) });
    await assertFails(as('pilot').doc('events/e1').update({ title: 'x' }));
  });

  it('nobody else edits it', async () => {
    await assertFails(as('newbie').doc('events/e1').update({ title: 'x' }));
  });
});

// =============================================================================
describe('RSVPs and check-ins are server-only', () => {
  beforeEach(async () => {
    await seed(env, { 'events/e1': event('pilot'), 'events/e1/rsvps/newbie': { status: 'going' } });
  });

  it('a pilot cannot RSVP from the client — not for themselves, not for others', async () => {
    await assertFails(as('newbie').doc('events/e1/rsvps/newbie').set({ status: 'going' }));
    await assertFails(as('newbie').doc('events/e1/rsvps/pilot').set({ status: 'going' }));
    await assertFails(as('newbie').doc('events/e1/rsvps/newbie').update({ status: 'cancelled' }));
  });

  it.each([
    ['checkedIn', { checkedIn: true }],
    ['confirmedBy', { confirmedBy: 'pilot' }],
    ['counted', { counted: true }],
  ])('nobody writes %s — not even the host', async (_label, patch) => {
    await assertFails(as('newbie').doc('events/e1/rsvps/newbie').update(patch));
    await assertFails(as('pilot').doc('events/e1/rsvps/newbie').update(patch));
  });

  it('the list is visible to signed-in members only', async () => {
    await assertSucceeds(as('pilot').collection('events/e1/rsvps').get());
    await assertFails(anon().collection('events/e1/rsvps').get());
  });
});
