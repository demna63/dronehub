import { validateBuildSpec, type BuildSpecV1 } from '../contracts/buildSpec';
import { normalizePart, type Part } from '../contracts/partsTaxonomy';

/** Form state for BuildSpec: every field a string, as inputs give them. */
export interface SpecForm {
  firmware: string; firmwareVersion: string;
  sizeInch: string; frameType: string; weightG: string;
  stator: string; kv: string;
  propDiameter: string; propPitch: string; blades: string;
  cells: string; mah: string;
  mcu: string; gyro: string;
  escProtocol: string; pwmKhz: string;
  vtxModel: string; vtxRegion: string;
}

export const EMPTY_SPEC_FORM: SpecForm = {
  firmware: 'betaflight', firmwareVersion: '', sizeInch: '', frameType: 'freestyle', weightG: '',
  stator: '', kv: '', propDiameter: '', propPitch: '', blades: '3', cells: '', mah: '',
  mcu: '', gyro: '', escProtocol: '', pwmKhz: '', vtxModel: '', vtxRegion: '',
};

const s = (v: number | string | undefined) => (v === undefined ? '' : String(v));

export const specToForm = (spec: BuildSpecV1 | undefined): SpecForm => (spec ? {
  firmware: spec.firmware, firmwareVersion: s(spec.firmwareVersion), sizeInch: s(spec.frame.sizeInch), frameType: spec.frame.type,
  weightG: s(spec.frame.weightG), stator: spec.motor.stator, kv: s(spec.motor.kv), propDiameter: s(spec.prop.diameterInch),
  propPitch: s(spec.prop.pitch), blades: s(spec.prop.blades), cells: s(spec.battery.cells), mah: s(spec.battery.mah),
  mcu: s(spec.fc.mcu), gyro: s(spec.fc.gyro), escProtocol: s(spec.esc.protocol), pwmKhz: s(spec.esc.pwmKhz),
  vtxModel: s(spec.vtx.model), vtxRegion: s(spec.vtx.region),
} : EMPTY_SPEC_FORM);

/** Required spec inputs — the spec is "not filled in" while all of them are empty. */
const REQUIRED: (keyof SpecForm)[] = ['sizeInch', 'stator', 'kv', 'propDiameter', 'propPitch', 'cells'];

/**
 * null spec when the pilot left it empty (it is optional); otherwise the
 * validated spec or the field paths that failed.
 */
export const specFromForm = (f: SpecForm): { spec: BuildSpecV1 | null; errors: string[] } => {
  if (REQUIRED.every((k) => f[k].trim() === '')) return { spec: null, errors: [] };
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const r = validateBuildSpec({
    v: 1, firmware: f.firmware, firmwareVersion: f.firmwareVersion,
    frame: { sizeInch: num(f.sizeInch), type: f.frameType, weightG: num(f.weightG) },
    motor: { stator: f.stator, kv: num(f.kv) },
    prop: { diameterInch: num(f.propDiameter), pitch: num(f.propPitch), blades: num(f.blades) },
    battery: { cells: num(f.cells), mah: num(f.mah) },
    fc: { mcu: f.mcu, gyro: f.gyro },
    esc: { protocol: f.escProtocol, pwmKhz: num(f.pwmKhz) },
    vtx: { model: f.vtxModel, region: f.vtxRegion },
  });
  return r.ok ? { spec: r.value, errors: [] } : { spec: null, errors: r.errors };
};

export interface PartRow { category: string; brand: string; model: string; note: string }

/** Empty rows are dropped silently; a half-filled row (brand but no model) is an error. */
export const partsFromRows = (rows: readonly PartRow[]): { parts: Part[]; badRows: number[] } => {
  const parts: Part[] = [];
  const badRows: number[] = [];
  rows.forEach((row, i) => {
    if ([row.brand, row.model, row.note].every((v) => v.trim() === '')) return;
    const p = normalizePart(row);
    if (p) parts.push(p); else badRows.push(i);
  });
  return { parts, badRows };
};
