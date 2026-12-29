import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispatchJobCommand } from '../../src/data/commands.ts';
import { applyInvitationChange, isInvitationReplay } from '../../src/data/invitations.ts';
import { getInvitationEntry, invitationState } from '../../src/domain/invitations.ts';
import type { InvitationCommand, JobCommand } from '../../src/data/contract.ts';
import type { Job } from '../../src/domain/types.ts';

const job: Job = {
  id: 'job', version: 1, profile: { company: '云盒设计', position: '设计师' },
  starred: false, outcome: null, flow: [
    { id: 'one', kind: 'interview', round: '技术面', status: 'pending' },
    { id: 'two', kind: 'interview', round: '技术面', status: 'pending',
      scheduledAt: { precision: 'date', date: '2031-04-10' } },
  ],
};
const target = { jobId: job.id, nodeId: 'two' };
const entryUrl = 'https://rooms.example.test/join/blue?token=t1';
const save: InvitationCommand = {
  ...target, expectedVersion: 1, kind: 'save-invitation',
  invitation: { eventId: 'manual-1', fields: { entryUrl } },
};

function manualEntry() {
  const result = applyInvitationChange({ previous: job, job, command: save, detail: null, events: [] });
  assert.ok(result.ok && result.detail);
  return { ...result, detail: result.detail };
}

it('手填同名第二场的入口，列表和岗位没有地址，不制造原信或时刻', () => {
  const result = manualEntry();
  assert.deepEqual(result.job, { ...job, version: 2 });
  assert.deepEqual(result.detail, {
    ...target, entryStatus: 'active', fields: { entryUrl }, sources: { entryUrl: 'manual' }, messages: [],
  });
  assert.deepEqual(invitationState(result.detail), { ...target, entryStatus: 'active' });
  assert.deepEqual(getInvitationEntry(result.job, result.detail), { url: entryUrl, host: 'rooms.example.test' });
  assert.equal(getInvitationEntry({ ...job, id: 'other' }, result.detail), null);
  assert.equal(JSON.stringify(result.events).includes(entryUrl), false);
  assert.equal(job.version, 1);
});

it('同一提交只确认一次，实际内容、身份或岗位改变均不算重试', () => {
  const result = manualEntry();
  const [event] = result.events;
  assert.ok(isInvitationReplay(event, save));
  assert.ok(!isInvitationReplay(event, { ...save, jobId: 'other' }));
  assert.ok(!isInvitationReplay(event, save, { bindingId: 'bound', policyVersion: 3 }));
  const replay = applyInvitationChange({ ...result, previous: result.job, command: save });
  assert.ok(replay.ok && replay.replay);
  assert.equal(replay.job.version, 2);
  assert.deepEqual(replay.events, []);
  const changed = applyInvitationChange({
    ...result, previous: result.job, command: {
      ...save, invitation: { eventId: 'manual-1', fields: { preparation: '草稿' } },
    },
  });
  assert.ok(!changed.ok);
});

it('旧命令改期、明确沿用和仅改名在同一次版本推进内判断入口', () => {
  const original = manualEntry();
  for (const [patch, keepEntry, status] of [
    [{ scheduledAt: { precision: 'date', date: '2031-04-11' } }, false, 'review'],
    [{ scheduledAt: null }, true, 'active'],
    [{ round: '设计复试' }, false, 'active'],
  ] as const) {
    const command: JobCommand = {
      kind: 'update-step', ...target, expectedVersion: 2, payload: { targetKind: 'interview', patch },
      ...(keepEntry && { keepEntry }),
    };
    const next = dispatchJobCommand(original.job, command);
    assert.ok(next.ok);
    const result = applyInvitationChange({ ...original, previous: original.job, job: next.job, command });
    assert.ok(result.ok && result.detail);
    assert.equal(result.job.version, 3);
    assert.equal(result.detail.entryStatus, status);
    assert.equal(!!getInvitationEntry(result.job, result.detail), status === 'active');
    assert.equal(original.detail.entryStatus, 'active');
  }
});
