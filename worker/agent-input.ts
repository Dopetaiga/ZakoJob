/** Agent 协议只接受白名单字段，嵌套的资料、进展和时间同样严格校验。 */
import { projectDeadline, validateDeadline, type Deadline, type JobProfile } from '../src/domain/index.ts';
import type { InvitationInput, LogStepPayload } from '../src/data/contract.ts';
import { isInvitationEventId, validateInvitationInput } from '../src/domain/invitations.ts';

type Fields = Record<string, unknown>;
export type AgentStep = Exclude<LogStepPayload, { kind: 'interview' }>
  | { kind: 'interview'; round?: string; scheduledAt?: Deadline; sameRound?: boolean };

export class AgentInputError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function requireFields(value: unknown, allowed: string[]): asserts value is Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AgentInputError('请提交单个参数对象。');
  }
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    throw new AgentInputError('含有未授权字段，不能通过确认标记、状态或其他参数扩大权限。', 403);
  }
}

function requireText(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new AgentInputError('标识和文本必须为非空字符串。');
  // 旧字段会进入普通岗位、工具回包和备份。识别可辨认的邮件头、入会链接和凭据。
  let text = value;
  try { text = decodeURIComponent(value); } catch { /* 非 URL 文本可能含原样百分号。 */ }
  if (/(?:^|\n)\s*(?:from|sent|subject|发件人|邮件主题|原始邮件)\s*[:：]/im.test(text) ||
      /(?:会议链接|入会地址|面试链接|邮件原文)\s*[:：]/i.test(text) ||
      /(?:entryUrl|meetingUrl|joinUrl|access_token|agent_api_token|authorization|api_key|mailBody|emailBody|x-zakojob-(?:connection|confirmation))["']?\s*[:=]/i.test(text) ||
      /https?:\/\/(?:[^\s/]+\.)?(?:(?:meet|meeting|rooms?|zoom|teams)\.|[^\s/]+\/[^\s?#]*\b(?:join|meet|meeting|rooms?|conference)\b)/i.test(text)) {
    throw new AgentInputError('普通岗位字段不可包含邀请或凭据。', 403);
  }
}

export function requireVersion(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new AgentInputError('请提供读取到的正整数版本。');
  }
}

function requireBoolean(value: unknown): asserts value is boolean {
  if (typeof value !== 'boolean') throw new AgentInputError('开关只接受 true 或 false。');
}

function requireUrl(value: unknown): asserts value is string {
  requireText(value);
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return;
  }
  throw new AgentInputError('请提供不含账号和密码的完整 HTTP(S) 招聘链接。');
}

function requireProfile(value: unknown): asserts value is JobProfile {
  requireFields(value, ['company', 'position', 'postingUrl', 'location', 'salary', 'jobDescription']);
  if (!Object.keys(value).length) throw new AgentInputError('请提供岗位资料。');
  for (const text of Object.values(value)) requireText(text);
  if ('postingUrl' in value) requireUrl(value.postingUrl);
}

function requireDeadline(value: unknown): asserts value is Deadline {
  requireFields(value, ['precision', 'date', 'time', 'timeZone']);
  requireText(value.date);
  if (value.precision === 'datetime') {
    requireText(value.time);
    if (typeof value.timeZone !== 'string') throw new AgentInputError('具体时刻须提供 IANA 时区。');
  } else if (value.precision !== 'date' || 'time' in value || 'timeZone' in value) {
    throw new AgentInputError('请选择 date 或 datetime，纯日期不能附带时刻和时区。');
  }
  const issue = validateDeadline(value as Deadline);
  if (issue) throw new AgentInputError(issue);
}

/** 仅校验新安排。改期的 previous 沿用原值比对，允许核对和更正历史记录。 */
function requireNewDeadline(value: unknown): asserts value is Deadline {
  requireDeadline(value);
  if (value.precision === 'datetime' && !projectDeadline(value, 'UTC')) {
    throw new AgentInputError('该当地时刻不存在或对应多个时间点，请核对日期、时刻和来源时区。');
  }
}

function requireStep(step: unknown): asserts step is AgentStep {
  requireFields(step, ['kind', 'deadline', 'round', 'scheduledAt', 'replyDeadline', 'sameRound']);
  switch (step.kind) {
    case 'interview':
      requireFields(step, ['kind', 'round', 'scheduledAt', 'sameRound']);
      if ('sameRound' in step) requireBoolean(step.sameRound);
      if ('round' in step) requireText(step.round);
      if ('scheduledAt' in step) requireNewDeadline(step.scheduledAt);
      break;
    case 'assessment':
      requireFields(step, ['kind', 'deadline']);
      if ('deadline' in step) requireNewDeadline(step.deadline);
      break;
    case 'offer':
      requireFields(step, ['kind', 'replyDeadline']);
      if ('replyDeadline' in step) requireNewDeadline(step.replyDeadline);
      break;
    case 'applied':
    case 'oc':
      requireFields(step, ['kind']);
      break;
    default: throw new AgentInputError('不支持的进展。');
  }
}

export type AgentInvitation = { policyVersion: number; input: InvitationInput; keepEntry?: boolean };

export function parseInvitationStatus(args: unknown) {
  requireFields(args, ['eventId']);
  if (!('eventId' in args)) return undefined;
  if (!isInvitationEventId(args.eventId)) throw new AgentInputError('请核对来源标识。');
  return args.eventId;
}

function parseInvitation(args: Fields, allowKeepEntry: boolean): AgentInvitation | undefined {
  if (!('invitation' in args)) return;
  const value = args.invitation;
  const keys = ['policyVersion', 'eventId', 'fields', 'message'];
  if (allowKeepEntry) keys.push('keepEntry');
  requireFields(value, keys);
  const { policyVersion, keepEntry, ...input } = value;
  requireVersion(policyVersion);
  if (keepEntry !== undefined) requireBoolean(keepEntry);
  if ([args.nodeId, args.jobId, args.newJobId].includes(input.eventId)) {
    throw new AgentInputError('来信和岗位、场次须使用独立标识。');
  }
  const issue = validateInvitationInput(input, true);
  if (issue) throw new AgentInputError(issue);
  const invitation = input as unknown as InvitationInput;
  const url = invitation.fields?.entryUrl;
  if (url && typeof args.postingUrl === 'string' && new URL(url).href === new URL(args.postingUrl).href) {
    throw new AgentInputError('不能将入会地址作为招聘链接。', 403);
  }
  return { policyVersion, input: invitation, keepEntry };
}

export interface Progress {
  jobId?: string;
  company?: string;
  position?: string;
  postingUrl?: string;
  expectedVersion?: number;
  createIfMissing?: boolean;
  newJobId?: string;
  nodeId: string;
  step: AgentStep;
  invitation?: AgentInvitation;
}

export function parseProgress(args: unknown): Progress {
  requireFields(args, ['jobId', 'company', 'position', 'postingUrl', 'expectedVersion',
    'createIfMissing', 'newJobId', 'nodeId', 'step', 'invitation']);
  for (const key of ['jobId', 'company', 'position', 'newJobId']) {
    if (key in args) requireText(args[key]);
  }
  if ('postingUrl' in args) requireUrl(args.postingUrl);
  if ('expectedVersion' in args) requireVersion(args.expectedVersion);
  if ('createIfMissing' in args) requireBoolean(args.createIfMissing);
  requireText(args.nodeId);
  requireStep(args.step);
  if ('invitation' in args && args.step.kind !== 'interview') {
    throw new AgentInputError('只能随面试提交邀请。', 403);
  }
  return { ...args, invitation: parseInvitation(args, false) } as Progress;
}

export function parseCreate(args: unknown) {
  requireFields(args, ['jobId', 'input']);
  requireText(args.jobId);
  requireProfile(args.input);
  return { jobId: args.jobId, input: args.input };
}

export function parseUpdate(args: unknown) {
  requireFields(args, ['jobId', 'expectedVersion', 'patch']);
  requireText(args.jobId);
  requireVersion(args.expectedVersion);
  requireProfile(args.patch);
  return { jobId: args.jobId, expectedVersion: args.expectedVersion, patch: args.patch };
}

export function parseReschedule(args: unknown) {
  requireFields(args, ['jobId', 'expectedVersion', 'nodeId', 'previous', 'when', 'invitation']);
  const { jobId, expectedVersion, nodeId, previous, when } = args;
  requireText(jobId);
  requireVersion(expectedVersion);
  requireText(nodeId);
  if (previous !== null) requireDeadline(previous);
  requireNewDeadline(when);
  return { jobId, expectedVersion, nodeId, previous, when, invitation: parseInvitation(args, true) };
}

export function parseJobId(args: unknown) {
  requireFields(args, ['jobId']);
  requireText(args.jobId);
  return args.jobId;
}

export function parseSearch(args: unknown) {
  requireFields(args, ['company', 'position', 'url', 'query', 'includeEnded']);
  for (const key of ['company', 'position', 'query']) {
    if (key in args) requireText(args[key]);
  }
  if ('url' in args) requireUrl(args.url);
  if ('includeEnded' in args) requireBoolean(args.includeEnded);
  return args as { company?: string; position?: string; query?: string; url?: string; includeEnded?: boolean };
}

export function parseSchedule(args: unknown) {
  requireFields(args, ['kind', 'fromDate', 'toDate', 'activeOnly']);
  if ('kind' in args && !['all', 'interview', 'deadline'].includes(args.kind as string)) {
    throw new AgentInputError('日程类型只接受 all、interview 或 deadline。');
  }
  for (const key of ['fromDate', 'toDate']) {
    if (key in args) requireDeadline({ precision: 'date', date: args[key] });
  }
  if ('activeOnly' in args) requireBoolean(args.activeOnly);
  const filter = args as { kind?: 'all' | 'interview' | 'deadline'; fromDate?: string; toDate?: string; activeOnly?: boolean };
  if (filter.fromDate && filter.toDate && filter.fromDate > filter.toDate) {
    throw new AgentInputError('起始日期不能晚于结束日期。');
  }
  return filter;
}

/** 旧 update-step 只保留带原值的单字段改期，服务端仍须核对实际节点类型。 */
export function parseLegacyReschedule(args: unknown) {
  requireFields(args, ['jobId', 'expectedVersion', 'nodeId', 'previous', 'payload']);
  const { payload, ...rest } = args;
  requireFields(payload, ['targetKind', 'patch']);
  const { targetKind, patch } = payload;
  const field = targetKind === 'interview' ? 'scheduledAt'
    : targetKind === 'assessment' ? 'deadline' : targetKind === 'offer' ? 'replyDeadline' : null;
  if (!field) throw new AgentInputError('只允许改期。', 403);
  requireFields(patch, [field]);
  return { ...parseReschedule({ ...rest, when: patch[field] }), targetKind };
}

/** 站主核对与实际执行使用同一白名单，保持原始参数用于逐项比对。 */
export function parseAgentWrite(name: string, args: unknown) {
  switch (name) {
    case 'create_job': return { name, args, parsed: parseCreate(args) } as const;
    case 'update_job': return { name, args, parsed: parseUpdate(args) } as const;
    case 'record_progress': return { name, args, parsed: parseProgress(args) } as const;
    case 'reschedule_step': return { name, args, parsed: parseReschedule(args) } as const;
    case 'update-step': return { name, args, parsed: parseLegacyReschedule(args) } as const;
    default: throw new AgentInputError('不允许此 Agent 操作。', 403);
  }
}

export type AgentWrite = ReturnType<typeof parseAgentWrite>;
