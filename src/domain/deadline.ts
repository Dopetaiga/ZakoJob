/** 期限的格式校验。日期被补成午夜会改变「当日答复」的含义，因此按用户输入分别保存。 */

import type { Deadline } from './types.ts';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// IANA tzdb 中不含斜杠的名称及历史链接。部分运行时还会猜测 CST、PST 等缩写。
const SINGLE_PART_ZONES = new Set([
  'CET', 'CST6CDT', 'Cuba', 'EET', 'EST', 'EST5EDT', 'Egypt', 'Eire', 'GB', 'GB-Eire',
  'GMT', 'GMT+0', 'GMT-0', 'GMT0', 'Greenwich', 'HST', 'Hongkong', 'Iceland', 'Iran',
  'Israel', 'Jamaica', 'Japan', 'Kwajalein', 'Libya', 'MET', 'MST', 'MST7MDT', 'NZ',
  'NZ-CHAT', 'Navajo', 'PRC', 'PST8PDT', 'Poland', 'Portugal', 'ROC', 'ROK', 'Singapore',
  'Turkey', 'UCT', 'UTC', 'Universal', 'W-SU', 'WET', 'Zulu',
]);

const formatters = new Map<string, Intl.DateTimeFormat>();

/** 同一时区共用格式化器，偏移量仍按各自日期计算。 */
export function getTimeZoneFormatter(zone: unknown): Intl.DateTimeFormat | undefined {
  // Intl 也接受数字偏移量和部分非 IANA 缩写。
  if (typeof zone !== 'string' || (!zone.includes('/') && !SINGLE_PART_ZONES.has(zone))) return;
  const cached = formatters.get(zone);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
      era: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    if (formatters.size >= 32) formatters.delete(formatters.keys().next().value!);
    formatters.set(zone, formatter);
    return formatter;
  } catch {
    return undefined;
  }
}

export function isValidIanaTimeZone(value: unknown): value is string {
  return getTimeZoneFormatter(value) !== undefined;
}

/** 校验期限格式；通过时返回 null，否则返回可直接展示的问题说明。 */
export function validateDeadline(deadline: Deadline): string | null {
  const issue = validateDeadlineFormat(deadline);
  if (issue || deadline.precision === 'date') return issue;

  if (isValidIanaTimeZone(deadline.timeZone)) return null;
  return '具体时刻必须提供有效的 IANA 时区，例如 Asia/Shanghai。';
}

/** 旧备份可能没有时区，读取时仅检查日期和时刻格式。 */
export function validateDeadlineFormat(deadline: Deadline): string | null {
  if (!DATE_PATTERN.test(deadline.date)) {
    return `日期格式应为 YYYY-MM-DD，收到「${deadline.date}」`;
  }
  const day = new Date(`${deadline.date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== deadline.date) {
    return '请输入有效的日历日期。';
  }
  if (deadline.precision === 'datetime' && !TIME_PATTERN.test(deadline.time)) {
    return `时刻格式应为 24 小时制 HH:mm，收到「${deadline.time}」`;
  }
  return null;
}
