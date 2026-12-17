import { sanitizeHttpUrl } from './format.ts';

export const PREFILL_MAX_ENCODED_LENGTH = 32_768;
export const PREFILL_MAX_JOB_ID_LENGTH = 256;
export const PREFILL_MAX_SHORT_TEXT_LENGTH = 256;
export const PREFILL_MAX_URL_LENGTH = 2_048;
export const PREFILL_MAX_JD_LENGTH = 12_000;
export const PREFILL_MAX_ROUND_LENGTH = 128;

export type PrefillStepKind =
  | 'applied'
  | 'assessment'
  | 'interview'
  | 'oc'
  | 'written_offer';

export interface PrefillStep {
  kind: PrefillStepKind;
  roundLabel?: string;
  date?: string;
  time?: string;
}

export interface CreateJobPrefill {
  mode: 'create-job';
  url?: string;
  company?: string;
  position?: string;
  location?: string;
  salary?: string;
  jd?: string;
}

export interface LogStepPrefill {
  mode: 'log-step';
  jobId?: string;
  company?: string;
  position?: string;
  step: PrefillStep;
}

export type PrefillPayload = CreateJobPrefill | LogStepPrefill;

interface PrefillLocationLike {
  href: string;
  hash: string;
}

interface PrefillHistoryLike {
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(source: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(source).every((key) => allowed.includes(key));
}

function readOptionalString(
  source: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined | null {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return null;
  return trimmed;
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isClockTime(value: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function decodeBase64Url(encoded: string): string | null {
  if (!encoded || encoded.length > PREFILL_MAX_ENCODED_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(encoded)) return null;
  const withoutPadding = encoded.replace(/=+$/, '');
  const remainder = withoutPadding.length % 4;
  if (remainder === 1) return null;
  const padded = withoutPadding.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - remainder) % 4);

  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseStep(value: unknown): PrefillStep | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['kind', 'roundLabel', 'date', 'time'])) return null;
  const kind = value.kind;
  if (
    kind !== 'applied' &&
    kind !== 'assessment' &&
    kind !== 'interview' &&
    kind !== 'oc' &&
    kind !== 'written_offer'
  ) {
    return null;
  }

  const roundLabel = readOptionalString(value, 'roundLabel', PREFILL_MAX_ROUND_LENGTH);
  const date = readOptionalString(value, 'date', 10);
  const time = readOptionalString(value, 'time', 5);
  if (roundLabel === null || date === null || time === null) return null;
  if (date !== undefined && !isCalendarDate(date)) return null;
  if (time !== undefined && (!date || !isClockTime(time))) return null;
  if (kind === 'interview' && !roundLabel) return null;
  if (kind !== 'interview' && roundLabel !== undefined) return null;
  if ((kind === 'applied' || kind === 'oc') && (date !== undefined || time !== undefined)) {
    return null;
  }

  return {
    kind,
    ...(roundLabel ? { roundLabel } : {}),
    ...(date ? { date } : {}),
    ...(time ? { time } : {}),
  };
}

function parseCreateJob(source: Record<string, unknown>): CreateJobPrefill | null {
  if (!hasOnlyKeys(source, ['mode', 'url', 'company', 'position', 'location', 'salary', 'jd'])) return null;
  const url = readOptionalString(source, 'url', PREFILL_MAX_URL_LENGTH);
  const company = readOptionalString(source, 'company', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const position = readOptionalString(source, 'position', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const location = readOptionalString(source, 'location', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const salary = readOptionalString(source, 'salary', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const jd = readOptionalString(source, 'jd', PREFILL_MAX_JD_LENGTH);
  if (
    url === null ||
    company === null ||
    position === null ||
    location === null ||
    salary === null ||
    jd === null
  ) {
    return null;
  }
  const safeUrl = url ? sanitizeHttpUrl(url) : null;
  if (url && (!safeUrl || safeUrl.length > PREFILL_MAX_URL_LENGTH)) return null;
  if (!safeUrl && !(company && position)) return null;

  return {
    mode: 'create-job',
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(company ? { company } : {}),
    ...(position ? { position } : {}),
    ...(location ? { location } : {}),
    ...(salary ? { salary } : {}),
    ...(jd ? { jd } : {}),
  };
}

function parseLogStep(source: Record<string, unknown>): LogStepPrefill | null {
  if (!hasOnlyKeys(source, ['mode', 'jobId', 'company', 'position', 'step'])) return null;
  const jobId = readOptionalString(source, 'jobId', PREFILL_MAX_JOB_ID_LENGTH);
  const company = readOptionalString(source, 'company', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const position = readOptionalString(source, 'position', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const step = parseStep(source.step);
  if (jobId === null || company === null || position === null || !step) return null;
  if (!jobId && !(company && position)) return null;

  return {
    mode: 'log-step',
    ...(jobId ? { jobId } : {}),
    ...(company ? { company } : {}),
    ...(position ? { position } : {}),
    step,
  };
}

/** Parse and validate a base64url encoded prefill JSON payload. */
export function parsePrefill(encoded: string): PrefillPayload | null {
  const decoded = decodeBase64Url(encoded.trim());
  if (!decoded || decoded.length > PREFILL_MAX_JD_LENGTH + PREFILL_MAX_ENCODED_LENGTH) return null;
  try {
    const value: unknown = JSON.parse(decoded);
    if (!isRecord(value) || (value.mode !== 'create-job' && value.mode !== 'log-step')) return null;
    return value.mode === 'create-job' ? parseCreateJob(value) : parseLogStep(value);
  } catch {
    return null;
  }
}

/** Encode a validated prefill payload for use after `#prefill=`. */
export function encodePrefill(payload: PrefillPayload): string {
  const parsed = parsePrefill(encodeBase64Url(JSON.stringify(payload)));
  if (!parsed) throw new Error('预填内容未通过校验。');
  return encodeBase64Url(JSON.stringify(parsed));
}

function splitHash(hash: string): string[] {
  return hash.replace(/^#/, '').split('&').filter(Boolean);
}

/** Remove only the prefill fragment while preserving unrelated hash fragments. */
export function removePrefillFromHash(hash: string): string {
  const remaining = splitHash(hash).filter((part) => !part.startsWith('prefill='));
  return remaining.length > 0 ? `#${remaining.join('&')}` : '';
}

/** Read and validate the prefill fragment without changing browser history. */
export function parsePrefillHash(hash: string): PrefillPayload | null {
  const part = splitHash(hash).find((item) => item.startsWith('prefill='));
  if (!part) return null;
  const encoded = part.slice('prefill='.length);
  try {
    return parsePrefill(decodeURIComponent(encoded));
  } catch {
    return null;
  }
}

/**
 * Consume the current `#prefill=` fragment once, then remove it from the URL.
 * Invalid payloads are also removed so a reload does not repeatedly retry them.
 */
export function consumePrefillFromLocation(
  locationLike?: PrefillLocationLike,
  historyLike?: PrefillHistoryLike,
): PrefillPayload | null {
  const location = locationLike ?? (
    typeof window !== 'undefined' && window.location
      ? { href: window.location.href, hash: window.location.hash }
      : undefined
  );
  if (!location || !location.hash) return null;

  const hasPrefill = splitHash(location.hash).some((part) => part.startsWith('prefill='));
  if (!hasPrefill) return null;
  const payload = parsePrefillHash(location.hash);
  const cleanedHash = removePrefillFromHash(location.hash);
  const history = historyLike ?? (
    typeof window !== 'undefined' && window.history
      ? window.history
      : undefined
  );
  if (history) {
    try {
      const next = new URL(location.href);
      next.hash = cleanedHash;
      history.replaceState(null, '', `${next.pathname}${next.search}${next.hash}`);
    } catch {
      // A restricted test host or malformed location must not break board startup.
    }
  }
  return payload;
}

export function normalizePrefillMatch(value: string | undefined): string {
  return value?.trim().toLocaleLowerCase() ?? '';
}
