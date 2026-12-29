import type { BackupFile, JobBoardStore } from '../../src/data/contract.ts';
import { inferNextInterviewRound, matchJob, type Job } from '../../src/domain/index.ts';
import { assertDeepEqual, assertEqual, assertOk, assertPresent, type ScenarioContext } from './store-assert.ts';

// 固定旧版 v1 输入，避免用当前导出器生成期望值。旧记录允许有时刻而无时区。
export const legacyBackup: BackupFile = {
  format: 'zakoujob-backup', version: 1,
  preferences: {
    shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
    desktop: { overridden: false }, mobile: { overridden: false },
  },
  applications: [
    {
      id: 'qa-v1-1', version: 4, profile: { company: '云杉', position: '研发' },
      outcome: null, starred: true,
      flow: [{
        id: 'start-at-second', kind: 'interview', round: '二面', status: 'done',
        scheduledAt: { precision: 'datetime', date: '2026-11-30', time: '23:55', timeZone: 'America/Los_Angeles' },
      }],
    },
    {
      id: 'qa-v1-2', version: 7, profile: { company: '白榆', position: '测试' },
      outcome: null, starred: false,
      flow: [
        { id: 'first', kind: 'interview', round: '一面', status: 'done',
          scheduledAt: { precision: 'datetime', date: '2026-11-24', time: '15:00' } },
        { id: 'second', kind: 'interview', round: '二面', status: 'pending',
          scheduledAt: { precision: 'date', date: '2026-11-27' } },
      ],
    },
    {
      id: 'qa-v1-3', version: 5, profile: { company: '红杉', position: '运维' },
      outcome: { status: 'declinedByUser' }, starred: false,
      flow: [
        { id: 'oc', kind: 'oc' },
        { id: 'offer', kind: 'offer', replyDeadline: { precision: 'date', date: '2026-12-10' } },
      ],
    },
  ],
};

async function readJob(store: JobBoardStore, id: string): Promise<Job> {
  return assertPresent(assertOk(await store.getJob(id), '按 ID 重读失败'), '重读未找到申请');
}

/** 重开以后先核对全量记录，确认导出没有携带轮次计数或其他派生字段。 */
export async function verifyReopenedBackup(store: JobBoardStore): Promise<BackupFile> {
  const jobs = assertOk(await store.listJobs(), '重开读取失败');
  assertDeepEqual(jobs, legacyBackup.applications, 'v1 结果、版本、节点顺序、状态和时间应原样保留');
  assertEqual(inferNextInterviewRound(jobs[0].flow), '三面', '首条已面二面后应推算三面');
  assertDeepEqual(matchJob(jobs, jobs[2].profile), { kind: 'ended', candidates: [jobs[2]] },
    '恢复后不能自动沿用已拒的申请');
  const result = await store.exportSnapshot();
  if (!result.ok) throw new Error('无法导出恢复后的 v1 备份');
  assertDeepEqual(result.backup, legacyBackup, '重开后的导出与旧版输入一致');
  return result.backup;
}

/** 一个客户端写入，另一个客户端重读。每次推算重新打开存储并以实读流程为准。 */
export async function verifyRoundCorrections({ openStore }: ScenarioContext): Promise<void> {
  const writer = await openStore();
  const reader = await openStore();
  const [, original, ended] = legacyBackup.applications;
  const { id: jobId } = original;
  assertDeepEqual(await readJob(reader, jobId), original, '更正前完整记录');
  const removed = await writer.submitJobCommand({
    kind: 'remove-latest-step', jobId, expectedVersion: 7, expectedLastNodeId: 'second',
  });
  assertEqual(removed.status, 'confirmed', '撤回二面');
  const afterRemoval = { ...original, version: 8, flow: original.flow.slice(0, 1) };
  assertDeepEqual(await readJob(reader, jobId), afterRemoval, '另一端可见撤回后的版本与历史');
  const reopened = await readJob(await openStore(), jobId);
  assertEqual(inferNextInterviewRound(reopened.flow), '二面', '撤回不计场次');

  const renamed = await writer.submitJobCommand({
    kind: 'update-step', jobId, expectedVersion: reopened.version, nodeId: 'first',
    payload: { targetKind: 'interview', patch: { round: '三面' } },
  });
  assertEqual(renamed.status, 'confirmed', '更正仅存面试的轮次');
  const corrected = await readJob(await openStore(), jobId);
  assertDeepEqual(corrected, { ...original, version: 9, flow: [{ ...original.flow[0], round: '三面' }] },
    '更正只改变轮次和版本，旧时刻仍无时区');
  assertEqual(inferNextInterviewRound(corrected.flow), '四面', '更正后以新轮次推算');

  const restored = await writer.submitJobCommand({
    kind: 'clear-outcome', jobId: ended.id, expectedVersion: ended.version,
  });
  assertEqual(restored.status, 'confirmed', '站主手动恢复申请');
  const jobs = assertOk(await reader.listJobs(), '恢复后重读');
  assertDeepEqual(matchJob(jobs, ended.profile), {
    kind: 'matched', candidates: [{ ...ended, outcome: null, version: 6 }],
  }, '恢复后按最新版本匹配，保留原书面 Offer 和答复日期');
}
