import { describe, expect, it } from 'vitest';
import {
  LIMITS, buildSpecDeepLink, buildSpecFromHash, decodeBuildSpec, encodeBuildSpec, validateBuildSpec, type BuildSpecV1,
} from './buildSpec';

const spec: BuildSpecV1 = {
  v: 1, firmware: 'betaflight', firmwareVersion: '4.5.1',
  frame: { sizeInch: 5, type: 'freestyle', weightG: 650 },
  motor: { stator: '2207', kv: 1950 },
  prop: { diameterInch: 5.1, pitch: 3.6, blades: 3 },
  battery: { cells: 6, mah: 1300 },
  fc: { mcu: 'STM32F722', gyro: 'ICM42688P' },
  esc: { protocol: 'DSHOT600', pwmKhz: 48 },
  vtx: { model: 'Rush Tank Ultimate', region: 'EU' },
};

describe('validateBuildSpec', () => {
  it('accepts a full spec unchanged', () => {
    expect(validateBuildSpec(spec)).toEqual({ ok: true, value: spec });
  });

  it('accepts the minimum, trims, drops unknown keys and empty optionals', () => {
    const r = validateBuildSpec({
      v: 1, firmware: 'inav', frame: { sizeInch: '7', type: 'long-range' }, motor: { stator: ' 2806.5 ', kv: 1300 },
      prop: { diameterInch: 7, pitch: 3.5, blades: 2 }, battery: { cells: 6 }, fc: { mcu: '' }, esc: {}, vtx: {},
      evil: '<script>', frameExtra: 1,
    });
    expect(r).toEqual({ ok: true, value: {
      v: 1, firmware: 'inav', frame: { sizeInch: 7, type: 'long-range' }, motor: { stator: '2806.5', kv: 1300 },
      prop: { diameterInch: 7, pitch: 3.5, blades: 2 }, battery: { cells: 6 }, fc: {}, esc: {}, vtx: {},
    } });
  });

  it.each([
    ['wrong version', { v: 2 }, 'v'],
    ['unknown firmware', { firmware: 'ardupilot' }, 'firmware'],
    ['bad firmware version', { firmwareVersion: '4.x' }, 'firmwareVersion'],
    ['frame too big', { frame: { ...spec.frame, sizeInch: 40 } }, 'frame.sizeInch'],
    ['unknown frame type', { frame: { ...spec.frame, type: 'hexa' } }, 'frame.type'],
    ['stator not digits', { motor: { stator: 'big', kv: 1950 } }, 'motor.stator'],
    ['fractional kv', { motor: { stator: '2207', kv: 1950.5 } }, 'motor.kv'],
    ['one blade', { prop: { ...spec.prop, blades: 1 } }, 'prop.blades'],
    ['20 cells', { battery: { cells: 20 } }, 'battery.cells'],
    ['NaN pwm', { esc: { pwmKhz: 'fast' } }, 'esc.pwmKhz'],
    ['long text', { vtx: { model: 'x'.repeat(LIMITS.textMax + 1) } }, 'vtx.model'],
    ['missing motor', { motor: undefined }, 'motor.stator'],
  ])('rejects %s', (_l, patch, field) => {
    const r = validateBuildSpec({ ...spec, ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain(field);
  });

  it.each([null, 'spec', 42, []])('rejects a non-object (%s)', (input) => {
    expect(validateBuildSpec(input)).toEqual({ ok: false, errors: ['spec'] });
  });
});

describe('encode / decode', () => {
  it('round-trips, Georgian text included, URL-safe', () => {
    const withKa = { ...spec, vtx: { model: 'ქართული VTX', region: 'EU' } };
    const encoded = encodeBuildSpec(withKa);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeBuildSpec(encoded)).toEqual({ ok: true, value: withKa });
  });

  it('a full spec stays well under the size cap', () => {
    expect(encodeBuildSpec(spec).length).toBeLessThan(LIMITS.encodedMax / 2);
  });

  it.each([
    ['empty', '', 'empty'],
    ['oversized', 'A'.repeat(LIMITS.encodedMax + 1), 'too-large'],
    ['not base64url', 'abc+/=', 'bad-encoding'],
    ['invalid UTF-8', 'gICA', 'bad-encoding'],
    ['not JSON', Buffer.from('hello').toString('base64url'), 'bad-json'],
    ['future version', Buffer.from(JSON.stringify({ ...spec, v: 2 })).toString('base64url'), 'unsupported-version'],
    ['invalid spec', Buffer.from(JSON.stringify({ ...spec, prop: { blades: 99 } })).toString('base64url'), 'invalid'],
  ])('%s → safe error, no throw', (_l, input, error) => {
    const r = decodeBuildSpec(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe(error);
  });

  it('JSON with a prototype-pollution key is harmless', () => {
    const r = decodeBuildSpec(Buffer.from(`{"__proto__":{"polluted":1},${JSON.stringify(spec).slice(1)}`).toString('base64url'));
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('deep links', () => {
  it('puts the spec in the fragment and reads it back', () => {
    const url = buildSpecDeepLink('pid', spec);
    expect(url.startsWith('https://pid-dronehub.ge/#build=')).toBe(true);
    expect(buildSpecFromHash(new URL(url).hash)).toEqual({ ok: true, value: spec });
    expect(buildSpecDeepLink('vtx', spec).startsWith('https://vtx-dronehub.web.app/#build=')).toBe(true);
  });

  it('a hash without build= is "empty"', () => {
    expect(buildSpecFromHash('#tab=filters')).toEqual({ ok: false, error: 'empty' });
  });
});
