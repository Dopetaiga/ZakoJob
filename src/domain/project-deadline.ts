import { getTimeZoneFormatter, validateDeadlineFormat } from './deadline.ts';
import type { Deadline } from './types.ts';

const dayMs = 86_400_000;

/** 借用 UTC 刻度表示当地钟表读数，便于相减和回查，不使用宿主时区。 */
function wallClockMs(formatter: Intl.DateTimeFormat, epochMs: number): number {
  const parts: Record<string, string> = {};
  for (const { type, value } of formatter.formatToParts(epochMs)) {
    parts[type] = value;
  }
  const year = parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year);
  const clock = new Date(0);
  // setUTCFullYear 保留 0000–0099，避免 Date.UTC 将它们当作 1900–1999。
  clock.setUTCFullYear(year, Number(parts.month) - 1, Number(parts.day));
  clock.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second));
  return clock.getTime();
}

/** 只换算能唯一定位的具体时刻。源日期、时间和时区始终保留在原记录上。 */
export function projectDeadline(
  when: Deadline,
  displayZone: string,
): { date: string; time: string; epochMs: number } | undefined {
  if (when.precision !== 'datetime' || validateDeadlineFormat(when)) return;
  const source = getTimeZoneFormatter(when.timeZone);
  const target = getTimeZoneFormatter(displayZone);
  if (!source || !target) return;

  const wallMs = Date.parse(`${when.date}T${when.time}:00Z`);
  // 在前后各一天取实际偏移，覆盖换季两侧，不能假定夏令时只变化一小时。
  const offsets = new Set<number>();
  for (const probe of [wallMs - dayMs, wallMs + dayMs]) {
    offsets.add(wallClockMs(source, probe) - probe);
  }
  let epochMs: number | undefined;
  for (const offset of offsets) {
    const candidate = wallMs - offset;
    if (wallClockMs(source, candidate) !== wallMs) continue;
    if (epochMs !== undefined) return; // 回拨后同一钟表读数对应两个瞬间。
    epochMs = candidate;
  }
  if (epochMs === undefined) return; // 跳时缺口。

  const local = new Date(wallClockMs(target, epochMs)).toISOString();
  if (local.length !== 24) return; // 换算超出四位年份范围。
  return { date: local.slice(0, 10), time: local.slice(11, 16), epochMs };
}
