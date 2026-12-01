import { describe, expect, it } from 'vitest';
import { TUNE_MAX_BYTES, checkTune, firmwareVersionFromHeader } from './tune';

describe('tune', () => {
  it.each([
    ['# Betaflight / STM32F7X2 (S7X2) 4.5.1 Jan  1 2025 / 12:00:00 (abc) MSP API: 1.46', '4.5.1'],
    ['# INAV/SPEEDYBEEF405V3 7.1.2 Mar 10 2024 / 10:00:00 (def)', '7.1.2'],
    ['# version\n# Betaflight / STM32F405 (S405) 4.4 Jan 1', '4.4'],
    ['set gyro_lpf1_static_hz = 0', undefined],
  ])('reads the firmware version from %s', (text, version) => {
    expect(firmwareVersionFromHeader(text)).toBe(version);
  });

  it('accepts a text dump and rejects empty, oversized and binary input', () => {
    expect(checkTune('# Betaflight / X 4.5.0\nset a = 1')).toEqual({ ok: true, firmwareVersion: '4.5.0' });
    expect(checkTune('   ')).toEqual({ ok: false, error: 'empty' });
    expect(checkTune('a'.repeat(TUNE_MAX_BYTES + 1))).toEqual({ ok: false, error: 'too-large' });
    expect(checkTune('ok\u0000bin')).toEqual({ ok: false, error: 'binary' });
  });

  it('counts bytes, not characters (Georgian is 3 bytes each)', () => {
    expect(checkTune('ა'.repeat(Math.floor(TUNE_MAX_BYTES / 3) + 1))).toEqual({ ok: false, error: 'too-large' });
  });
});
