import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispatchJobCommand, validateJobCommand } from '../../src/data/commands.ts';
import {
  inferNextInterviewRound, listJobSchedule, logInterviewStep, removeLatestStep, updateAssessmentStep,
  updateInterviewStep, type Job, type JobActionResult,
} from '../../src/domain/index.ts';
import { createTestIdFactory } from './helpers.ts';

const empty: Job = {
  id: 'rounds', version: 1, profile: { company: '云杉', position: '产品' },
  flow: [], outcome: null, starred: false,
};

function saved(result: JobActionResult): Job {
  assert.ok(result.ok);
  return result.job;
}

it('空流程从一面开始，未写轮次的新面试跳过笔试和更正，原时间不变且只推进一个版本', () => {
  assert.equal(inferNextInterviewRound([]), '一面');
  const first = saved(logInterviewStep(empty, 1, {}, { generateId: () => 'first' }));
  const assessed = saved(updateAssessmentStep({
    ...first, flow: [...first.flow, { kind: 'assessment', id: 'test', completed: false }],
  }, 2, 'test', { completed: true }));
  const changed = saved(updateInterviewStep(assessed, 3, 'first', {
    scheduledAt: { precision: 'date', date: '2026-12-10' },
  }));
  const next = saved(logInterviewStep(changed, 4, {}, { generateId: () => 'second' }));
  assert.deepEqual(next.flow, [
    { kind: 'interview', id: 'first', round: '一面', status: 'done',
      passedBy: { nodeId: 'second', previousStatus: 'pending' },
      scheduledAt: { precision: 'date', date: '2026-12-10' } },
    { kind: 'assessment', id: 'test', completed: true },
    { kind: 'interview', id: 'second', round: '二面', status: 'pending' },
  ]);
  assert.equal(next.version, 5);
  assert.equal(next.outcome, null);
  assert.deepEqual(saved(removeLatestStep(next, 5, 'second')).flow, changed.flow);
  assert.deepEqual(changed.flow[0], { kind: 'interview', id: 'first', round: '一面',
    status: 'pending', scheduledAt: { precision: 'date', date: '2026-12-10' } });
});

it('首条二面后跳轮，撤回、改名后按留下的历史重算；终面、加面之后继续加面', () => {
  const options = { generateId: createTestIdFactory('round') };
  const second = saved(logInterviewStep(empty, 1, { round: ' 二面 ' }, options));
  assert.equal(inferNextInterviewRound(second.flow), '三面');
  const fourth = saved(logInterviewStep(second, 2, { round: '四面' }, options));
  assert.equal(inferNextInterviewRound(fourth.flow), '五面');
  const withdrawn = saved(removeLatestStep(fourth, 3, 'round-2'));
  assert.equal(inferNextInterviewRound(withdrawn.flow), '三面');
  const renamed = saved(updateInterviewStep(withdrawn, 4, 'round-1', { round: '三面' }));
  assert.equal(inferNextInterviewRound(renamed.flow), '四面');
  for (const round of ['终面', '加面']) {
    const job = saved(logInterviewStep(empty, 1, { round }, options));
    assert.equal(inferNextInterviewRound(job.flow), '加面');
    assert.equal(inferNextInterviewRound(saved(logInterviewStep(job, 2)).flow), '加面');
  }
});

it('同名技术面保留各自的时间与独立 ID，后续按实际场数推算', () => {
  const options = { generateId: createTestIdFactory('tech') };
  let job = empty;
  for (const date of ['2026-12-09', '2026-12-11']) {
    job = saved(logInterviewStep(job, job.version, {
      round: '技术面', scheduledAt: { precision: 'date', date },
    }, options));
  }
  const third = saved(logInterviewStep(job, job.version, {}, options));
  assert.deepEqual(third.flow, [
    { kind: 'interview', id: 'tech-1', round: '技术面', status: 'done',
      passedBy: { nodeId: 'tech-2', previousStatus: 'pending' },
      scheduledAt: { precision: 'date', date: '2026-12-09' } },
    { kind: 'interview', id: 'tech-2', round: '技术面', status: 'done',
      passedBy: { nodeId: 'tech-3', previousStatus: 'pending' },
      scheduledAt: { precision: 'date', date: '2026-12-11' } },
    { kind: 'interview', id: 'tech-3', round: '三面', status: 'pending' },
  ]);
  const two = saved(removeLatestStep(third, third.version, 'tech-3'));
  assert.deepEqual(two.flow, job.flow);
  const one = saved(removeLatestStep(two, two.version, 'tech-2'));
  assert.deepEqual(one.flow, [{ kind: 'interview', id: 'tech-1', round: '技术面',
    status: 'pending', scheduledAt: { precision: 'date', date: '2026-12-09' } }]);
});

it('仅明确同轮加试阻止晋级，事后更正只恢复它触发的上一场', () => {
  const first = saved(logInterviewStep(empty, 1, {}, { generateId: () => 'first' }));
  const extra = { generateId: () => 'extra' };
  const added = saved(logInterviewStep(first, 2, { round: '加面', sameRound: true }, extra));
  assert.deepEqual(added.flow, [
    ...first.flow,
    { kind: 'interview', id: 'extra', round: '加面', status: 'pending', sameRound: true },
  ]);
  const second = saved(logInterviewStep(first, 2, { round: '加面', sameRound: false }, extra));
  assert.deepEqual(second.flow[0], { ...first.flow[0], status: 'done',
    passedBy: { nodeId: 'extra', previousStatus: 'pending' } });
  const corrected = saved(updateInterviewStep(second, 3, 'extra', { sameRound: true }));
  assert.deepEqual(corrected.flow, added.flow);
  assert.deepEqual(saved(removeLatestStep(corrected, 4, 'extra')).flow, first.flow);
});

const originalTime = {
  precision: 'datetime', date: '2027-01-02', time: '23:50', timeZone: 'America/Los_Angeles',
} as const;
const nextDate = { precision: 'date', date: '2027-01-05' } as const;

function startInterview(): Job {
  return saved(logInterviewStep({ ...empty, starred: true }, 1,
    { scheduledAt: originalTime }, { generateId: () => 'first' }));
}

function addInterview(job: Job, id = 'second'): Job {
  return saved(logInterviewStep(job, job.version, { scheduledAt: nextDate }, { generateId: () => id }));
}

it('手动已面再登记下一场也晋级，撤回后回到已面，历史保留原时区且不重回待办', () => {
  const attended = saved(updateInterviewStep(startInterview(), 2, 'first', { status: 'done' }));
  assert.equal(listJobSchedule([attended])[0].status, '已面');
  const second = addInterview(attended);
  assert.deepEqual(second.flow[0], {
    id: 'first', kind: 'interview', round: '一面', scheduledAt: originalTime, status: 'done',
    passedBy: { nodeId: 'second', previousStatus: 'done' },
  });
  assert.deepEqual(listJobSchedule([second]).map(({ status, active, when }) => [status, active, when]), [
    ['已通过', false, originalTime], ['待面试', true, nextDate],
  ]);
  assert.deepEqual(listJobSchedule([second], { activeOnly: true }).map(item => item.nodeId), ['second']);
  const restored = saved(removeLatestStep(second, 4, 'second'));
  assert.deepEqual(restored, { ...attended, version: 5 });
  assert.equal(listJobSchedule([restored])[0].status, '已面');
  assert.deepEqual(listJobSchedule([restored], { activeOnly: true }), []);
});

it('仅改名、改期或清除安排均保留晋级，撤回只恢复待面试，使用更正后的时间', () => {
  const first = startInterview();
  const second = addInterview(first);
  const renamed = saved(updateInterviewStep(second, 3, 'first', { round: '技术面' }));
  const cleared = saved(updateInterviewStep(renamed, 4, 'first', { scheduledAt: null }));
  const rescheduled = saved(updateInterviewStep(cleared, 5, 'first', { scheduledAt: nextDate }));
  const changedSecond = saved(updateInterviewStep(rescheduled, 6, 'second', {
    round: '技术面', scheduledAt: { ...originalTime, date: '2026-12-31' },
  }));
  for (const job of [renamed, cleared, rescheduled, changedSecond]) {
    const node = job.flow[0];
    assert.ok(node.kind === 'interview');
    assert.equal(node.status, 'done');
    assert.deepEqual(node.passedBy, { nodeId: 'second', previousStatus: 'pending' });
    assert.deepEqual(listJobSchedule([job], { activeOnly: true }).map(entry => entry.nodeId), ['second']);
  }
  const restored = saved(removeLatestStep(changedSecond, 7, 'second'));
  assert.deepEqual(restored.flow, [{ ...first.flow[0], round: '技术面', scheduledAt: nextDate }]);
  assert.deepEqual(listJobSchedule([restored], { activeOnly: true }).map(entry => entry.nodeId), ['first']);
});

it('人工更正为待面试或已面后解除依据，随后撤回或改成加试都不覆盖人工状态', () => {
  for (const status of ['pending', 'done'] as const) {
    const original = status === 'pending'
      ? saved(updateInterviewStep(startInterview(), 2, 'first', { status: 'done' }))
      : startInterview();
    const second = addInterview(original);
    const manual = saved(updateInterviewStep(second, second.version, 'first', { status }));
    const expected = { ...original.flow[0], status };
    assert.deepEqual(manual.flow[0], expected);
    assert.equal(listJobSchedule([manual])[0].status, status === 'done' ? '已面' : '待面试');
    assert.deepEqual(saved(removeLatestStep(manual, manual.version, 'second')).flow, [expected]);
    const extra = saved(updateInterviewStep(manual, manual.version, 'second', { sameRound: true }));
    assert.deepEqual(extra.flow[0], expected);
    const corrected = saved(updateInterviewStep(extra, extra.version, 'second', { sameRound: false }));
    assert.deepEqual(corrected.flow, manual.flow);
  }
});

it('改历史二面为加试只恢复一面，二面由三面产生的依据一直保留到撤回三面', () => {
  const first = startInterview();
  const third = addInterview(addInterview(first), 'third');
  const extra = saved(updateInterviewStep(third, 4, 'second', { sameRound: true }));
  assert.deepEqual(extra.flow, [
    first.flow[0], { ...third.flow[1], sameRound: true }, third.flow[2],
  ]);
  const two = saved(removeLatestStep(extra, 5, 'third'));
  assert.deepEqual(two.flow[1], {
    kind: 'interview', id: 'second', round: '二面', scheduledAt: nextDate, status: 'pending', sameRound: true,
  });
  assert.deepEqual(saved(removeLatestStep(two, 6, 'second')), { ...first, version: 7 });
});

it('重复提交旧 ID、使用旧版本重放或无效时间均不追加、不推进版本、不更改其他申请', () => {
  const first = startInterview();
  const parallel = { ...first, id: 'other' };
  const second = addInterview(first);
  const before = structuredClone(second);
  const replay = { generateId: () => 'second' };
  for (const version of [first.version, second.version]) {
    const repeated = logInterviewStep(second, version, { scheduledAt: nextDate }, replay);
    assert.ok(!repeated.ok);
    assert.equal(repeated.failure.reason, version === first.version ? 'versionConflict' : 'invalidInput');
  }
  const invalid = logInterviewStep(second, second.version, { scheduledAt: { ...originalTime, timeZone: '' } });
  assert.ok(!invalid.ok);
  assert.deepEqual(second, before);
  const restored = saved(removeLatestStep(second, second.version, 'second'));
  assert.deepEqual(logInterviewStep(restored, first.version, { scheduledAt: nextDate }, replay),
    { ok: false, failure: { reason: 'versionConflict' } });
  assert.deepEqual(restored, { ...startInterview(), version: 4 });
  assert.deepEqual(parallel, { ...startInterview(), id: 'other' });
});

it('仅跟进中的新面试触发推断，不补判已结束岗位或无依据的既有历史', () => {
  const closed: Job = { ...startInterview(), outcome: { status: 'closedByEmployer' } };
  const second = addInterview(closed);
  assert.deepEqual(second.flow[0], closed.flow[0]);
  assert.deepEqual(second.outcome, closed.outcome);
  assert.deepEqual(listJobSchedule([second], { activeOnly: true }), []);
  const third = addInterview({ ...second, outcome: null }, 'third');
  assert.deepEqual(third.flow[0], closed.flow[0]);
  assert.deepEqual(third.flow[1], { ...second.flow[1], status: 'done',
    passedBy: { nodeId: 'third', previousStatus: 'pending' } });
});

it('登记与更正命令只允许面试声明布尔加试，拒绝自报状态和晋级依据', () => {
  const first = startInterview();
  const command = { kind: 'log-step', jobId: first.id, nodeId: 'second', expectedVersion: 2,
    step: { kind: 'interview', round: '技术面', sameRound: true } } as const;
  assert.equal(validateJobCommand(command), null);
  const extra = saved(dispatchJobCommand(first, command));
  assert.deepEqual(extra.flow[0], first.flow[0]);
  assert.deepEqual(extra.flow[1], { ...command.step, id: command.nodeId, status: 'pending' });
  const update = { kind: 'update-step', jobId: first.id, nodeId: 'second', expectedVersion: 3,
    payload: { targetKind: 'interview', patch: { sameRound: true } } } as const;
  assert.equal(validateJobCommand(update), null);
  assert.deepEqual(saved(dispatchJobCommand(addInterview(first), update)).flow[0], first.flow[0]);
  for (const patch of [
    { sameRound: 'false' }, { sameRound: 0 }, { sameRound: null }, { status: 'passed' },
    { passedBy: { nodeId: 'other', previousStatus: 'done' } },
  ]) {
    assert.ok(validateJobCommand({ ...command, step: { ...command.step, ...patch } }));
    assert.ok(validateJobCommand({ ...update, payload: { targetKind: 'interview', patch } }));
  }
  assert.ok(validateJobCommand({ ...command, step: { kind: 'assessment', sameRound: true } }));
  assert.ok(validateJobCommand({ ...update, payload: { targetKind: 'offer', patch: { sameRound: true } } }));
  const forged = { round: '二面', passedBy: { nodeId: 'other', previousStatus: 'pending' } };
  assert.equal(logInterviewStep(first, first.version, forged).ok, false);
  assert.equal(updateInterviewStep(first, first.version, 'first', forged).ok, false);
  assert.ok(validateJobCommand({ ...command, passedBy: forged.passedBy }));
  assert.ok(validateJobCommand({ ...update, payload: { ...update.payload, passedBy: forged.passedBy } }));
});

it('岗位命令不接受夹在原时间中的扩展，错误不包含私有原值', () => {
  const target = { jobId: 'rounds', nodeId: 'one', expectedVersion: 2 };
  const secret = 'https://meeting.invalid/private-fixture';
  for (const scheduledAt of [
    { ...originalTime, entryUrl: secret }, { ...nextDate, [secret]: true },
    { ...originalTime, time: secret }, { ...nextDate, date: secret },
  ]) {
    for (const command of [
      { ...target, kind: 'log-step', step: { kind: 'interview', round: '一面', scheduledAt } },
      { ...target, kind: 'update-step', payload: { targetKind: 'interview', patch: { scheduledAt } } },
    ]) {
      const error = validateJobCommand(command);
      assert.ok(error);
      assert.doesNotMatch(error, /private-fixture/);
    }
  }
});
