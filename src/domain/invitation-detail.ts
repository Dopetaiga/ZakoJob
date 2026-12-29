import type { Deadline, InterviewNode, Job } from './types.ts';
import type {
  InvitationDetail, InvitationFields, InvitationFieldsPatch, InvitationMessage, InvitationSource, InvitationTarget,
} from './invitations.ts';
import type { NormalizedInvitation } from './invitation-input.ts';
import { checkMeetingLinks, sameInterviewTime } from './invitation-entry.ts';
import { projectDeadline } from './project-deadline.ts';

/** 标识变化时另查同岗安排。有可能是转发的通知交还用户，不把疑似重复当成已保存。 */
export function possibleRepeatedInterview(job: Job, when?: Deadline, explicitRound?: string): boolean {
  return job.flow.some(node => {
    if (node.kind !== 'interview') return false;
    const saved = node.scheduledAt;
    if (!saved || !when) return !explicitRound || explicitRound.trim() === node.round;
    if (saved.precision === 'date' || when.precision === 'date') return saved.date === when.date;
    if (saved.date === when.date && saved.time === when.time) return true;
    const first = projectDeadline(saved, 'UTC');
    const second = projectDeadline(when, 'UTC');
    return !!first && first.epochMs === second?.epochMs;
  });
}

function sentTime(message: InvitationMessage): number {
  return message.sentAt ? Date.parse(message.sentAt) : -Infinity;
}

function hasConflictingEdit(detail: InvitationDetail, patch: InvitationFieldsPatch): boolean {
  for (const key of Object.keys(patch) as (keyof InvitationFields)[]) {
    if (detail.sources[key] === 'manual' && detail.fields[key] !== patch[key]) return true;
  }
  return patch.format === 'offline' && !!detail.fields.entryUrl && detail.sources.entryUrl === 'manual';
}

type DetailResult = { ok: true; detail: InvitationDetail | null } | { ok: false; message: string };

/** 处理一次已验证的邀请写入或节点编辑。时间和轮次只从面试节点取。 */
export function updateInvitationDetail(
  target: InvitationTarget, original: InvitationDetail | null,
  before: InterviewNode | undefined, current: InterviewNode,
  input: NormalizedInvitation | undefined, source: InvitationSource, keepEntry: boolean,
): DetailResult {
  const moved = !!before && !sameInterviewTime(before.scheduledAt, current.scheduledAt);
  const patch = input?.fields;
  const message = input?.message;
  const agent = source === 'agent';
  if (agent && original && patch && hasConflictingEdit(original, patch)) {
    return { ok: false, message: '通知与手动更正的邀请资料冲突，请核对。' };
  }
  if (keepEntry && (original?.entryStatus !== 'active' || !original.fields.entryUrl ||
      patch?.format === 'offline' || (patch?.entryUrl !== undefined && patch.entryUrl !== original.fields.entryUrl))) {
    return { ok: false, message: '当前没有可沿用的有效入口，或提交了不同入口，请核对。' };
  }
  if (keepEntry && message && original?.fields.entryUrl && !patch?.entryUrl) {
    const issue = checkMeetingLinks(original.fields.entryUrl, message.links, source);
    if (issue) return { ok: false, message: issue };
  }
  if (!input && (!original || !moved || keepEntry || original.entryStatus !== 'active')) {
    return { ok: true, detail: original };
  }

  const fields = { ...original?.fields };
  const sources = { ...original?.sources };
  const messages = [...(original?.messages ?? [])];
  if (message) {
    messages.push(message);
    messages.sort((a, b) => sentTime(b) - sentTime(a));
  }

  let entryStatus = original?.entryStatus ?? 'none';
  if (moved && !keepEntry && entryStatus === 'active') entryStatus = 'review';
  if (patch) {
    for (const key of Object.keys(patch) as (keyof InvitationFields)[]) {
      const value = patch[key];
      if (value === undefined || (agent && sources[key] === 'manual')) continue;
      if (value === null) delete fields[key];
      else if (key === 'format') fields.format = patch.format!;
      else fields[key] = value;
      sources[key] = source;
    }
    if (patch.format === 'offline' && fields.entryUrl) {
      delete fields.entryUrl;
      sources.entryUrl = source;
    }
    if (!fields.entryUrl) entryStatus = 'none';
    else if (fields.format === 'offline') {
      return { ok: false, message: '请先核对面试形式，线下面试不能添加会议入口。' };
    } else if (patch.entryUrl && (!moved || keepEntry || agent || patch.entryUrl !== original?.fields.entryUrl)) {
      entryStatus = 'active';
    }
  }
  if (!Object.keys(fields).length && !messages.length) {
    return { ok: false, message: '没有可保存的邀请内容，如需清空请删除整场邀请资料。' };
  }
  return { ok: true, detail: { ...target, entryStatus, fields, sources, messages } };
}
