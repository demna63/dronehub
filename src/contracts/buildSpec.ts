/**
 * BuildSpec v1 — the contract between dronehub.ge and the DroneHub tools
 * (pid-dronehub.ge, vtx-dronehub.web.app).
 *
 * dronehub.ge stores a build's description and hands it to a tool through a
 * deep link; the tool does all calculation. This file holds ONLY the shape,
 * its validator and the link encoding — no PID, filter, rate or VTX logic.
 *
 * Self-contained on purpose (no imports, no dependencies), so the same file
 * can be copied into the tool repos. Bump `v` for any incompatible change and
 * keep decoding older versions.
 */

export const BUILD_SPEC_VERSION = 1 as const;

export const FIRMWARES = ['betaflight', 'inav'] as const;
export const FRAME_TYPES = ['freestyle', 'cinewhoop', 'long-range', 'racing', 'x-class', 'other'] as const;

export type Firmware = (typeof FIRMWARES)[number];
export type FrameType = (typeof FRAME_TYPES)[number];

export interface BuildSpecV1 {
  v: 1;
  firmware: Firmware;
  /** e.g. "4.5.1" */
  firmwareVersion?: string;
  frame: { sizeInch: number; type: FrameType; weightG?: number };
  /** stator as printed, e.g. "2207"; kv in rpm/V */
  motor: { stator: string; kv: number };
  prop: { diameterInch: number; pitch: number; blades: number };
  battery: { cells: number; mah?: number };
  fc: { mcu?: string; gyro?: string };
  /** protocol e.g. "DSHOT600"; pwmKhz = ESC PWM frequency */
  esc: { protocol?: string; pwmKhz?: number };
  vtx: { model?: string; region?: string };
}

export type BuildSpec = BuildSpecV1;

/** Bounds a real multirotor fits in; anything outside is a typo or an attack. */
export const LIMITS = {
  sizeInch: [1, 15],
  weightG: [10, 25_000],
  kv: [100, 60_000],
  propDiameterInch: [1, 15],
  propPitch: [0.5, 10],
  blades: [2, 8],
  cells: [1, 14],
  mah: [100, 50_000],
  pwmKhz: [8, 192],
  textMax: 40,
  /** Longest accepted encoded payload (characters). A full spec is ~400. */
  encodedMax: 2048,
} as const;

export type ValidationResult =
  | { ok: true; value: BuildSpecV1 }
  | { ok: false; errors: string[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Validate and normalise unknown input (form state, a decoded link, JSON).
 * Unknown keys are dropped; strings are trimmed; empty optional strings are
 * omitted. Errors are field paths ("prop.blades"), never the offending value.
 */
export const validateBuildSpec = (input: unknown): ValidationResult => {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ['spec'] };

  const num = (obj: unknown, key: string, path: string, [min, max]: readonly [number, number], opts: { int?: boolean; optional?: boolean } = {}) => {
    const raw = isObject(obj) ? obj[key] : undefined;
    if (raw === undefined || raw === null || raw === '') {
      if (!opts.optional) errors.push(path);
      return undefined;
    }
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n < min || n > max || (opts.int && !Number.isInteger(n))) {
      errors.push(path);
      return undefined;
    }
    return n;
  };

  const text = (obj: unknown, key: string, path: string, opts: { optional?: boolean; pattern?: RegExp } = {}) => {
    const raw = isObject(obj) ? obj[key] : undefined;
    const s = typeof raw === 'string' ? raw.trim() : raw === undefined || raw === null ? '' : null;
    if (s === null || s.length > LIMITS.textMax || (s !== '' && opts.pattern && !opts.pattern.test(s))) {
      errors.push(path);
      return undefined;
    }
    if (s === '') {
      if (!opts.optional) errors.push(path);
      return undefined;
    }
    return s;
  };

  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], path: string): T | undefined => {
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
    errors.push(path);
    return undefined;
  };

  if (input.v !== BUILD_SPEC_VERSION) errors.push('v');
  const firmware = oneOf(input.firmware, FIRMWARES, 'firmware');
  const firmwareVersion = text(input, 'firmwareVersion', 'firmwareVersion', { optional: true, pattern: /^\d+\.\d+(\.\d+)?$/ });

  const f = input.frame;
  const frame = {
    sizeInch: num(f, 'sizeInch', 'frame.sizeInch', LIMITS.sizeInch),
    type: oneOf(isObject(f) ? f.type : undefined, FRAME_TYPES, 'frame.type'),
    weightG: num(f, 'weightG', 'frame.weightG', LIMITS.weightG, { optional: true }),
  };
  const m = input.motor;
  const motor = {
    stator: text(m, 'stator', 'motor.stator', { pattern: /^\d{4}(\.\d)?$/ }),
    kv: num(m, 'kv', 'motor.kv', LIMITS.kv, { int: true }),
  };
  const p = input.prop;
  const prop = {
    diameterInch: num(p, 'diameterInch', 'prop.diameterInch', LIMITS.propDiameterInch),
    pitch: num(p, 'pitch', 'prop.pitch', LIMITS.propPitch),
    blades: num(p, 'blades', 'prop.blades', LIMITS.blades, { int: true }),
  };
  const b = input.battery;
  const battery = {
    cells: num(b, 'cells', 'battery.cells', LIMITS.cells, { int: true }),
    mah: num(b, 'mah', 'battery.mah', LIMITS.mah, { int: true, optional: true }),
  };
  const fc = { mcu: text(input.fc, 'mcu', 'fc.mcu', { optional: true }), gyro: text(input.fc, 'gyro', 'fc.gyro', { optional: true }) };
  const esc = {
    protocol: text(input.esc, 'protocol', 'esc.protocol', { optional: true }),
    pwmKhz: num(input.esc, 'pwmKhz', 'esc.pwmKhz', LIMITS.pwmKhz, { optional: true }),
  };
  const vtx = { model: text(input.vtx, 'model', 'vtx.model', { optional: true }), region: text(input.vtx, 'region', 'vtx.region', { optional: true }) };

  for (const [name, value] of [['frame', f], ['motor', m], ['prop', p], ['battery', b]] as const) {
    if (!isObject(value) && !errors.some((e) => e.startsWith(`${name}.`))) errors.push(name);
  }
  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };

  const compact = <T extends Record<string, unknown>>(o: T): T =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

  return {
    ok: true,
    value: {
      v: 1,
      firmware: firmware as Firmware,
      ...(firmwareVersion ? { firmwareVersion } : {}),
      frame: compact(frame) as BuildSpecV1['frame'],
      motor: motor as BuildSpecV1['motor'],
      prop: prop as BuildSpecV1['prop'],
      battery: compact(battery) as BuildSpecV1['battery'],
      fc: compact(fc),
      esc: compact(esc),
      vtx: compact(vtx),
    },
  };
};

// ---------------------------------------------------------------------------
// base64url (UTF-8 safe, no padding) — works in browsers and Node 16+
// ---------------------------------------------------------------------------

const toBase64Url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (encoded: string): string => {
  const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
};

export const encodeBuildSpec = (spec: BuildSpecV1): string => toBase64Url(JSON.stringify(spec));

export type DecodeResult =
  | { ok: true; value: BuildSpecV1 }
  | { ok: false; error: 'empty' | 'too-large' | 'bad-encoding' | 'bad-json' | 'unsupported-version' | 'invalid'; fields?: string[] };

/** Never throws: a hostile or truncated link yields a typed error. */
export const decodeBuildSpec = (encoded: string | null | undefined): DecodeResult => {
  if (!encoded) return { ok: false, error: 'empty' };
  if (encoded.length > LIMITS.encodedMax) return { ok: false, error: 'too-large' };
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return { ok: false, error: 'bad-encoding' };
  let json: string;
  try { json = fromBase64Url(encoded); } catch { return { ok: false, error: 'bad-encoding' }; }
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return { ok: false, error: 'bad-json' }; }
  if (isObject(parsed) && parsed.v !== BUILD_SPEC_VERSION) return { ok: false, error: 'unsupported-version' };
  const result = validateBuildSpec(parsed);
  return result.ok ? result : { ok: false, error: 'invalid', fields: result.errors };
};

// ---------------------------------------------------------------------------
// Deep links
// ---------------------------------------------------------------------------

export const BUILD_SPEC_TARGETS = {
  pid: 'https://pid-dronehub.ge/',
  vtx: 'https://vtx-dronehub.web.app/',
} as const;

export type BuildSpecTarget = keyof typeof BUILD_SPEC_TARGETS;

/**
 * `https://pid-dronehub.ge/#build=<base64url(JSON)>`. In the fragment, so the
 * spec never reaches a server log or a Referer header.
 */
export const buildSpecDeepLink = (target: BuildSpecTarget, spec: BuildSpecV1): string =>
  `${BUILD_SPEC_TARGETS[target]}#build=${encodeBuildSpec(spec)}`;

/** For the receiving tool: read `#build=` from `location.hash`. */
export const buildSpecFromHash = (hash: string): DecodeResult => {
  const match = /(?:^#|&)build=([^&]*)/.exec(hash);
  return decodeBuildSpec(match ? match[1] : null);
};
