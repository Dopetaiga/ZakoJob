/** 私有 D1 数据只经服务端身份校验后的调用方访问。普通岗位、偏好和备份不读这些表。 */
import type {
  InvitationAgent, InvitationDetail, InvitationEvent, InvitationMessage, InvitationPolicy,
  InvitationState, JobCommand,
} from '../src/data/contract.ts';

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

const writesEnabled = 'NOT EXISTS (SELECT 1 FROM invitation_write_pause)';

export async function isInvitationWritePaused(db: D1Database): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM invitation_write_pause LIMIT 1').first();
}

export async function readInvitationPolicy(db: D1Database): Promise<StoredInvitationPolicy | null> {
  const row = await db.prepare(`SELECT version, scope_hash AS scopeHash, binding_id AS bindingId,
    credential_hash AS credentialHash, allow_fields AS allowFields, allow_message AS allowMessage, mode
    FROM invitation_policy WHERE id = 1`).first<StoredInvitationPolicy>();
  return row && { ...row, allowFields: !!row.allowFields, allowMessage: !!row.allowMessage };
}

/** D1 条件写入零行本身不会中止 batch。紧随每条条件语句检查影响行数，约束失败回滚整批。 */
export async function commitWrites(db: D1Database, writes: D1PreparedStatement[]): Promise<boolean> {
  if (writes.length === 1) return (await writes[0].run()).meta.changes === 1;
  const checked = writes.flatMap(write => [
    write, db.prepare('INSERT INTO invitation_write_checks (affected) VALUES (changes())'),
  ]);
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
  const condition = `EXISTS (SELECT 1 FROM invitation_policy
    WHERE binding_id = ? AND version = ? AND mode = ?
    ${invitation?.fields ? 'AND allow_fields = 1' : ''}
    ${invitation?.message ? 'AND allow_message = 1' : ''})`;
  return {
    condition: invitation ? `${condition} AND ${writesEnabled}` : condition,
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

/** 指定场次的资料与信件取自同一快照。同一发送时刻保持录入顺序。 */
export async function getInvitation(
  db: D1Database, jobId: string, nodeId: string,
): Promise<InvitationDetail | null> {
  const [details, letters] = await db.batch<DetailRow | { message: string }>([
    db.prepare(`SELECT entry_status AS entryStatus, fields, sources FROM invitations
      WHERE job_id = ? AND node_id = ?`).bind(jobId, nodeId),
    db.prepare(`SELECT message FROM invitation_messages
      WHERE job_id = ? AND node_id = ? ORDER BY rowid`).bind(jobId, nodeId),
  ]);
  const row = details.results[0] as DetailRow | undefined;
  if (!row) return null;
  const messages = (letters.results as { message: string }[])
    .map(({ message }) => JSON.parse(message) as InvitationMessage);
  const sent = (message: InvitationMessage) => message.sentAt ? Date.parse(message.sentAt) : 0;
  messages.sort((a, b) => sent(b) - sent(a));
  return {
    jobId, nodeId, entryStatus: row.entryStatus, fields: JSON.parse(row.fields),
    sources: JSON.parse(row.sources), messages,
  };
}

export async function readInvitationEvent(db: D1Database, eventId: string): Promise<InvitationEvent | null> {
  const row = await db.prepare('SELECT receipt FROM invitation_events WHERE event_id = ?')
    .bind(eventId).first<{ receipt: string }>();
  return row && JSON.parse(row.receipt);
}

export async function isNodeWithdrawn(db: D1Database, nodeId: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM withdrawn_nodes WHERE node_id = ?').bind(nodeId).first();
}
