import { validateDeadline, validateDeadlineFormat, type Deadline } from '../domain/index.ts';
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
  sameRound?: boolean;
  date?: string;
  time?: string;
  timeZone?: string;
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
  url?: string;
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
  if (typeof value !== 'string' || value.length > maxLength) return null;
  return containsPrivateMaterial(value) ? null : value.trim();
}

// Reject recognizable meeting links and mail/credential fields even when
// placed in an otherwise valid JD, posting URL or other free-text field.
function containsPrivateMaterial(value: string): boolean {
  let text = value;
  try {
    text = decodeURIComponent(value);
  } catch {
    // A literal percent sign is valid in a job description.
  }
  return /(?:^|\n)\s*(?:from|sent|subject|发件人|邮件主题|原始邮件)\s*[:：]/im.test(text) ||
    /(?:(?:会议|入会|面试)(?:链接|入口|地址)|邮件原文)\s*[:：]/i.test(text) ||
    /(?:entryUrl|meetingUrl|joinUrl|access_token|agent_api_token|authorization|api_key|mailBody|emailBody)["']?\s*[:=]/i.test(text) ||
    /https?:\/\/(?:[^\s/?#]+\.)?(?:meet|meeting|rooms?|zoom|teams)\./i.test(text) ||
    /https?:\/\/[^\s/?#]+\/(?:[^\s?#]*\/)?(?:join|meetup-join|meet|meeting|rooms?)(?=[/?#\s]|$)/i.test(text);
}

function readPostingUrl(source: Record<string, unknown>): string | undefined | null {
  const url = readOptionalString(source, 'url', PREFILL_MAX_URL_LENGTH);
  if (url === undefined || url === '') return undefined;
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl || safeUrl.length > PREFILL_MAX_URL_LENGTH || containsPrivateMaterial(safeUrl)) return null;
  const parsed = new URL(safeUrl);
  return parsed.username || parsed.password ? null : safeUrl;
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
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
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
  if (!isRecord(value) || !hasOnlyKeys(value, ['kind', 'roundLabel', 'sameRound', 'date', 'time', 'timeZone'])) return null;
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
  const timeZone = readOptionalString(value, 'timeZone', PREFILL_MAX_SHORT_TEXT_LENGTH);
  if (roundLabel === null || date === null || time === null || timeZone === null) return null;
  if (roundLabel !== undefined && (kind !== 'interview' || !roundLabel)) return null;
  const sameRound = value.sameRound;
  if (sameRound !== undefined && (kind !== 'interview' || typeof sameRound !== 'boolean')) return null;
  if (timeZone !== undefined && !time) return null;
  if (time !== undefined && !date) return null;
  if (date !== undefined) {
    if (kind === 'applied' || kind === 'oc' || date.startsWith('0000-')) return null;
    const deadline: Deadline = time === undefined
      ? { precision: 'date', date }
      : { precision: 'datetime', date, time, timeZone };
    // Legacy links without a zone require review in the form before submission.
    if (timeZone === undefined ? validateDeadlineFormat(deadline) : validateDeadline(deadline)) return null;
  }

  return {
    kind,
    ...(roundLabel ? { roundLabel } : {}),
    ...(sameRound !== undefined ? { sameRound } : {}),
    ...(date ? { date } : {}),
    ...(time ? { time } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
}

function parseCreateJob(source: Record<string, unknown>): CreateJobPrefill | null {
  if (!hasOnlyKeys(source, ['mode', 'url', 'company', 'position', 'location', 'salary', 'jd'])) return null;
  const url = readPostingUrl(source);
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
  if (!url && !(company && position)) return null;

  return {
    mode: 'create-job',
    ...(url ? { url } : {}),
    ...(company ? { company } : {}),
    ...(position ? { position } : {}),
    ...(location ? { location } : {}),
    ...(salary ? { salary } : {}),
    ...(jd ? { jd } : {}),
  };
}

function parseLogStep(source: Record<string, unknown>): LogStepPrefill | null {
  if (!hasOnlyKeys(source, ['mode', 'jobId', 'url', 'company', 'position', 'step'])) return null;
  const jobId = readOptionalString(source, 'jobId', PREFILL_MAX_JOB_ID_LENGTH);
  const url = readPostingUrl(source);
  const company = readOptionalString(source, 'company', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const position = readOptionalString(source, 'position', PREFILL_MAX_SHORT_TEXT_LENGTH);
  const step = parseStep(source.step);
  if (jobId === null || jobId === '' || url === null || company === null || position === null || !step) return null;
  if (!jobId && !url && !company && !position) return null;

  return {
    mode: 'log-step',
    ...(jobId ? { jobId } : {}),
    ...(url ? { url } : {}),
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
  const [part, duplicate] = splitHash(hash).filter((item) => item.startsWith('prefill='));
  if (!part || duplicate) return null;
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
