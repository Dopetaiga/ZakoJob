import { classifyInvitationLink, isMeetingUrl } from './invitation-entry.ts';
import { normalizeInvitationMessage } from './invitation-message.ts';
import type { InvitationFieldsPatch, InvitationInput, InvitationMessage, InvitationSource } from './invitations.ts';

const fieldNames = ['format', 'platform', 'entryUrl', 'location', 'preparation'];
const invalidEntry = '请核对本场唯一的 HTTPS 入会地址，操作链接不能用于入会。';

export function isInvitationEventId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validateFields(value: unknown, source: InvitationSource): string | null {
  if (!isRecord(value) || !Object.keys(value).length) return '请填写邀请资料。';
  for (const [key, item] of Object.entries(value)) {
    if (!fieldNames.includes(key)) return '邀请资料包含未知字段。';
    if (item === null && source === 'manual') continue;
    if (typeof item !== 'string' || !item.trim() || /[\u0000\ud800-\udfff]/u.test(item)) {
      return '请核对邀请资料，清空字段请使用手动更正。';
    }
    if (key === 'format' && item !== 'online' && item !== 'offline') return '请核对线上或线下面试形式。';
    if (key === 'entryUrl' && !isMeetingUrl(item)) return invalidEntry;
  }
  if (value.format === 'offline' && value.entryUrl) return '线下面试不能同时指定入会地址。';
  return null;
}

export interface NormalizedInvitation {
  eventId: string;
  fields?: InvitationFieldsPatch;
  message?: InvitationMessage;
}

export function normalizeInvitation(
  value: unknown, source: InvitationSource,
): { ok: true; invitation: NormalizedInvitation } | { ok: false; message: string } {
  if (!isRecord(value) || Object.keys(value).some(k => !['eventId', 'fields', 'message'].includes(k)) ||
      !isInvitationEventId(value.eventId)) {
    return { ok: false, message: '请提交单个邀请和独立的来源标识。' };
  }
  if (value.fields === undefined && value.message === undefined) {
    return { ok: false, message: '请填写邀请资料或完整原文。' };
  }
  if (value.fields !== undefined) {
    const issue = validateFields(value.fields, source);
    if (issue) return { ok: false, message: issue };
  }
  const { eventId, fields, message } = value as unknown as InvitationInput;
  if (message === undefined) return { ok: true, invitation: { eventId, fields } };
  const result = normalizeInvitationMessage(eventId, message, source);
  if (!result.ok) return result;
  if (fields?.entryUrl) {
    const selected = new URL(fields.entryUrl).href;
    for (const link of result.message.links) {
      const kind = classifyInvitationLink(link);
      if (!URL.canParse(link.href)) continue;
      const same = new URL(link.href).href === selected;
      if (same && kind === 'blocked') return { ok: false, message: invalidEntry };
      if (!same && source === 'agent' && kind === 'meeting') {
        return { ok: false, message: '来信含其他可能的会议入口，请核对本场地址。' };
      }
    }
  }
  return { ok: true, invitation: { eventId, fields, message: result.message } };
}

export function validateInvitationInput(value: unknown, agent = false): string | null {
  const result = normalizeInvitation(value, agent ? 'agent' : 'manual');
  return result.ok ? null : result.message;
}
