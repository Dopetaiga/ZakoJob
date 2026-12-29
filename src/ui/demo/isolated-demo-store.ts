import { encodeBackup } from '../../data/backup.ts';
import { dispatchCreateJobCommand, dispatchJobCommand, validateJobCommand } from '../../data/commands.ts';
import {
  defaultBoardPreferences, type CommandOutcome, type InvitationCommand, type InvitationDetail,
  type InvitationEvent, type JobBoardStore, type JobCommand,
} from '../../data/contract.ts';
import { applyInvitationChange, invitationState } from '../../data/invitations.ts';
import type { Job, JobActionResult } from '../../domain/index.ts';
import type { DemoInvitation } from './invitation-samples.ts';

function sessionKey(jobId: string, nodeId: string): string {
  return JSON.stringify([jobId, nodeId]);
}

function reject(message: string): CommandOutcome {
  return { status: 'rejected', failure: { reason: 'invalidInput', message } };
}

/** 每次切换场景重建。只在内存中提交，不打开个人看板数据库或请求站点接口。 */
export function createIsolatedDemoStore(initialJobs: Job[], samples: DemoInvitation[] = []): JobBoardStore {
  let jobs = structuredClone(initialJobs);
  let prefs = defaultBoardPreferences();
  const details = new Map<string, InvitationDetail>();
  const receipts = new Map<string, InvitationEvent>();
  const withdrawn = new Set<string>();

  function submit(command: JobCommand | InvitationCommand): CommandOutcome {
    const { jobId, kind } = command;
    const previous = jobs.find(job => job.id === jobId) ?? null;
    const standalone = kind === 'save-invitation' || kind === 'delete-message' || kind === 'clear-invitation';
    if (!standalone) {
      const issue = validateJobCommand(command);
      if (issue) return reject(issue);
    }
    // 已有回执时先核对重试，不让旧版本号或同 ID 节点阻止原提交读回。
    const knownEvent = 'invitation' in command && command.invitation && receipts.has(command.invitation.eventId);
    let result: JobActionResult;
    if (kind === 'create-job') {
      if (previous) return reject('岗位已存在。');
      result = dispatchCreateJobCommand(command);
    } else {
      if (!previous) return reject('岗位不存在。');
      result = standalone || knownEvent ? { ok: true, job: previous } : dispatchJobCommand(previous, command);
    }
    if (!result.ok) return { status: 'rejected', failure: result.failure };

    const nodeId = kind === 'remove-latest-step' ? command.expectedLastNodeId
      : 'nodeId' in command ? command.nodeId : undefined;
    const key = nodeId && sessionKey(jobId, nodeId);
    const next = applyInvitationChange({
      previous, job: result.job, command, events: [...receipts.values()],
      detail: key ? details.get(key) ?? null : null,
      withdrawn: !!key && withdrawn.has(key),
    });
    if (!next.ok) return { status: 'rejected', failure: next.failure };
    if (!next.replay) {
      if (previous) jobs = jobs.map(item => item.id === jobId ? next.job : item);
      else jobs.push(next.job);
      if (key) {
        if (next.detail) details.set(key, next.detail);
        else details.delete(key);
        if (next.withdrawn) withdrawn.add(key);
      }
      for (const event of next.events) receipts.set(event.eventId, event);
    }
    return { status: 'confirmed', job: structuredClone(next.job) };
  }

  for (const sample of samples) {
    const job = jobs.find(item => item.id === sample.jobId);
    if (!job || submit({ kind: 'save-invitation', expectedVersion: job.version, ...sample }).status !== 'confirmed') {
      throw new Error(`邀请样例无法初始化：${sample.nodeId}`);
    }
  }

  return {
    mode: 'indexeddb',
    async listJobs() {
      return { ok: true, value: structuredClone(jobs) };
    },
    async getJob(jobId) {
      return { ok: true, value: structuredClone(jobs.find(job => job.id === jobId) ?? null) };
    },
    async listInvitationStates() {
      return { ok: true, value: [...details.values()].map(invitationState) };
    },
    async getInvitation(jobId, nodeId) {
      return { ok: true, value: structuredClone(details.get(sessionKey(jobId, nodeId)) ?? null) };
    },
    async submitJobCommand(command) {
      return submit(command);
    },
    async submitInvitation(command) {
      return submit(command);
    },
    async getPreferences() {
      return { ok: true, value: structuredClone(prefs) };
    },
    async savePreferences(patch) {
      prefs = structuredClone({
        shared: patch.shared ?? prefs.shared,
        mobile: patch.mobile ?? prefs.mobile,
        desktop: patch.desktop ?? prefs.desktop,
      });
      return { status: 'confirmed', preferences: structuredClone(prefs) };
    },
    async exportSnapshot() {
      return { ok: true, backup: encodeBackup(jobs, prefs) };
    },
    async importBackup() {
      return { status: 'rejected', reason: 'targetNotEmpty', message: '演示样例不支持导入覆盖。' };
    },
  };
}
