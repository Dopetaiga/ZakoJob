/** 两端共用的虚构数据与断言。只通过 JobBoardStore 访问，返回值仅为普通岗位快照。 */
import {
  defaultBoardPreferences, type BackupFile, type CommandOutcome, type JobBoardStore, type JobCommand,
} from '../../src/data/contract.ts';
import type { Job } from '../../src/domain/types.ts';
import { assertDeepEqual, assertEqual, assertOk, assertPresent, type ScenarioContext } from './store-assert.ts';

const profile = { company: '虚构云帆', position: '工程师' };
const jobId = 'mail-job-90210';
const firstId = 'mail-node-a1';
const nodeId = 'mail-node-b2';
const target = { jobId, nodeId };
const firstStep = {
  kind: 'interview', round: '技术面', scheduledAt: { precision: 'date', date: '2027-01-09' },
} as const;
const secondStep = {
  kind: 'interview', round: '技术面',
  scheduledAt: { precision: 'datetime', date: '2027-01-10', time: '21:40', timeZone: 'America/Los_Angeles' },
} as const;
const entryUrl = 'https://rooms.example.test/join/blue?code=fictional';
const invitation = {
  eventId: 'notice-blue', fields: { entryUrl, preparation: '虚构材料一份' },
  message: {
    subject: '虚构面试', sender: 'hr@example.test', sentAt: '2027-01-07T08:30:00-08:00',
    text: '虚构的第二次技术面邀请。\n\n招聘组', complete: true,
  },
};
export const secondInterview = {
  kind: 'log-step', ...target, expectedVersion: 2, step: secondStep, invitation,
} as const satisfies JobCommand;

function confirmed(result: CommandOutcome, version: number): Job {
  if (result.status !== 'confirmed') throw new Error(`期望版本 ${version} 已提交，收到 ${result.status}`);
  assertEqual(result.job.version, version, '岗位仅推进一次版本');
  return result.job;
}

export async function startWithFirstInterview(store: JobBoardStore) {
  confirmed(await store.submitJobCommand({ kind: 'create-job', jobId, input: profile }), 1);
  return confirmed(await store.submitJobCommand({
    kind: 'log-step', jobId, nodeId: firstId, expectedVersion: 1, step: firstStep,
  }), 2);
}

async function readJob(store: JobBoardStore) {
  return assertPresent(assertOk(await store.getJob(jobId), '读取岗位'), '目标岗位不存在');
}

async function detail(store: JobBoardStore) {
  return assertPresent(assertOk(await store.getInvitation!(jobId, nodeId), '读取邀请'), '邀请不存在');
}

async function snapshot(store: JobBoardStore) {
  const result = await store.exportSnapshot();
  if (!result.ok) throw new Error('导出岗位快照失败');
  return result.backup;
}

export async function verifyInvitationLifecycle({ openStore }: ScenarioContext): Promise<BackupFile> {
  const writer = await openStore();
  const first = await startWithFirstInterview(writer);
  const second = confirmed(await writer.submitJobCommand(secondInterview), 3);
  const expected = {
    ...first, version: 3, flow: [
      { ...firstStep, id: firstId, status: 'done', passedBy: { nodeId, previousStatus: 'pending' } },
      { ...secondStep, id: nodeId, status: 'pending' },
    ],
  };
  assertDeepEqual(second, expected, '同名两场独立，前一场晋级，确认结果不含邀请');
  const reader = await openStore();
  assertDeepEqual(await readJob(reader), expected, '重开后晋级依据仍在');
  assertDeepEqual(assertOk(await reader.listJobs(), '读取岗位列表'), [expected], '列表没有邀请私有字段');
  assertDeepEqual(assertOk(await reader.listInvitationStates!(), '读取状态'),
    [{ ...target, entryStatus: 'active' }], '状态与详情分开读取');
  assertEqual(assertOk(await reader.getInvitation!(jobId, firstId), '查询前一场'), null, '前一场没有邀请');
  const original = await detail(reader);
  assertEqual(original.messages[0]?.text, invitation.message.text, '保留原文段落');
  assertDeepEqual(original.fields, invitation.fields, '入口与准备事项属于指定场次');
  const backup = await snapshot(reader);
  assertDeepEqual(backup, {
    format: 'zakoujob-backup', version: 1, applications: [expected], preferences: defaultBoardPreferences(),
  }, 'v1 业务备份保留晋级和旧业务 ID，排除所有私有资料和回执');

  confirmed(await reader.submitJobCommand(secondInterview), 3);
  assertEqual((await reader.submitJobCommand({
    ...secondInterview, invitation: { ...invitation, fields: { preparation: '改动原事实' } },
  })).status, 'rejected', '同事件不同内容拒绝');
  assertEqual((await reader.submitInvitation!({
    kind: 'save-invitation', jobId, nodeId: firstId, expectedVersion: 3, invitation,
  })).status, 'rejected', '其他场次不能接管事件键');
  assertDeepEqual(await detail(reader), original, '重试不新增副本');

  const extra = {
    kind: 'save-invitation', ...target, expectedVersion: 3,
    invitation: { eventId: 'notice-extra', message: { ...invitation.message, text: '第二封虚构补充' } },
  } as const;
  confirmed(await writer.submitInvitation!(extra), 4);
  confirmed(await reader.submitInvitation!(extra), 4);
  assertDeepEqual((await detail(reader)).messages.map(m => m.eventId),
    [invitation.eventId, extra.invitation.eventId], '同发送时刻按录入次序，重复提交无副本');
  const move = {
    kind: 'update-step', ...target, expectedVersion: 3,
    payload: { targetKind: 'interview', patch: { scheduledAt: { ...secondStep.scheduledAt, time: '22:00' } } },
  } as const;
  assertDeepEqual(await reader.submitJobCommand(move),
    { status: 'rejected', failure: { reason: 'versionConflict' } }, '仅邀请变更也会阻止旧版本改期');
  confirmed(await writer.submitJobCommand({ ...move, expectedVersion: 4, keepEntry: true }), 5);
  assertEqual((await detail(reader)).entryStatus, 'active', '明确沿用');
  confirmed(await writer.submitJobCommand({
    ...move, expectedVersion: 5, payload: { targetKind: 'interview', patch: { scheduledAt: null } },
  }), 6);
  assertEqual((await detail(reader)).entryStatus, 'review', '旧命令清除时间也停用入口');
  confirmed(await writer.submitJobCommand({
    kind: 'record-outcome', jobId, expectedVersion: 6, status: 'closedByEmployer',
  }), 7);
  confirmed(await writer.submitJobCommand({ kind: 'clear-outcome', jobId, expectedVersion: 7 }), 8);
  assertEqual((await detail(reader)).entryStatus, 'review', '结束与恢复不解除核对');
  const remove = { kind: 'remove-latest-step', jobId, expectedLastNodeId: nodeId } as const;
  assertEqual((await writer.submitJobCommand({ ...remove, expectedVersion: 8 })).status,
    'rejected', '普通撤回没有清理确认时拒绝');
  confirmed(await writer.submitInvitation!({
    kind: 'delete-message', ...target, expectedVersion: 8, eventId: extra.invitation.eventId,
  }), 9);
  assertDeepEqual(await detail(reader), { ...original, entryStatus: 'review' }, '单封删除保留独立字段与原有信件');
  assertEqual((await reader.submitInvitation!(extra)).status, 'rejected', '已删单封不能重投');
  const beforeClear = await readJob(reader);
  const cleared = confirmed(await writer.submitInvitation!({ kind: 'clear-invitation', ...target, expectedVersion: 9 }), 10);
  assertDeepEqual(cleared, { ...beforeClear, version: 10 }, '清空不撤回面试或晋级依据');
  assertEqual((await reader.submitJobCommand(secondInterview)).status, 'rejected', '整场已清除，不能重放');
  assertDeepEqual(assertOk(await reader.listInvitationStates!(), '清空后读状态'), [], '删除信封');
  assertEqual(assertOk(await reader.getInvitation!(jobId, nodeId), '清空后读详情'), null, '没有遗留资料');
  const restored = confirmed(await writer.submitJobCommand({ ...remove, expectedVersion: 10 }), 11);
  assertDeepEqual(restored, { ...first, version: 11 }, '撤回恢复原状态与时间');
  for (const retry of [undefined, invitation]) {
    assertEqual((await reader.submitJobCommand({ ...secondInterview, expectedVersion: 11, invitation: retry })).status,
      'rejected', '旧命令与附带邀请的重放均不能重建撤回节点');
  }
  assertDeepEqual(await readJob(reader), restored, '重放不额外推进岗位版本');
  return backup;
}

export async function verifyPromotionRestore(store: JobBoardStore, backup: BackupFile): Promise<BackupFile> {
  const invalid = structuredClone(backup);
  const previous = invalid.applications[0].flow[0];
  if (previous.kind !== 'interview' || !previous.passedBy) throw new Error('输入缺少晋级依据');
  previous.passedBy.nodeId = 'missing';
  for (const forged of [invalid, { ...backup, invitation }]) {
    assertEqual((await store.importBackup(forged)).status, 'rejected', '悬空晋级或夹带邀请拒绝整包');
    assertDeepEqual(assertOk(await store.listJobs(), '拒绝后读回'), [], '拒绝后保持空板');
  }
  assertEqual((await store.importBackup(backup)).status, 'confirmed', '另一端恢复合法备份');
  const exported = await snapshot(store);
  assertDeepEqual(exported, backup, '跨库导出逐项一致');
  assertDeepEqual(assertOk(await store.listInvitationStates!(), '恢复后读取状态'), [], '普通备份不恢复邀请');
  const withdrawn = confirmed(await store.submitJobCommand({
    kind: 'remove-latest-step', jobId, expectedVersion: 3, expectedLastNodeId: nodeId,
  }), 4);
  assertDeepEqual(withdrawn.flow, [{ ...firstStep, id: firstId, status: 'pending' }], '跨端撤回恢复上一面');
  return exported;
}

export async function verifyConcurrentInterviews({ openStore }: ScenarioContext): Promise<void> {
  const one = await openStore();
  const two = await openStore();
  const first = await startWithFirstInterview(one);
  const commands = [secondInterview, {
    ...secondInterview, nodeId: 'competing', invitation: { ...invitation, eventId: 'competing-mail' },
  }];
  const outcomes = await Promise.all([one.submitJobCommand(commands[0]), two.submitJobCommand(commands[1])]);
  const winner = outcomes.findIndex(o => o.status === 'confirmed');
  if (winner < 0) throw new Error('两端皆未提交');
  assertDeepEqual(outcomes[1 - winner], { status: 'rejected', failure: { reason: 'versionConflict' } },
    '同时追加只接受一个版本');
  const chosen = commands[winner];
  const reader = await openStore();
  assertDeepEqual((await readJob(reader)).flow, [
    { ...first.flow[0], status: 'done', passedBy: { nodeId: chosen.nodeId, previousStatus: 'pending' } },
    { ...secondStep, id: chosen.nodeId, status: 'pending' },
  ], '晋级只指向成功的场次');
  assertDeepEqual(assertOk(await reader.listInvitationStates!(), '并发后读取'),
    [{ jobId, nodeId: chosen.nodeId, entryStatus: 'active' }], '失败场次无孤立状态');
  assertEqual(assertOk(await reader.getInvitation!(jobId, commands[1 - winner].nodeId), '读取失败方目标'),
    null, '失败方无孤立邀请');
  const result = confirmed(await two.submitJobCommand({
    kind: 'remove-latest-step', jobId, expectedLastNodeId: chosen.nodeId, expectedVersion: 3,
    confirmInvitationDeletion: true,
  }), 4);
  assertDeepEqual(result, { ...first, version: 4 }, '确认后撤回，晋级依据同步清除');
  assertDeepEqual(assertOk(await one.listInvitationStates!(), '撤回后重读'), [], '撤回清理邀请');
}
