import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  inferNextInterviewRound, logInterviewStep, removeLatestStep, updateAssessmentStep,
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

it('空流程省略轮次从一面开始，笔试、更正和改期不计场次，新邀请不完成上一场', () => {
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
    { kind: 'interview', id: 'first', round: '一面', status: 'pending',
      scheduledAt: { precision: 'date', date: '2026-12-10' } },
    { kind: 'assessment', id: 'test', completed: true },
    { kind: 'interview', id: 'second', round: '二面', status: 'pending' },
  ]);
  assert.equal(changed.flow.length, 2);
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
    { kind: 'interview', id: 'tech-1', round: '技术面', status: 'pending',
      scheduledAt: { precision: 'date', date: '2026-12-09' } },
    { kind: 'interview', id: 'tech-2', round: '技术面', status: 'pending',
      scheduledAt: { precision: 'date', date: '2026-12-11' } },
    { kind: 'interview', id: 'tech-3', round: '三面', status: 'pending' },
  ]);
});
