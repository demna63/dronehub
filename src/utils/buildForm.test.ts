import { describe, expect, it } from 'vitest';
import { EMPTY_SPEC_FORM, partsFromRows, specFromForm, specToForm } from './buildForm';

const filled = { ...EMPTY_SPEC_FORM, sizeInch: '5', stator: '2207', kv: '1950', propDiameter: '5.1', propPitch: '3.6', cells: '6' };

describe('buildForm', () => {
  it('an untouched spec is optional (null, no errors)', () => {
    expect(specFromForm(EMPTY_SPEC_FORM)).toEqual({ spec: null, errors: [] });
  });

  it('a filled spec validates and round-trips through the form', () => {
    const { spec, errors } = specFromForm(filled);
    expect(errors).toEqual([]);
    expect(spec).toMatchObject({ v: 1, frame: { sizeInch: 5, type: 'freestyle' }, motor: { stator: '2207', kv: 1950 }, prop: { blades: 3 } });
    expect(specFromForm(specToForm(spec ?? undefined)).spec).toEqual(spec);
  });

  it('a half-filled spec reports the missing fields', () => {
    expect(specFromForm({ ...EMPTY_SPEC_FORM, sizeInch: '5' }).errors).toEqual(expect.arrayContaining(['motor.stator', 'motor.kv', 'battery.cells']));
  });

  it('parts: empty rows dropped, half rows flagged, text normalised', () => {
    expect(partsFromRows([
      { category: 'frame', brand: ' ImpulseRC ', model: 'Apex  5', note: '' },
      { category: 'motors', brand: '', model: '', note: '' },
      { category: 'fc', brand: 'SpeedyBee', model: '', note: '' },
    ])).toEqual({ parts: [{ category: 'frame', brand: 'ImpulseRC', model: 'Apex 5' }], badRows: [2] });
  });
});
