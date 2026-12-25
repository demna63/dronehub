import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { REPUTATION, voteWeight } from './reputation';

/**
 * firestore.rules restates the reputation enums (it cannot import JSON). If the
 * two drift, the UI offers a region the rules then refuse — or the rules accept
 * a value the UI cannot render.
 */
const rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8');

const rulesList = (fn: string): string[] => {
  const body = rules.match(new RegExp(`function ${fn}\\(\\)\\s*\\{\\s*return \\[([^\\]]*)\\]`));
  expect(body, `function ${fn}() not found in firestore.rules`).not.toBeNull();
  return [...body![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

describe('reputation config mirrors firestore.rules', () => {
  it('regions', () => expect(rulesList('regionIds')).toEqual([...REPUTATION.regions]));
  it('disciplines', () => expect(rulesList('disciplineIds')).toEqual([...REPUTATION.disciplines]));
  it('radio protocols', () => expect(rulesList('radioProtocolIds')).toEqual([...REPUTATION.radioProtocols]));
  it('spot types', () => expect(rulesList('spotTypeIds')).toEqual([...REPUTATION.fly.spotTypes]));
  it('spot hazards', () => expect(rulesList('spotHazardIds')).toEqual([...REPUTATION.fly.spotHazards]));
  it('spot permissions', () => expect(rulesList('spotPermissionIds')).toEqual([...REPUTATION.fly.spotPermissions]));
  it('spot visibility', () => expect(rulesList('spotVisibilityIds')).toEqual([...REPUTATION.fly.spotVisibility]));
  it('event levels', () => expect(rulesList('eventLevelIds')).toEqual([...REPUTATION.fly.eventLevels]));
  it('fly limits', () => {
    const f = REPUTATION.fly;
    expect(rules).toContain(`photosOk() {\n      let d = request.resource.data;\n      return !('photos' in d) || photoListOk(d.photos, ${f.spotMaxPhotos})`);
    expect(rules).toContain(`request.resource.data.text.size() <= ${f.noteMaxLength}`);
    expect(rules).toContain(`request.resource.data.capacity >= ${f.eventCapacity.min}`);
    expect(rules).toContain(`request.resource.data.capacity <= ${f.eventCapacity.max}`);
    expect(rules).toContain(`duration.value(${f.eventMaxDurationHours}, 'h')`);
    expect(rules).toContain(`d.coHostUids.size() <= ${f.eventMaxCoHosts}`);
    expect(rules).toContain(`myTrustLevel() >= ${f.minTrustToPublishSpot} ? 'approved' : 'pending'`);
    expect(rules).toContain(`myTrustLevel() >= ${f.minTrustToHostEvent}\n`);
  });
  it('review rating range', () => {
    expect(rules).toContain(`request.resource.data.rating >= ${REPUTATION.reviewRating.min}`);
    expect(rules).toContain(`request.resource.data.rating <= ${REPUTATION.reviewRating.max}`);
  });
});

describe('the functions read the same file', () => {
  it('is the object the SPA sees', () => {
    const req = createRequire(import.meta.url);
    expect(req('../../functions/config/reputation.json')).toMatchObject({
      voteWeightByTrustLevel: REPUTATION.voteWeightByTrustLevel,
      checkIn: REPUTATION.checkIn,
    });
  });
});

describe('voteWeight', () => {
  it('halves a new account and counts everyone else fully', () => {
    expect(voteWeight(0)).toBe(0.5);
    expect([1, 2, 3].map(voteWeight)).toEqual([1, 1, 1]);
  });

  it('treats a missing or unknown level as new', () => {
    expect(voteWeight(undefined)).toBe(0.5);
    expect(voteWeight(7)).toBe(0.5);
  });
});

describe('every enum value has a label in both languages', () => {
  it.each([
    ['region_', REPUTATION.regions],
    ['discipline_', REPUTATION.disciplines],
    ['protocol_', REPUTATION.radioProtocols],
    ['spot_type_', REPUTATION.fly.spotTypes],
    ['hazard_', REPUTATION.fly.spotHazards],
    ['spot_permission_', REPUTATION.fly.spotPermissions],
    ['spot_visibility_', REPUTATION.fly.spotVisibility],
    ['event_level_', REPUTATION.fly.eventLevels],
  ])('%s*', async (prefix, ids) => {
    const { translations } = await import('../utils/translations');
    for (const lang of ['ka', 'en'] as const) {
      const table = translations[lang] as Record<string, string>;
      for (const id of ids) expect(table[`${prefix}${id}`], `${lang}: ${prefix}${id}`).toBeTruthy();
    }
  });

  it('trust levels 0–3', async () => {
    const { translations } = await import('../utils/translations');
    for (const lang of ['ka', 'en'] as const) {
      const table = translations[lang] as Record<string, string>;
      for (const level of [0, 1, 2, 3]) expect(table[`trust_${level}`]).toBeTruthy();
    }
  });
});
