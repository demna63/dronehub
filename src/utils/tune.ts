/**
 * A tune is text the pilot pastes or uploads (Betaflight/INAV `diff all` / `dump`,
 * or a VTX table). dronehub.ge stores and shows it; it never runs or parses it
 * beyond reading the firmware version from the header.
 */
export const TUNE_MAX_BYTES = 200 * 1024;

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

export type TuneCheck = { ok: true; firmwareVersion?: string } | { ok: false; error: 'empty' | 'too-large' | 'binary' };

/**
 * `# Betaflight / STM32F7X2 (S7X2) 4.5.1 Jan  1 2025 …` → "4.5.1"
 * `# INAV/SPEEDYBEEF405V3 7.1.2 …` → "7.1.2"
 */
export const firmwareVersionFromHeader = (text: string): string | undefined => {
  for (const line of text.split(/\r?\n/, 40)) {
    const m = /^#\s*(?:Betaflight|INAV|Emuflight)\b[^\n]*?\s(\d+\.\d+(?:\.\d+)?)\b/i.exec(line.trim());
    if (m) return m[1];
  }
  return undefined;
};

export const checkTune = (text: string): TuneCheck => {
  if (text.trim() === '') return { ok: false, error: 'empty' };
  if (byteLength(text) > TUNE_MAX_BYTES) return { ok: false, error: 'too-large' };
  // NUL or other control characters (except tab/newline/CR) → not a text dump.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000E-\u001F]/.test(text)) return { ok: false, error: 'binary' };
  return { ok: true, firmwareVersion: firmwareVersionFromHeader(text) };
};
