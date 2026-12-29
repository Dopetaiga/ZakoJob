/** 适配器在同一写事务中读取本场资料与回执，提交返回的增量。 */
import type { Job, JobActionFailure } from '../domain/types.ts';
import type {
  InvitationAgent, InvitationCommand, InvitationDetail, InvitationEvent, InvitationMessage, InvitationTarget, JobCommand,
} from './contract.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isInvitationEventId, possibleRepeatedInterview, sameInterviewTime } from '../domain/invitations.ts';
import { normalizeInvitation, type NormalizedInvitation } from '../domain/invitation-input.ts';
import { updateInvitationDetail } from '../domain/invitation-detail.ts';
import { projectDeadline } from '../domain/project-deadline.ts';

export { invitationState, validateInvitationInput } from '../domain/invitations.ts';

export interface InvitationChange {
  previous: Job | null;
  /** 岗位命令传入执行后的岗位。单独的邀请命令传入原岗位，由本操作推进版本。 */
  job: Job;
  command: JobCommand | InvitationCommand;
  detail: InvitationDetail | null;
  /** 本场次所有回执，以及实例中命中同一事件键的回执。 */
  events: readonly InvitationEvent[];
  /** 节点撤回标记独立于邀请，旧命令也须检查。 */
  withdrawn?: boolean;
  agent?: InvitationAgent;
}

export type InvitationChangeResult =
  | {
      ok: true;
      job: Job;
      detail: InvitationDetail | null;
      /** 仅返回本次需新增或更新的回执。 */
      events: InvitationEvent[];
      withdrawn: boolean;
      /** 原提交已生效，跳过所有写入。 */
      replay: boolean;
    }
  | { ok: false; failure: JobActionFailure };

function validId(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

type ParsedInvitation =
  | { ok: true; invitation?: NormalizedInvitation }
  | { ok: false; message: string };

function parseSave(value: unknown, nodeId: string, agent: boolean): ParsedInvitation {
  const result = normalizeInvitation(value, agent ? 'agent' : 'manual');
  if (result.ok && result.invitation.eventId === nodeId) {
    return { ok: false, message: '来信须使用独立于面试节点的标识。' };
  }
  return result;
}

function parseInvitationCommand(value: unknown): ParsedInvitation {
  const invalid = { ok: false, message: '请核对邀请操作、岗位、面试和版本。' } as const;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid;
  const command = value as Record<string, unknown>;
  const { jobId, nodeId, expectedVersion, kind } = command;
  if (!validId(jobId) || !validId(nodeId) || typeof expectedVersion !== 'number' ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) return invalid;
  const keys = ['kind', 'jobId', 'nodeId', 'expectedVersion'];
  if (kind === 'save-invitation') keys.push('invitation');
  else if (kind === 'delete-message' && isInvitationEventId(command.eventId)) keys.push('eventId');
  else if (kind !== 'clear-invitation') return invalid;
  if (Object.keys(command).some(k => !keys.includes(k))) return invalid;
  return kind === 'save-invitation' ? parseSave(command.invitation, nodeId, false) : { ok: true };
}

function parseExtension(command: JobCommand, agent: boolean): ParsedInvitation {
  const log = command.kind === 'log-step' && command.step?.kind === 'interview';
  const edit = command.kind === 'update-step' && command.payload?.targetKind === 'interview';
  if ('confirmInvitationDeletion' in command && command.confirmInvitationDeletion !== undefined &&
      (command.kind !== 'remove-latest-step' || typeof command.confirmInvitationDeletion !== 'boolean' || agent)) {
    return { ok: false, message: '请核对撤回邀请的确认范围。' };
  }
  if ('keepEntry' in command && command.keepEntry !== undefined && (!edit || typeof command.keepEntry !== 'boolean')) {
    return { ok: false, message: '只能在更正面试时明确沿用入口。' };
  }
  if ('invitation' in command && command.invitation !== undefined) {
    if (!log && !edit) return { ok: false, message: '只有登记或更正面试可以附带邀请。' };
    return parseSave(command.invitation, command.nodeId, agent);
  }
  return { ok: true };
}

export function validateInvitationCommand(value: unknown): string | null {
  const result = parseInvitationCommand(value);
  return result.ok ? null : result.message;
}

/** 与普通岗位命令的结构校验一起调用。不能让非面试写入静默忽略邀请。 */
export function validateInvitationExtension(command: JobCommand, agent = false): string | null {
  const result = parseExtension(command, agent);
  return result.ok ? null : result.message;
}

function isPrivateCommand(command: InvitationChange['command']): command is InvitationCommand {
  return command.kind === 'save-invitation' || command.kind === 'delete-message' || command.kind === 'clear-invitation';
}

/** JSON 键顺序与事实无关。同步摘要避免 IndexedDB 在等待异步操作时自动提交。 */
export function invitationFingerprint(command: InvitationChange['command']): string {
  return digest(command);
}

function messageFingerprint({ subject, sender, sentAt, text }: InvitationMessage): string {
  return digest([subject, sender, sentAt && Date.parse(sentAt), text]);
}

function digest(facts: unknown): string {
  const serialized = JSON.stringify(facts, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  return bytesToHex(sha256(new TextEncoder().encode(serialized)));
}

function sameTarget(a: InvitationTarget, b: InvitationTarget): boolean {
  return a.jobId === b.jobId && a.nodeId === b.nodeId;
}

/** 先核对可信接入身份和授权。命中原回执时无需重新执行岗位命令或再次推进版本。 */
export function isInvitationReplay(
  event: InvitationEvent, command: InvitationChange['command'], agent?: InvitationAgent,
): boolean {
  if (!('invitation' in command) || !command.invitation) return false;
  const input = command.invitation;
  return sameTarget(command, event) && event.eventId === input.eventId &&
    event.bindingId === agent?.bindingId && event.policyVersion === agent?.policyVersion &&
    event.fields === (input.fields ? 'saved' : 'notSubmitted') &&
    event.message === (input.message ? 'saved' : 'notSubmitted') &&
    event.fingerprint === invitationFingerprint(command);
}

function reject(message: string): InvitationChangeResult {
  return { ok: false, failure: { reason: 'invalidInput', message } };
}

function markDeleted(event: InvitationEvent, messageOnly = false): InvitationEvent {
  const { fingerprint: _fingerprint, messageFingerprint: _messageFingerprint, ...marker } = event;
  if (!messageOnly && marker.fields === 'saved') marker.fields = 'deleted';
  if (marker.message === 'saved') marker.message = 'deleted';
  return marker;
}

function clearMessage(
  job: Job, detail: InvitationDetail | null, event: InvitationEvent | undefined,
): InvitationChangeResult {
  if (!detail || !event || !sameTarget(detail, event) || event.message !== 'saved') {
    return reject('找不到要删除的原文，请刷新核对。');
  }
  const messages = detail.messages.filter(message => message.eventId !== event.eventId);
  if (messages.length === detail.messages.length) return reject('原文和保存记录不一致，请核对。');
  const remaining = messages.length || Object.keys(detail.fields).length ? { ...detail, messages } : null;
  return { ok: true, job, detail: remaining, events: [markDeleted(event, true)], withdrawn: false, replay: false };
}

/**
 * 纯函数，不持有连接。调用方先校验岗位命令并在事务内核对权限、旧值与候选集合。
 * 成功后把 job、该场详情或删除、事件增量和撤回标记一起提交。失败或重试不得写入。
 */
export function applyInvitationChange(change: InvitationChange): InvitationChangeResult {
  const { command, previous, detail, events, agent } = change;
  const { jobId } = command;
  if (change.job.id !== jobId || (previous && previous.id !== jobId)) return reject('请核对邀请所属岗位。');
  const standalone = isPrivateCommand(command);
  if (agent && (standalone || (command.kind !== 'log-step' && command.kind !== 'update-step'))) {
    return reject('助手只能随新面试或明确改期提交邀请。');
  }
  const parsed = standalone ? parseInvitationCommand(command) : parseExtension(command, !!agent);
  if (!parsed.ok) return reject(parsed.message);

  const unchanged: InvitationChangeResult = {
    ok: true, job: change.job, detail, events: [], withdrawn: false, replay: false,
  };
  if (!('nodeId' in command) && command.kind !== 'remove-latest-step') return unchanged;
  const removing = command.kind === 'remove-latest-step';
  const nodeId = removing ? command.expectedLastNodeId : command.nodeId;
  const target = { jobId, nodeId };
  if (change.withdrawn) return reject('该节点已撤回，请核对原安排。');
  if (detail && !sameTarget(detail, target)) return reject('邀请与当前面试不符，请重新读取。');

  const before = previous?.flow.find(node => node.id === nodeId);
  const after = change.job.flow.find(node => node.id === nodeId);
  const input = parsed.invitation;
  const existing = input && events.find(event => event.eventId === input.eventId);
  if (existing) {
    if (isInvitationReplay(existing, command, agent) && previous && before?.kind === 'interview' && detail &&
        (!input.message || detail.messages.some(message => message.eventId === input.eventId))) {
      return { ...unchanged, job: previous, replay: true };
    }
    return reject('该来源已删除、内容不一致或保存结果无法确认，请核对。');
  }
  if (previous && previous.version !== command.expectedVersion) {
    return { ok: false, failure: { reason: 'versionConflict' } };
  }
  if (standalone && (!previous || change.job.version !== command.expectedVersion)) {
    return { ok: false, failure: { reason: 'versionConflict' } };
  }
  const job = standalone ? { ...change.job, version: change.job.version + 1 } : change.job;

  if (removing || command.kind === 'clear-invitation') {
    if (removing) {
      if (!before || previous?.flow.at(-1)?.id !== nodeId || after) return reject('请核对要撤回的末节点。');
      if (detail && !command.confirmInvitationDeletion) return reject('撤回前请确认同时删除该场邀请资料和原文。');
    } else if (!detail || after?.kind !== 'interview') {
      return reject('该场邀请不存在，请刷新核对。');
    }
    const markers = events.filter(event => sameTarget(event, target) &&
      (event.message === 'saved' || event.fields === 'saved')).map(event => markDeleted(event));
    return { ok: true, job, detail: null, events: markers, withdrawn: removing, replay: false };
  }
  if (after?.kind !== 'interview') {
    if (standalone || input || detail) return reject('请核对邀请对应的面试节点。');
    return unchanged;
  }
  if (command.kind === 'delete-message') {
    return clearMessage(job, detail, events.find(event => event.eventId === command.eventId));
  }
  const logging = command.kind === 'log-step';
  if (logging ? before || detail : before?.kind !== 'interview') return reject('面试节点与提交操作不符。');
  const prior = before?.kind === 'interview' ? before : undefined;
  if (agent) {
    if (job.outcome || after.status !== 'pending' || (prior && prior.status !== 'pending')) {
      return reject('已结束或已面，需由用户核对原场次。');
    }
    if (prior && sameInterviewTime(prior.scheduledAt, after.scheduledAt)) {
      return reject('面试时间未变，请手动核对入口。');
    }
    if ([prior?.scheduledAt, after.scheduledAt].some(when =>
      when?.precision === 'datetime' && !projectDeadline(when, 'UTC'))) {
      return reject('无法唯一换算面试时刻，请核对通知中的时区。');
    }
    if (logging && previous && command.step.kind === 'interview' &&
        possibleRepeatedInterview(previous, after.scheduledAt, command.step.round)) {
      return reject('可能是同一场面试，请核对后再登记。');
    }
  }

  const source = agent ? 'agent' : 'manual';
  const message = input?.message;
  const messageKey = message && messageFingerprint(message);
  if (agent && messageKey && events.some(event => sameTarget(event, target) &&
      event.message === 'saved' && event.messageFingerprint === messageKey)) {
    return reject('来信可能已保存，请核对来源标识。');
  }
  const result = updateInvitationDetail(target, detail, prior, after, input, source,
    command.kind === 'update-step' && command.keepEntry === true);
  if (!result.ok) return reject(result.message);
  const updates: InvitationEvent[] = [];
  if (input) {
    updates.push({
      ...target, eventId: input.eventId,
      ...(agent && { bindingId: agent.bindingId, policyVersion: agent.policyVersion }),
      fields: input.fields ? 'saved' : 'notSubmitted',
      message: input.message ? 'saved' : 'notSubmitted',
      fingerprint: invitationFingerprint(command),
      ...(messageKey && { messageFingerprint: messageKey }),
    });
  }
  return { ok: true, job, detail: result.detail, events: updates, withdrawn: false, replay: false };
}
