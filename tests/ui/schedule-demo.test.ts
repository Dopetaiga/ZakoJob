import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { CommandOutcome, JobBoardStore, ReadResult } from '../../src/data/contract.ts';
import { listJobSchedule } from '../../src/domain/index.ts';
import { createIsolatedDemoStore, resolveScheduleScenario, SCHEDULE_SCENARIOS } from '../../src/ui/demo/schedule-scenarios.ts';
import { domainJobToCardData } from '../../src/ui/store-bridge.ts';
import { listScheduleEvents } from '../../src/ui/schedule-events.ts';

function invitations() {
  const scene = resolveScheduleScenario('invitations');
  return createIsolatedDemoStore(scene.createJobs(), scene.createInvitations?.());
}

async function read<T>(result: Promise<ReadResult<T>>) {
  const res = await result;
  assert.ok(res.ok);
  return res.value;
}

async function confirmed(result: Promise<CommandOutcome>) {
  const res = await result;
  assert.equal(res.status, 'confirmed');
  return res.job;
}

async function cloudJob(store: JobBoardStore) {
  const job = await read(store.getJob('v04-cloud'));
  assert.ok(job);
  return job;
}

it('全部日程场景均能按领域命令建档并重读，手动已面与同轮加试不丢失', async () => {
  for (const scene of SCHEDULE_SCENARIOS) {
    const jobs = scene.createJobs();
    const store = createIsolatedDemoStore(jobs, scene.createInvitations?.());
    const reloaded = await read(store.listJobs());
    assert.deepEqual(reloaded.map(job => job.flow), jobs.map(job => job.flow), scene.id);
  }
  const entries = listJobSchedule(await read(invitations().listJobs()));
  assert.equal(entries.find(entry => entry.jobId === 'v04-completed')?.status, '已面');
  assert.equal(entries.filter(entry => entry.jobId === 'v04-pair' && entry.active).length, 2);
});

it('邀请演示隔离七场资料，原信与入口不进入岗位、列表或备份', async () => {
  const store = invitations();
  const states = await read(store.listInvitationStates!());
  assert.equal(states.length, 7);
  for (const item of states) assert.deepEqual(Object.keys(item).sort(), ['entryStatus', 'jobId', 'nodeId']);
  const jobs = await read(store.listJobs());
  const history = listScheduleEvents(jobs.map(domainJobToCardData));
  assert.deepEqual(history.map(e => [e.jobId, e.stepId, e.status, e.active]),
    listJobSchedule(jobs).map(e => [e.jobId, e.nodeId, e.status, e.active]));
  assert.deepEqual(history.filter(e => e.jobId === 'v04-cloud' && e.kind === 'interview').map(e => e.status),
    ['已通过', '已通过', '已通过', '待面试']);
  assert.deepEqual(history.filter(e => e.jobId === 'v04-pair' && e.active).map(e => e.time), ['13:30', '16:30']);
  const backup = await store.exportSnapshot();
  assert.ok(backup.ok);
  assert.doesNotMatch(JSON.stringify([jobs, states, backup]), /meet\.example|榆树厅|demo-first|校招团队|entryUrl/);
  const original = await read(store.getInvitation!('v04-cloud', 'v04-cloud-n6'));
  assert.deepEqual(original?.messages.map(m => m.eventId), ['demo-rescheduled', 'demo-original']);
  assert.equal(await read(store.getInvitation!('v04-pair', 'v04-cloud-n6')), null);
});

it('改期和私有更正共享版本，删除单封保留入口状态，删除整场保留日程', async () => {
  const store = invitations();
  const target = { jobId: 'v04-cloud', nodeId: 'v04-cloud-n6' };
  const detail = () => read(store.getInvitation!(target.jobId, target.nodeId));
  const job = await cloudJob(store);
  const moved = await confirmed(store.submitJobCommand({
    ...target, kind: 'update-step', expectedVersion: job.version,
    payload: { targetKind: 'interview', patch: { scheduledAt: { precision: 'date', date: '2026-11-28' } } },
  }));
  assert.equal(moved.version, job.version + 1);
  assert.equal((await detail())?.entryStatus, 'review');
  const clear = { ...target, kind: 'clear-invitation', expectedVersion: job.version } as const;
  assert.equal((await store.submitInvitation!(clear)).status, 'rejected');
  const removed = await confirmed(store.submitInvitation!({
    ...target, kind: 'delete-message', eventId: 'demo-original', expectedVersion: moved.version,
  }));
  assert.deepEqual((await detail())?.messages.map(m => m.eventId), ['demo-rescheduled']);
  assert.equal((await detail())?.entryStatus, 'review');
  const cleared = await confirmed(store.submitInvitation!({ ...clear, expectedVersion: removed.version }));
  assert.equal(await detail(), null);
  assert.deepEqual(cleared.flow, moved.flow);
  assert.equal((await read(invitations().getInvitation!(target.jobId, target.nodeId)))?.messages.length, 2);
});

it('撤回必须确认，原场恢复待面试且不复生已撤回邀请', async () => {
  const store = invitations();
  const job = await cloudJob(store);
  const command = {
    kind: 'remove-latest-step', jobId: job.id, expectedVersion: job.version, expectedLastNodeId: 'v04-cloud-n6',
  } as const;
  assert.equal((await store.submitJobCommand(command)).status, 'rejected');
  assert.deepEqual(await cloudJob(store), job);
  const restored = await confirmed(store.submitJobCommand({ ...command, confirmInvitationDeletion: true }));
  assert.equal(await read(store.getInvitation!(job.id, command.expectedLastNodeId)), null);
  assert.deepEqual(listJobSchedule([restored], { activeOnly: true }).map(e => e.nodeId), ['v04-cloud-n5']);
  assert.equal((await store.submitJobCommand({
    kind: 'log-step', jobId: job.id, expectedVersion: restored.version,
    nodeId: command.expectedLastNodeId, step: { kind: 'interview', round: '四面' },
  })).status, 'rejected');
  assert.deepEqual(await cloudJob(store), restored);
});

it('演示建档可重读，新增场次和邀请一次提交，失败不残留，重复不推进', async () => {
  const store = createIsolatedDemoStore([]);
  const create = { kind: 'create-job', jobId: 'demo', input: { company: '白鹭智驾', position: '算法' } } as const;
  const job = await confirmed(store.submitJobCommand(create));
  assert.deepEqual(await read(store.listJobs()), [job]);
  assert.equal((await store.submitJobCommand(create)).status, 'rejected');
  const log = {
    kind: 'log-step', jobId: job.id, expectedVersion: job.version, nodeId: 'first',
    step: { kind: 'interview', round: '一面' },
    invitation: { eventId: 'demo-event', fields: { location: '榆树厅' } },
  } as const;
  assert.equal((await store.submitJobCommand({
    ...log, invitation: { eventId: 'bad', message: { complete: false, text: '仅片段' } },
  })).status, 'rejected');
  assert.deepEqual(await read(store.getJob(job.id)), job);
  const saved = await confirmed(store.submitJobCommand(log));
  assert.equal(saved.version, job.version + 1);
  assert.deepEqual(await confirmed(store.submitJobCommand(log)), saved);
  assert.equal((await read(store.getInvitation!(job.id, 'first')))?.fields.location, '榆树厅');
});
