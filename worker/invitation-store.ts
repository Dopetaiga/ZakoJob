/** 私有 D1 数据只经服务端身份校验后的调用方访问。普通岗位、偏好和备份不读这些表。 */
import type {
  InvitationAgent, InvitationDetail, InvitationEvent, InvitationMessage, InvitationPolicy,
  InvitationState, JobCommand,
} from '../src/data/contract.ts';
import { applyInvitationChange, type InvitationChange } from '../src/data/invitations.ts';

export interface StoredInvitationPolicy {
  version: number;
  scopeHash: string;
  bindingId: string | null;
  credentialHash: string | null;
  allowFields: boolean;
  allowMessage: boolean;
  mode: InvitationPolicy['mode'];
}

interface Confirmation extends InvitationAgent {
  tokenHash: string;
  fingerprint: string;
}

export interface AgentWriteOptions extends InvitationAgent {
  confirmation?: Pick<Confirmation, 'tokenHash' | 'fingerprint'>;
  /** 服务端已校验的登记或改期命令，以及完整请求的指纹。 */
  command?: JobCommand;
  fingerprint?: string;
}

export const writesEnabled = 'NOT EXISTS (SELECT 1 FROM invitation_write_pause)';

export async function isInvitationWritePaused(db: D1Database): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM invitation_write_pause LIMIT 1').first();
}

export async function readInvitationPolicy(db: D1Database): Promise<StoredInvitationPolicy | null> {
  const row = await db.prepare(`SELECT version, scope_hash AS scopeHash, binding_id AS bindingId,
    credential_hash AS credentialHash, allow_fields AS allowFields, allow_message AS allowMessage, mode
    FROM invitation_policy WHERE id = 1`).first<StoredInvitationPolicy>();
  return row && { ...row, allowFields: !!row.allowFields, allowMessage: !!row.allowMessage };
}

/** 默认每次命中一行。整场清理按读取的回执数和消息数逐项断言。 */
type Write = D1PreparedStatement | [statement: D1PreparedStatement, expectedRows: number];

/** D1 条件写入零行本身不会中止 batch。紧随每条条件语句检查影响行数，约束失败回滚整批。 */
export async function commitWrites(db: D1Database, writes: Write[]): Promise<boolean> {
  if (writes.length === 1 && !Array.isArray(writes[0])) return (await writes[0].run()).meta.changes === 1;
  const checked = writes.flatMap(write => {
    const [statement, expected] = Array.isArray(write) ? write : [write, 1];
    return [statement, db.prepare('INSERT INTO invitation_write_checks (affected) VALUES (changes() = ?)').bind(expected)];
  });
  try {
    await db.batch([...checked, db.prepare('DELETE FROM invitation_write_checks')]);
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('invitation_write_conflict')) return false;
    throw error;
  }
}

/** 策略切换同时作废所有旧确认。CAS 未命中时不能删除另一端刚签发的确认。 */
export async function writeInvitationPolicy(
  db: D1Database, expectedVersion: number, next: StoredInvitationPolicy,
): Promise<boolean> {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || next.version !== expectedVersion + 1) {
    return false;
  }
  const values = [next.version, next.scopeHash, next.bindingId, next.credentialHash,
    Number(next.allowFields), Number(next.allowMessage), next.mode];
  const condition = next.bindingId === null ? '1' : writesEnabled;
  const write = expectedVersion === 0
    ? db.prepare(`INSERT INTO invitation_policy
        (id, version, scope_hash, binding_id, credential_hash, allow_fields, allow_message, mode)
        SELECT 1, ?, ?, ?, ?, ?, ?, ? WHERE ${condition} AND NOT EXISTS (SELECT 1 FROM invitation_policy)`)
        .bind(...values)
    : db.prepare(`UPDATE invitation_policy SET version = ?, scope_hash = ?, binding_id = ?,
        credential_hash = ?, allow_fields = ?, allow_message = ?, mode = ?
        WHERE id = 1 AND version = ? AND ${condition}`).bind(...values, expectedVersion);
  const [result] = await db.batch([
    write,
    db.prepare('DELETE FROM invitation_confirmations WHERE changes() = 1'),
  ]);
  return result.meta.changes === 1;
}

const confirmPolicy = `EXISTS (SELECT 1 FROM invitation_policy
  WHERE binding_id = ? AND version = ? AND mode = 'confirm') AND ${writesEnabled}`;
const unexpired = "expires_at > unixepoch('subsec') * 1000";

export async function createInvitationConfirmation(
  db: D1Database, confirmation: Confirmation & { expiresAt: number },
): Promise<boolean> {
  const { tokenHash, bindingId, policyVersion, fingerprint, expiresAt } = confirmation;
  const [, result] = await db.batch([
    db.prepare(`DELETE FROM invitation_confirmations WHERE NOT (${unexpired})`),
    db.prepare(`INSERT INTO invitation_confirmations
      (token_hash, binding_id, policy_version, fingerprint, expires_at)
      SELECT ?, ?, ?, ?, ? WHERE ? > unixepoch('subsec') * 1000 AND ${confirmPolicy}
      ON CONFLICT(token_hash) DO NOTHING`)
      .bind(tokenHash, bindingId, policyVersion, fingerprint, expiresAt, expiresAt, bindingId, policyVersion),
  ]);
  return result.meta.changes === 1;
}

function matchConfirmation(db: D1Database, action: 'SELECT 1' | 'DELETE', confirmation: Confirmation) {
  const { tokenHash, bindingId, policyVersion, fingerprint } = confirmation;
  return db.prepare(`${action} FROM invitation_confirmations
    WHERE token_hash = ? AND binding_id = ? AND policy_version = ? AND fingerprint = ?
      AND ${unexpired} AND ${confirmPolicy}`)
    .bind(tokenHash, bindingId, policyVersion, fingerprint, bindingId, policyVersion);
}

export async function isInvitationConfirmationValid(db: D1Database, confirmation: Confirmation): Promise<boolean> {
  return !!await matchConfirmation(db, 'SELECT 1', confirmation).first();
}

/** 限制条件拼入岗位的版本条件。逐次确认的消费与岗位写入还必须放进同一个 batch。 */
export function agentWriteGuard(db: D1Database, options?: AgentWriteOptions) {
  if (!options) return {
    condition: "NOT EXISTS (SELECT 1 FROM invitation_policy WHERE binding_id IS NOT NULL AND mode <> 'direct')",
    values: [], writes: [],
  };
  const { command, confirmation, bindingId, policyVersion } = options;
  const invitation = command && 'invitation' in command ? command.invitation : undefined;
  const needsFields = invitation?.fields || (command?.kind === 'update-step' && command.keepEntry);
  const condition = `EXISTS (SELECT 1 FROM invitation_policy
    WHERE binding_id = ? AND version = ? AND mode = ?
    ${needsFields ? 'AND allow_fields = 1' : ''}
    ${invitation?.message ? 'AND allow_message = 1' : ''})`;
  return {
    condition,
    values: [bindingId, policyVersion, confirmation ? 'confirm' : 'direct'],
    writes: confirmation
      ? [matchConfirmation(db, 'DELETE', { ...confirmation, bindingId, policyVersion })]
      : [],
  };
}

export async function listInvitationStates(db: D1Database): Promise<InvitationState[]> {
  const result = await db.prepare(`SELECT job_id AS jobId, node_id AS nodeId, entry_status AS entryStatus
    FROM invitations`).all<InvitationState>();
  return result.results;
}

interface DetailRow {
  entryStatus: InvitationState['entryStatus'];
  fields: string;
  sources: string;
}

function readFields(db: D1Database, jobId: string, nodeId: string) {
  return db.prepare(`SELECT entry_status AS entryStatus, fields, sources FROM invitations
    WHERE job_id = ? AND node_id = ?`).bind(jobId, nodeId);
}

function assembleDetail(
  jobId: string, nodeId: string, row: DetailRow | undefined, messages: InvitationMessage[],
): InvitationDetail | null {
  return row ? {
    jobId, nodeId, entryStatus: row.entryStatus, fields: JSON.parse(row.fields),
    sources: JSON.parse(row.sources), messages,
  } : null;
}

/** 指定场次的资料与信件取自同一快照。同一发送时刻保持录入顺序。 */
export async function getInvitation(
  db: D1Database, jobId: string, nodeId: string,
): Promise<InvitationDetail | null> {
  const [details, letters] = await db.batch<DetailRow | { message: string }>([
    readFields(db, jobId, nodeId),
    db.prepare(`SELECT message FROM invitation_messages
      WHERE job_id = ? AND node_id = ? ORDER BY rowid`).bind(jobId, nodeId),
  ]);
  const row = details.results[0] as DetailRow | undefined;
  if (!row) return null;
  const messages = (letters.results as { message: string }[])
    .map(({ message }) => JSON.parse(message) as InvitationMessage);
  const sent = (message: InvitationMessage) => message.sentAt ? Date.parse(message.sentAt) : -Infinity;
  messages.sort((a, b) => sent(b) - sent(a));
  return assembleDetail(jobId, nodeId, row, messages);
}

export async function readInvitationEvent(db: D1Database, eventId: string): Promise<InvitationEvent | null> {
  const row = await db.prepare('SELECT receipt FROM invitation_events WHERE event_id = ?')
    .bind(eventId).first<{ receipt: string }>();
  return row && JSON.parse(row.receipt);
}

export async function isNodeWithdrawn(db: D1Database, nodeId: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM withdrawn_nodes WHERE node_id = ?').bind(nodeId).first();
}

/** 写入只取场次资料、消息键和去重回执。历史正文不会参与重写或被拼回岗位。 */
async function readInvitationForChange(db: D1Database, jobId: string, nodeId: string, eventId?: string) {
  const [fields, keys, receipts, removed] = await db.batch([
    readFields(db, jobId, nodeId),
    db.prepare('SELECT event_id AS eventId FROM invitation_messages WHERE job_id = ? AND node_id = ?')
      .bind(jobId, nodeId),
    db.prepare(`SELECT receipt FROM invitation_events WHERE (job_id = ? AND node_id = ?) OR event_id = ?`)
      .bind(jobId, nodeId, eventId ?? null),
    db.prepare('SELECT 1 FROM withdrawn_nodes WHERE node_id = ?').bind(nodeId),
  ]);
  // 共享操作只按 eventId 筛选已有原文，去重使用回执中的摘要。只有本次新增的信件有完整内容。
  const detail = assembleDetail(jobId, nodeId, fields.results[0] as DetailRow, keys.results as InvitationMessage[]);
  const events = (receipts.results as { receipt: string }[]).map(row => JSON.parse(row.receipt) as InvitationEvent);
  return { detail, events, withdrawn: removed.results.length > 0 };
}

/** 调用方把这里返回的每条语句与岗位条件更新放入同一次 commitWrites。 */
export async function prepareInvitationWrites(
  db: D1Database, change: Pick<InvitationChange, 'previous' | 'job' | 'command'>, agent?: AgentWriteOptions,
) {
  const { command, job } = change;
  const writes: Write[] = [];
  const unchanged = { ok: true as const, job, writes, replay: false };
  if (!('nodeId' in command) && command.kind !== 'remove-latest-step') return unchanged;
  const { jobId } = command;
  const nodeId = command.kind === 'remove-latest-step' ? command.expectedLastNodeId : command.nodeId;
  const input = 'invitation' in command ? command.invitation : undefined;
  // 无扩展的新节点只需在岗位 INSERT/UPDATE 中拦截已撤回 ID。
  if (command.kind === 'log-step' && !input) return unchanged;
  if (command.kind === 'update-step' && command.payload.targetKind !== 'interview') return unchanged;
  const stored = await readInvitationForChange(db, jobId, nodeId, input?.eventId);
  const result = applyInvitationChange({ ...change, ...stored, agent });
  if (!result.ok) return result;
  if (result.replay) return { ...unchanged, job: result.job, replay: true };
  const { detail, events, withdrawn } = result;
  if (withdrawn) {
    writes.push(db.prepare('INSERT INTO withdrawn_nodes (node_id) VALUES (?) ON CONFLICT DO NOTHING').bind(nodeId));
  }
  if (detail && detail !== stored.detail) {
    writes.push(db.prepare(`INSERT INTO invitations (job_id, node_id, entry_status, fields, sources)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(job_id, node_id) DO UPDATE SET
      entry_status = excluded.entry_status, fields = excluded.fields, sources = excluded.sources`)
      .bind(jobId, nodeId, detail.entryStatus, JSON.stringify(detail.fields), JSON.stringify(detail.sources)));
  } else if (!detail && stored.detail) {
    writes.push(db.prepare('DELETE FROM invitations WHERE job_id = ? AND node_id = ?').bind(jobId, nodeId));
  }
  if (input) {
    // 新事件只能插入，不能接管并发提交的事件键。
    const event = events[0];
    const receipt = agent?.fingerprint ? { ...event, fingerprint: agent.fingerprint } : event;
    writes.push(db.prepare(`INSERT INTO invitation_events (receipt, event_id, job_id, node_id)
      VALUES (?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`)
      .bind(JSON.stringify(receipt), event.eventId, jobId, nodeId));
  } else if (events.length) {
    // 一次写入该场的全部删除标记，避免按原信数量增加 batch 语句。
    writes.push([db.prepare(`UPDATE invitation_events SET receipt = marker.value
      FROM json_each(?) AS marker WHERE job_id = ? AND node_id = ?
        AND event_id = json_extract(marker.value, '$.eventId')`)
      .bind(JSON.stringify(events), jobId, nodeId), events.length]);
  }
  if (input?.message) {
    const message = detail?.messages.find(m => m.eventId === input.eventId);
    if (!message?.text) throw new Error('新增原文未能保存。');
    writes.push(db.prepare(`INSERT INTO invitation_messages (event_id, job_id, node_id, message)
      VALUES (?, ?, ?, ?)`).bind(message.eventId, jobId, nodeId, JSON.stringify(message)));
  }
  if (command.kind === 'delete-message') {
    writes.push(db.prepare('DELETE FROM invitation_messages WHERE job_id = ? AND node_id = ? AND event_id = ?')
      .bind(jobId, nodeId, command.eventId));
  } else if (!detail && stored.detail?.messages.length) {
    writes.push([db.prepare('DELETE FROM invitation_messages WHERE job_id = ? AND node_id = ?')
      .bind(jobId, nodeId), stored.detail.messages.length]);
  }
  return { ...unchanged, job: result.job };
}
