import type { InvitationPolicy, InvitationPolicyOutcome } from '../src/data/contract.ts';
import { AgentInputError, parseAgentWrite, requireFields, requireVersion, type AgentWrite } from './agent-input.ts';
import {
  fingerprintCommand, hashSecret, identifyScope, issueSecret, matchesCredential, type Connection,
} from './invitation-credentials.ts';
import {
  createInvitationConfirmation, isInvitationConfirmationValid, isInvitationWritePaused, readInvitationEvent,
  readInvitationPolicy, writeInvitationPolicy, type AgentWriteOptions, type StoredInvitationPolicy,
} from './invitation-store.ts';

function disabled(scopeHash: string, version: number): StoredInvitationPolicy {
  return {
    scopeHash, version, bindingId: null, credentialHash: null,
    allowFields: false, allowMessage: false, mode: 'suggest',
  };
}

function deny(): never {
  throw new AgentInputError('请核对当前专属连接、授权范围和本次确认。', 403);
}

/** 轮换实例、站主或共用凭据后永久作废旧绑定。条件写失败不能沿用读到的旧授权。 */
async function currentPolicy(db: D1Database, connection: Connection) {
  const scope = await identifyScope(connection);
  const policy = await readInvitationPolicy(db);
  if (!policy?.bindingId) return disabled(scope, policy?.version ?? 0);
  if (policy.scopeHash === scope) return policy;
  const reset = disabled(scope, policy.version + 1);
  if (!await writeInvitationPolicy(db, policy.version, reset)) deny();
  return reset;
}

function publicPolicy(policy: StoredInvitationPolicy, available: boolean): InvitationPolicy {
  const { version, allowFields, allowMessage, mode } = policy;
  return { version, allowFields, allowMessage, mode, available, bound: !!policy.bindingId };
}

export async function ownerPolicy(db: D1Database, connection: Connection, enabled: boolean) {
  return publicPolicy(await currentPolicy(db, connection), enabled && !await isInvitationWritePaused(db));
}

function policyConflict(): InvitationPolicyOutcome {
  return { status: 'rejected', failure: { reason: 'versionConflict', message: '连接或授权已变化，请重新读取。' } };
}

export async function changePolicy(
  db: D1Database, connection: Connection, enabled: boolean, body: unknown,
): Promise<InvitationPolicyOutcome> {
  requireFields(body, ['action', 'expectedVersion', 'mode', 'allowFields', 'allowMessage']);
  const { action, expectedVersion, mode, allowFields, allowMessage } = body;
  if (action !== 'update') requireFields(body, ['action', 'expectedVersion']);
  const current = await currentPolicy(db, connection);
  if (current.version !== expectedVersion) return policyConflict();
  const available = enabled && !await isInvitationWritePaused(db);
  if (!available && action !== 'unbind') deny();
  let next = disabled(current.scopeHash, current.version + 1);
  let credential: string | undefined;
  if (action === 'bind' && !current.bindingId) {
    credential = issueSecret();
    next.bindingId = crypto.randomUUID();
    next.credentialHash = await hashSecret('connection', credential);
  } else if (action === 'update' && current.bindingId) {
    if (typeof allowFields !== 'boolean' || typeof allowMessage !== 'boolean' ||
        (mode !== 'direct' && mode !== 'suggest' && mode !== 'confirm')) deny();
    next = { ...current, version: next.version, allowFields, allowMessage, mode };
  } else if (action !== 'unbind' || !current.bindingId) {
    deny();
  }
  if (!await writeInvitationPolicy(db, expectedVersion, next)) return policyConflict();
  return { status: 'confirmed', policy: publicPolicy(next, available), ...(credential && { credential }) };
}

function checkScope(policy: StoredInvitationPolicy, write: AgentWrite) {
  const invitation = 'invitation' in write.parsed ? write.parsed.invitation : undefined;
  if (invitation && (invitation.policyVersion !== policy.version ||
      ((invitation.input.fields || invitation.keepEntry) && !policy.allowFields) ||
      (invitation.input.message && !policy.allowMessage))) deny();
}

/** 只能由站主经同源接口签发。凭据交由可信宿主保存，工具本身无签发权限。 */
export async function issueConfirmation(db: D1Database, connection: Connection, body: unknown) {
  requireFields(body, ['policyVersion', 'command']);
  requireVersion(body.policyVersion);
  const policy = await currentPolicy(db, connection);
  if (!policy.bindingId || policy.version !== body.policyVersion || policy.mode !== 'confirm') deny();
  if (!body.command || typeof body.command !== 'object' || Array.isArray(body.command)) deny();
  const { kind, ...args } = body.command as Record<string, unknown>;
  if (typeof kind !== 'string') deny();
  const write = parseAgentWrite(kind, args);
  checkScope(policy, write);
  if (write.name === 'record_progress') {
    const { jobId, expectedVersion, newJobId, createIfMissing } = write.parsed;
    // 不能授权由候选匹配在确认之后才决定的目标。
    if (expectedVersion === undefined ? (!newJobId || !createIfMissing || jobId) : !jobId) deny();
  }
  const confirmation = issueSecret();
  const expiresAt = Date.now() + 5 * 60_000;
  const created = await createInvitationConfirmation(db, {
    bindingId: policy.bindingId, policyVersion: policy.version, expiresAt,
    tokenHash: await hashSecret('confirmation', confirmation),
    fingerprint: await fingerprintCommand(policy.bindingId, policy.version, kind, args),
  });
  if (!created) deny();
  return { confirmation, expiresAt };
}

/** 没有专属身份的通道只保留原有权限。已绑定时，不能靠省略请求头绕过写入策略。 */
export async function authorizeWrite(
  db: D1Database, connection: Connection | undefined, write: AgentWrite,
): Promise<AgentWriteOptions | undefined> {
  const extended = 'invitation' in write.parsed && !!write.parsed.invitation;
  if (!connection) {
    if (extended) deny();
    return;
  }
  const policy = await currentPolicy(db, connection);
  if (connection.credential === null && connection.confirmation === null && !extended &&
      (!policy.bindingId || policy.mode === 'direct')) return;
  if (!policy.bindingId || policy.mode === 'suggest' ||
      !await matchesCredential(connection.credential, policy.credentialHash)) deny();
  checkScope(policy, write);
  const options: AgentWriteOptions = { bindingId: policy.bindingId, policyVersion: policy.version };
  if (extended || policy.mode === 'confirm') {
    options.fingerprint = await fingerprintCommand(policy.bindingId, policy.version, write.name, write.args);
  }
  if (policy.mode === 'confirm') {
    if (!connection.confirmation || !/^[0-9a-f]{64}$/.test(connection.confirmation)) deny();
    const tokenHash = await hashSecret('confirmation', connection.confirmation);
    options.confirmation = { tokenHash, fingerprint: options.fingerprint! };
    if (!await isInvitationConfirmationValid(db, { ...options, ...options.confirmation })) deny();
  } else if (connection.confirmation) deny();
  return options;
}

/** 对其他绑定和不存在的事件给出相同结果，不公开事件键、来源或目标。 */
export async function invitationStatus(db: D1Database, connection: Connection | undefined, eventId?: string) {
  // 只读工具不处理换绑。范围不符时不取事件，也不能因一次查询改变本站策略。
  const policy = connection?.credential ? await readInvitationPolicy(db) : null;
  const verified = policy?.bindingId && connection && policy.scopeHash === await identifyScope(connection) &&
    await matchesCredential(connection.credential, policy.credentialHash);
  if (eventId) {
    const event = verified ? await readInvitationEvent(db, eventId) : null;
    if (!verified || !event || event.bindingId !== policy?.bindingId ||
        (await readInvitationPolicy(db))?.bindingId !== policy.bindingId) {
      return { fields: 'unknown', message: 'unknown' };
    }
    return { fields: event.fields, message: event.message };
  }
  if (!verified || !policy || await isInvitationWritePaused(db)) {
    return { bound: false, policyVersion: null, allowFields: false, allowMessage: false };
  }
  return {
    bound: true, mode: policy.mode, policyVersion: policy.version,
    allowFields: policy.mode !== 'suggest' && policy.allowFields,
    allowMessage: policy.mode !== 'suggest' && policy.allowMessage,
  };
}
