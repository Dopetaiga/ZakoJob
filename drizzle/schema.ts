/**
 * 扎口Job 私有 Site 的 D1 表结构（drizzle-kit 生成迁移的来源）。
 *
 * 每份部署绑定自己的数据库，表只保存本实例所有者的数据：
 * - jobs：一条岗位一行，ID 为主键；领域资料与流程整体存进按版本定义的 JSON。
 * - preferences：开始页偏好，按 scope（shared/mobile/desktop）一行一条。
 * - completed_imports：整包导入的幂等标记，与导入写入共用同一批次。
 *
 * 首次访问不写任何初始化数据：由迁移建立结构，首次列表读取返回零条岗位。
 */

import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const jobs = sqliteTable('jobs', {
  /** 岗位稳定 ID，建档时由客户端生成，重送沿用同一 ID。 */
  id: text('id').primaryKey(),
  /** 乐观锁版本，条件更新时以它为守卫并递增。 */
  version: text('version').notNull(),
  /** 完整领域记录 JSON：profile、starred、flow、outcome（不含 version）。 */
  data: text('data').notNull(),
});

export const preferences = sqliteTable('preferences', {
  /** 偏好范围：shared、mobile、desktop。写一个范围不触碰其他范围。 */
  scope: text('scope').primaryKey(),
  /** 该范围的完整 JSON 值（shared 为布局，两端为覆盖对象）。 */
  data: text('data').notNull(),
});

export const completedImports = sqliteTable('completed_imports', {
  /** 导入批次的幂等标记。 */
  id: text('id').primaryKey(),
});

/** 普通读取只访问 jobs。信封列表只取此表的键和入口状态。 */
export const invitations = sqliteTable('invitations', {
  jobId: text('job_id').notNull().references(() => jobs.id),
  nodeId: text('node_id').notNull(),
  entryStatus: text('entry_status').notNull(),
  fields: text('fields').notNull(),
  sources: text('sources').notNull(),
}, t => [primaryKey({ columns: [t.jobId, t.nodeId] })]);

/** 每封原文独立一行，更新结构化资料不重写历史信件。 */
export const invitationMessages = sqliteTable('invitation_messages', {
  eventId: text('event_id').primaryKey(),
  jobId: text('job_id').notNull(),
  nodeId: text('node_id').notNull(),
  message: text('message').notNull(),
}, t => [index('invitation_messages_target').on(t.jobId, t.nodeId)]);

/** 事件键在本站唯一。清理副本时只保留最小回执，撤回后仍可阻止重放。 */
export const invitationEvents = sqliteTable('invitation_events', {
  eventId: text('event_id').primaryKey(),
  jobId: text('job_id').notNull(),
  nodeId: text('node_id').notNull(),
  receipt: text('receipt').notNull(),
}, t => [index('invitation_events_target').on(t.jobId, t.nodeId)]);

export const withdrawnNodes = sqliteTable('withdrawn_nodes', {
  nodeId: text('node_id').primaryKey(),
});

/** 当前实例仅一份策略。没有记录表示没有绑定，也没有授权。 */
export const invitationPolicy = sqliteTable('invitation_policy', {
  id: integer('id').primaryKey(),
  version: integer('version').notNull(),
  scopeHash: text('scope_hash').notNull(),
  bindingId: text('binding_id'),
  credentialHash: text('credential_hash'),
  allowFields: integer('allow_fields', { mode: 'boolean' }).notNull(),
  allowMessage: integer('allow_message', { mode: 'boolean' }).notNull(),
  mode: text('mode').notNull(),
}, t => [check('single_policy', sql`${t.id} = 1`)]);

export const invitationConfirmations = sqliteTable('invitation_confirmations', {
  tokenHash: text('token_hash').primaryKey(),
  bindingId: text('binding_id').notNull(),
  policyVersion: integer('policy_version').notNull(),
  fingerprint: text('fingerprint').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

/** D1 batch 内逐次断言前一条语句的影响行数，失败则回滚整批。 */
export const invitationWriteChecks = sqliteTable('invitation_write_checks', {
  affected: integer('affected').notNull(),
}, t => [check('invitation_write_conflict', sql`${t.affected} = 1`)]);

/** 兼容回退期间由运维写入，保留旧命令的入口停用及撤回清理。 */
export const invitationWritePause = sqliteTable('invitation_write_pause', {
  id: integer('id').primaryKey(),
});
