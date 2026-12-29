import type { Job } from '../../domain/index.ts';
import type {
  CommandOutcome, InvitationCommand, InvitationDetail, InvitationEvent, JobCommand,
} from '../contract.ts';
import { dispatchCreateJobCommand, dispatchJobCommand } from '../commands.ts';
import { applyInvitationChange, invitationState } from '../invitations.ts';
import { readMessageKeys, saveMessages } from './messages.ts';
import {
  DETAILS_STORE, EVENTS_STORE, INTERVIEW_INDEX, JOBS_STORE, STATES_STORE, WITHDRAWN_STORE,
  promisifyRequest,
} from './database.ts';

type Change = JobCommand | InvitationCommand;

function isInvitationCommand(command: Change): command is InvitationCommand {
  return command.kind === 'save-invitation' || command.kind === 'delete-message' ||
    command.kind === 'clear-invitation';
}

/** 旧命令改期或撤回也要检查邀请。改名、改状态和更改申请结果不访问正文。 */
function selectInvitationNodeId(command: Change): string | undefined {
  if (isInvitationCommand(command)) return command.nodeId;
  if (command.kind === 'log-step' && command.invitation) return command.nodeId;
  if (command.kind === 'update-step' && command.payload.targetKind === 'interview' &&
      (command.invitation || command.keepEntry || command.payload.patch.scheduledAt !== undefined)) {
    return command.nodeId;
  }
  if (command.kind === 'remove-latest-step') return command.expectedLastNodeId;
}

/** 已经校验过结构。事务中只等待同一事务的 IDB 请求，不跨网络或定时器。 */
export async function saveBoardChange(tx: IDBTransaction, command: Change): Promise<CommandOutcome> {
  const jobs = tx.objectStore(JOBS_STORE);
  const current = await promisifyRequest(jobs.get(command.jobId) as IDBRequest<Job | undefined>);
  if (command.kind === 'create-job') {
    if (current) return { status: 'rejected', failure: { reason: 'versionConflict' } };
    const created = dispatchCreateJobCommand(command);
    if (!created.ok) return { status: 'rejected', failure: created.failure };
    await promisifyRequest(jobs.add(created.job));
    return { status: 'confirmed', job: created.job };
  }
  if (!current) {
    return { status: 'rejected', failure: { reason: 'invalidInput', message: '岗位不存在，请刷新核对。' } };
  }

  // 稳定节点 ID 一旦撤回，换岗位或移除邀请扩展都不能让旧任务重建它。
  if (command.kind === 'log-step' &&
      await promisifyRequest(tx.objectStore(WITHDRAWN_STORE).get(command.nodeId))) {
    return { status: 'rejected', failure: { reason: 'invalidInput', message: '该节点已撤回，请重新核对。' } };
  }
  const nodeId = selectInvitationNodeId(command);
  const eventId = 'invitation' in command && command.invitation?.eventId;
  // 命中全库事件键时不再执行岗位动作。下方由领域层核对原请求、目标和实际保存的内容。
  const receipt = eventId ? await promisifyRequest(
    tx.objectStore(EVENTS_STORE).get(eventId) as IDBRequest<InvitationEvent | undefined>,
  ) : undefined;
  let job = current;
  if (!receipt && !isInvitationCommand(command)) {
    const applied = dispatchJobCommand(current, command);
    if (!applied.ok) return { status: 'rejected', failure: applied.failure };
    job = applied.job;
  }
  if (!nodeId) {
    await promisifyRequest(jobs.put(job));
    return { status: 'confirmed', job };
  }

  const key = [current.id, nodeId];
  const details = tx.objectStore(DETAILS_STORE);
  const states = tx.objectStore(STATES_STORE);
  const receipts = tx.objectStore(EVENTS_STORE);
  const [stored, events] = await Promise.all([
    promisifyRequest(details.get(key) as IDBRequest<InvitationDetail | undefined>),
    receipt ? [receipt] : promisifyRequest(receipts.index(INTERVIEW_INDEX).getAll(key) as IDBRequest<InvitationEvent[]>),
  ]);
  const detail = stored ? await readMessageKeys(tx, stored) : null;
  const result = applyInvitationChange({ previous: current, job, command, detail, events });
  if (!result.ok) return { status: 'rejected', failure: result.failure };
  if (result.replay) return { status: 'confirmed', job: current };

  await promisifyRequest(jobs.put(result.job));
  if (result.detail !== detail) {
    const next = await saveMessages(tx, detail, result.detail, result.job.version);
    if (next) {
      await promisifyRequest(details.put(next));
      await promisifyRequest(states.put(invitationState(next)));
    } else {
      await promisifyRequest(details.delete(key));
      await promisifyRequest(states.delete(key));
    }
  }
  for (const event of result.events) await promisifyRequest(receipts.put(event));
  if (result.withdrawn) await promisifyRequest(tx.objectStore(WITHDRAWN_STORE).put(true, nodeId));
  return { status: 'confirmed', job: result.job };
}
