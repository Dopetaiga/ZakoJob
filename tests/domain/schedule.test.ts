import assert from 'node:assert/strict';
import { it } from 'node:test';
import { listJobSchedule, type Job } from '../../src/domain/index.ts';

const day = { precision: 'date', date: '2026-12-31' } as const;
const local = {
  precision: 'datetime', date: day.date, time: '23:55', timeZone: 'America/Los_Angeles',
} as const;
const job: Job = {
  id: 'current', profile: { company: '云杉', position: '开发' }, version: 7, starred: false,
  outcome: null,
  flow: [
    { id: 'previous', kind: 'assessment', completed: true,
      deadline: { precision: 'date', date: '2026-12-30' } },
    { id: 'first', kind: 'interview', round: '一面', status: 'done', scheduledAt: day },
    { id: 'second', kind: 'interview', round: '二面', status: 'pending', scheduledAt: local },
    { id: 'later', kind: 'interview', round: '加面', status: 'pending' },
    { id: 'offer', kind: 'offer', replyDeadline: day },
    { id: 'test', kind: 'assessment', completed: false,
      deadline: { precision: 'date', date: '2027-01-01' } },
  ],
};
const jobs: Job[] = [job, {
  ...job, id: 'ended', outcome: { status: 'closedByEmployer' }, flow: [job.flow[2]],
}];

it('在不同时区按登记日含首尾筛选，保留同一岗位同日的全部安排和原始精度', () => {
  const before = structuredClone(jobs);
  const original = process.env.TZ;
  try {
    for (const zone of ['America/Los_Angeles', 'Asia/Shanghai']) {
      process.env.TZ = zone;
      assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
      const filter = { fromDate: day.date, toDate: day.date };
      assert.deepEqual(listJobSchedule(jobs, { ...filter, activeOnly: true }), [
        { jobId: 'current', nodeId: 'second', kind: 'interview', label: '二面',
          status: '待面试', active: true, when: local },
        { jobId: 'current', nodeId: 'offer', kind: 'offer', label: '书面 Offer',
          status: '答复期限', active: true, when: day },
      ]);
      assert.deepEqual(listJobSchedule(jobs, { ...filter, kind: 'interview' })
        .map(event => [event.jobId, event.nodeId, event.active, event.status]), [
        ['current', 'first', false, '已面'], ['current', 'second', true, '待面试'],
        ['ended', 'second', false, '待面试'],
      ]);
      assert.deepEqual(listJobSchedule(jobs, { ...filter, kind: 'deadline' })
        .map(event => event.nodeId), ['offer']);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  assert.deepEqual(jobs, before);
});

it('默认保留历史，单侧日期界限与期限类型、有效状态组合使用', () => {
  const all = listJobSchedule(jobs);
  assert.deepEqual(all, listJobSchedule(jobs, { kind: 'all', activeOnly: false }));
  assert.deepEqual(all.map(entry => entry.nodeId),
    ['previous', 'first', 'second', 'offer', 'test', 'second']);
  assert.deepEqual(listJobSchedule(jobs, { toDate: day.date, kind: 'deadline' })
    .map(entry => [entry.nodeId, entry.active, entry.status]),
    [['previous', false, '已完成'], ['offer', true, '答复期限']]);
  assert.deepEqual(listJobSchedule(jobs, { fromDate: day.date, kind: 'deadline', activeOnly: true })
    .map(entry => entry.nodeId), ['offer', 'test']);
});
