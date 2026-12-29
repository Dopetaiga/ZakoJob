/**
 * 私有邀请领域入口。邀请只通过 jobId、nodeId 与面试关联，岗位仍是轮次、
 * 时间、时区、状态和版本的唯一来源。列表用 invitationState，详情只按需读取。
 *
 * 手动填写只提交本次更正的字段，null 表示明确清空。保存原文需逐封确认
 * complete，缺少头信息时标为手动补充。助手提交必须保留完整头信息和发送偏移量。
 * 单封上限 256 KiB，按规范化后包含头、正文、链接映射和元数据的 JSON 的
 * UTF-8 字节数计算。每个原始文本或 HTML 表示也受同一上限约束，超限整次拒绝。
 *
 * 原文及 links 始终作可复制的纯文本处理。只在用户明确选择或通知已核实后
 * 写入 fields.entryUrl。展示一键入口前调用 getInvitationEntry，禁止从历史信件推导。
 * 事件键用 1 至 160 个英文字母、数字、点、下划线、冒号或短横线，不能含邮箱地址。
 * 来源键、回执、授权与详情不进入普通岗位、预填链接或备份。
 */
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
  /** 按发送时刻倒序，同刻保持录入顺序。未知发送时间的手动材料排在最后。 */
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
