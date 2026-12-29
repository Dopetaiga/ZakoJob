import type { Deadline, Job } from './types.ts';
import type { InvitationDetail, InvitationLink, InvitationSource } from './invitations.ts';

/** 对照来源墙上时间。日期精度、时区或时刻任一变化都要重新确认入口。 */
export function sameInterviewTime(a?: Deadline | null, b?: Deadline | null): boolean {
  if (!a || !b) return !a && !b;
  return a.date === b.date && a.precision === b.precision && (
    a.precision === 'date' || (b.precision === 'datetime' && a.time === b.time && a.timeZone === b.timeZone)
  );
}

const action = /确认|接受|拒绝|取消|改期|调研|问卷|调查|反馈|评价|登录|登陆|签到|测试设备|设备测试|调试|退订|重置|(?:^|[^a-z])(?:confirm(?:ation)?|accept|decline|reject|cancel(?:lation)?|reschedule|change|rsvp|survey|questionnaire|feedback|forms?|quiz|login|log[-_ ]?in|sign[-_ ]?(?:in|up)|register|unsubscribe|redirect|reset|device[-_ ]?test|check)(?:[^a-z]|$)/iu;
const meeting = /入会|参会|进入.{0,6}(?:面试|会议)|面试(?:入口|链接|地址)|会议(?:入口|链接|地址)|(?:^|[^a-z])(?:join|j|meet|meeting|rooms?|conference|interview)(?:[^a-z]|$)/iu;

function isAction(value: string): boolean {
  return action.test(value.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2'));
}

/** entryUrl 由用户或已核实通知的调用者指定。这里只验证打开条件，绝不访问地址。 */
export function isMeetingUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https:\/\/[^/\\?#]/i.test(value) ||
      /[\s\\\p{Cc}\p{Cf}]/u.test(value) || value.split(/[/?#]/, 3)[2]?.includes('@')) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return false;
    const decoded = decodeURIComponent(url.href);
    return !/[\p{Cc}\p{Cf}\\]/u.test(decoded) && !isAction(decoded) &&
      !/%[0-9a-f]{2}/i.test(decoded);
  } catch {
    return false;
  }
}

/** 链接分类只用于排除操作链接与多入口歧义，不能从原信自动生成当前入口。 */
export function classifyInvitationLink(link: Pick<InvitationLink, 'label' | 'href'>): 'meeting' | 'other' | 'blocked' {
  if (!isMeetingUrl(link.href) || isAction(link.label)) return 'blocked';
  return meeting.test(link.label) || meeting.test(decodeURIComponent(link.href)) ? 'meeting' : 'other';
}

/** 信中出现冲突证据时也不能用「沿用」跳过核对。 */
export function checkMeetingLinks(
  entryUrl: string, links: readonly InvitationLink[], source: InvitationSource,
): string | null {
  if (!isMeetingUrl(entryUrl)) return '请核对本场的 HTTPS 入会地址。';
  const selected = new URL(entryUrl).href;
  for (const link of links) {
    if (!URL.canParse(link.href)) continue;
    const same = new URL(link.href).href === selected;
    const kind = classifyInvitationLink(link);
    if (same && kind === 'blocked') return '操作链接不能用于入会。';
    if (!same && source === 'agent' && kind === 'meeting') return '来信含其他可能的会议入口，请核对本场地址。';
  }
  return null;
}

export function getInvitationEntry(job: Job, detail: InvitationDetail): { url: string; host: string } | null {
  const node = job.flow.find(item => item.id === detail.nodeId);
  const { entryUrl, format } = detail.fields;
  if (job.id !== detail.jobId || job.outcome || node?.kind !== 'interview' || node.status !== 'pending' ||
      detail.entryStatus !== 'active' || format === 'offline' || !isMeetingUrl(entryUrl)) return null;
  return { url: entryUrl, host: new URL(entryUrl).host };
}
