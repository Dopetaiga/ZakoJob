/** 私有场次资料独立于 Job、流程节点和可导出的偏好。 */
import type { FlowNodeId, JobId } from './types.ts';

export {
  classifyInvitationLink, getInvitationEntry, isMeetingUrl, sameInterviewTime,
} from './invitation-entry.ts';
export {
  invitationMessageBytes, MAX_INVITATION_MESSAGE_BYTES, normalizeInvitationMessage,
} from './invitation-message.ts';
export { isInvitationEventId, validateInvitationInput } from './invitation-input.ts';
export { possibleRepeatedInterview } from './invitation-detail.ts';

export interface InvitationTarget {
  jobId: JobId;
  nodeId: FlowNodeId;
}

/** 仅有邀请的面试才返回此行。列表无需读取正文。 */
export interface InvitationState extends InvitationTarget {
  entryStatus: 'none' | 'active' | 'review';
}

export interface InvitationFields {
  format?: 'online' | 'offline';
  platform?: string;
  entryUrl?: string;
  location?: string;
  preparation?: string;
}

/** 缺省不动。手动清空用 null，同时保留字段来源，避免下次自动覆盖。 */
export type InvitationFieldsPatch = { [K in keyof InvitationFields]?: InvitationFields[K] | null };
export type InvitationSource = 'manual' | 'agent';

export interface InvitationHeaders {
  subject?: string;
  sender?: string;
  /** 保留发送时采用的 ISO 8601 偏移量或 Z。 */
  sentAt?: string;
}

export interface InvitationMessageInput extends InvitationHeaders {
  complete: boolean;
  text?: string;
  html?: string;
}

export interface InvitationInput {
  /** 每次独立提交一个不含邮箱地址的键。重试沿用，改期另取，不能复用节点 ID。 */
  eventId: string;
  fields?: InvitationFieldsPatch;
  message?: InvitationMessageInput;
}

/** 只供用户核对和复制，不渲染 HTML。index 按原始链接出现顺序从零计。 */
export interface InvitationLink {
  index: number;
  label: string;
  href: string;
}

export interface InvitationMessage extends InvitationHeaders {
  eventId: string;
  source: InvitationSource;
  text: string;
  links: readonly InvitationLink[];
}

export interface InvitationDetail extends InvitationState {
  fields: InvitationFields;
  sources: Partial<Record<keyof InvitationFields, InvitationSource>>;
  /** 按发送时刻倒序，同刻保持录入顺序。 */
  messages: readonly InvitationMessage[];
}

export type InvitationCommand = InvitationTarget & { expectedVersion: number } & (
  | { kind: 'save-invitation'; invitation: InvitationInput }
  | { kind: 'delete-message'; eventId: string }
  | { kind: 'clear-invitation' }
);

export type InvitationPartStatus = 'saved' | 'deleted' | 'notSubmitted';

/** 实例内按 eventId 去重。删除后不再保留用于精确重试的指纹。 */
export interface InvitationEvent extends InvitationTarget {
  eventId: string;
  bindingId?: string;
  policyVersion?: number;
  fields: InvitationPartStatus;
  message: InvitationPartStatus;
  fingerprint?: string;
  /** 同一场次换标识重发时只比对摘要，写入无需读取已有原文。 */
  messageFingerprint?: string;
}

/** 仅从已验证的服务端上下文传入，凭据不出现在邀请命令或回执中。 */
export interface InvitationAgent {
  bindingId: string;
  policyVersion: number;
}

export interface InvitationPolicy {
  version: number;
  available: boolean;
  bound: boolean;
  allowFields: boolean;
  allowMessage: boolean;
  mode: 'suggest' | 'confirm' | 'direct';
}

export type InvitationPolicyCommand = { expectedVersion: number } & (
  | { action: 'bind' | 'unbind' }
  | { action: 'update' } & Pick<InvitationPolicy, 'allowFields' | 'allowMessage' | 'mode'>
);

export type InvitationPolicyOutcome =
  | { status: 'confirmed'; policy: InvitationPolicy; credential?: string }
  | { status: 'rejected'; failure: { reason: string; message: string } }
  | { status: 'failed'; message: string }
  | { status: 'unconfirmed' };

/** 明确列举列表字段，避免从详情展开私有内容。 */
export function invitationState({ jobId, nodeId, entryStatus }: InvitationDetail): InvitationState {
  return { jobId, nodeId, entryStatus };
}
