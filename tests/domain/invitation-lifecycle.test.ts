import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispatchJobCommand } from '../../src/data/commands.ts';
import type {
  InvitationAgent, InvitationCommand, InvitationDetail, InvitationEvent, InvitationInput, JobCommand,
} from '../../src/data/contract.ts';
import {
  applyInvitationChange, isInvitationReplay, invitationFingerprint, type InvitationChangeResult,
} from '../../src/data/invitations.ts';
import { getInvitationEntry, sameInterviewTime } from '../../src/domain/invitations.ts';
import { projectDeadline } from '../../src/domain/project-deadline.ts';
import type { Deadline, Job } from '../../src/domain/types.ts';

const target = { jobId: 'blue', nodeId: 'blue-1' };
const empty: Job = {
  id: target.jobId, profile: { company: '云盒', position: '插画师' },
  flow: [], outcome: null, version: 1, starred: false,
};
const time = {
  precision: 'datetime', date: '2031-04-10', time: '16:00', timeZone: 'America/Los_Angeles',
} as const;
const next = { ...time, date: '2031-04-11' };
const url = 'https://rooms.example.test/join/blue';
const newUrl = 'https://rooms.example.test/join/green';
const agent = { bindingId: 'assistant-01', policyVersion: 3 };
const mail = {
  sender: '云盒 <interview@example.test>', subject: '面试安排', sentAt: '2031-04-09T08:00:00+08:00',
  text: '请准备三张作品。\n\n云盒', complete: true,
};
const invitation = {
  eventId: 'event-01', fields: { entryUrl: url, platform: '云盒会议', format: 'online' }, message: mail,
} as const;

interface Snapshot {
  job: Job;
  detail: InvitationDetail | null;
  events: InvitationEvent[];
  withdrawn: boolean;
}
const initial: Snapshot = { job: empty, detail: null, events: [], withdrawn: false };

function log(job: Job, input?: InvitationInput, scheduledAt: Deadline = time): JobCommand {
  return {
    kind: 'log-step', ...target, expectedVersion: job.version,
    step: { kind: 'interview', round: '技术面', scheduledAt }, ...(input && { invitation: input }),
  };
}

function edit(job: Job, scheduledAt: Deadline, input?: InvitationInput, keepEntry?: boolean): JobCommand {
  return {
    kind: 'update-step', ...target, expectedVersion: job.version,
    payload: { targetKind: 'interview', patch: { scheduledAt } }, ...(input && { invitation: input }), keepEntry,
  };
}

function save(job: Job, input: InvitationInput): InvitationCommand {
  return { kind: 'save-invitation', ...target, expectedVersion: job.version, invitation: input };
}

function submit(
  state: Snapshot, command: InvitationCommand | JobCommand, identity?: InvitationAgent,
): InvitationChangeResult {
  const previous = state.job;
  const updated = command.kind === 'save-invitation' || command.kind === 'delete-message' ||
    command.kind === 'clear-invitation' ? { ok: true, job: previous } : dispatchJobCommand(previous, command);
  assert.ok(updated.ok);
  return applyInvitationChange({ ...state, previous, job: updated.job, command, agent: identity });
}

function commit(state: Snapshot, command: InvitationCommand | JobCommand, identity?: InvitationAgent): Snapshot {
  const result = submit(state, command, identity);
  assert.ok(result.ok && !result.replay);
  assert.equal(result.job.version, state.job.version + 1);
  const events = new Map(state.events.map(event => [event.eventId, event]));
  for (const event of result.events) events.set(event.eventId, event);
  return { job: result.job, events: [...events.values()], detail: result.detail, withdrawn: result.withdrawn };
}

function registered() {
  return commit(initial, log(empty, invitation), agent);
}

it('确认登记与原文共用一次版本，支持仅原文，不由信中地址生成入口或另造日程', () => {
  const raw = { message: { ...mail, text: '进入面试：' + url }, eventId: 'mail-only' };
  const state = commit(initial, log(empty, raw), agent);
  assert.deepEqual(state.job.flow, [
    { id: target.nodeId, kind: 'interview', round: '技术面', scheduledAt: time, status: 'pending' },
  ]);
  assert.equal(state.detail?.entryStatus, 'none');
  assert.equal(state.detail?.messages[0].text, raw.message.text);
  assert.deepEqual(state.detail?.fields, {});
  assert.equal(state.events[0].fields, 'notSubmitted');
  assert.equal(state.events[0].message, 'saved');
  assert.equal(projectDeadline(time, 'Asia/Shanghai')?.date, '2031-04-11');
  const deleted = commit(state, { kind: 'delete-message', ...target, eventId: raw.eventId, expectedVersion: 2 });
  assert.equal(deleted.detail, null);
  assert.equal(deleted.events[0].message, 'deleted');
  assert.equal(deleted.job.flow.length, 1);
});

it('跨区、精度或时间改变停用入口。手动核对后可启用，旧状态和历史原信不变', () => {
  const state = registered();
  for (const changed of [
    { ...time, timeZone: 'America/New_York' }, { ...time, time: '17:00' },
    { precision: 'date', date: time.date }, { ...time, date: '2031-04-11' },
  ] as const) {
    assert.equal(sameInterviewTime(time, changed), false);
    const moved = commit(state, edit(state.job, changed));
    assert.equal(moved.detail?.entryStatus, 'review');
    assert.equal(getInvitationEntry(moved.job, moved.detail!), null);
    assert.deepEqual(moved.detail?.messages, state.detail?.messages);
    assert.equal(submit(moved, edit(moved.job, next, undefined, true)).ok, false);
    const fixed = commit(moved, save(moved.job, { eventId: 'checked', fields: { entryUrl: url } }));
    assert.equal(fixed.detail?.entryStatus, 'active');
    assert.equal(fixed.detail?.sources.entryUrl, 'manual');
  }
  assert.equal(state.detail?.entryStatus, 'active');
});

it('改期换入口，随后改为线下。保存顺序与收信时间分开，发送时刻相同稳定排序', () => {
  const state = registered();
  const moved = commit(state, edit(state.job, next, {
    eventId: 'changed', fields: { entryUrl: newUrl },
    message: { ...mail, text: '新会议入口：' + newUrl, sentAt: '2031-04-09T01:00:00Z' },
  }), agent);
  assert.equal(getInvitationEntry(moved.job, moved.detail!)?.url, newUrl);
  const offline = commit(moved, edit(moved.job, { ...next, time: '18:00' }, {
    eventId: 'offline', fields: { format: 'offline', location: '云盒大厦 101' },
    message: { ...mail, text: '改为线下', sentAt: '2031-04-09T09:00:00+08:00' },
  }), agent);
  assert.equal(offline.detail?.fields.location, '云盒大厦 101');
  assert.equal(offline.detail?.entryStatus, 'none');
  assert.equal(offline.detail?.fields.entryUrl, undefined);
  assert.equal(getInvitationEntry(offline.job, offline.detail!), null);
  const manual = commit(offline, save(offline.job, {
    eventId: 'manual', message: { complete: true, text: '手动补充' },
  }));
  const late = commit(manual, save(manual.job, {
    eventId: 'early', message: { ...mail, sentAt: '2031-04-08T08:00:00Z' },
  }));
  assert.deepEqual(late.detail?.messages.map(item => item.eventId), ['changed', 'offline', 'event-01', 'early', 'manual']);
  assert.equal(late.detail?.messages[2].text, mail.text);
  assert.equal(late.job.flow.length, 1);
});

it('已面和已结束保留邀请，恢复只显示仍有效的入口', () => {
  const state = registered();
  const review = commit(state, edit(state.job, next));
  for (const original of [state, review]) {
    const ended = commit(original, {
      kind: 'record-outcome', jobId: target.jobId, expectedVersion: original.job.version, status: 'closedByEmployer',
    });
    assert.deepEqual(ended.detail, original.detail);
    assert.equal(getInvitationEntry(ended.job, ended.detail!), null);
    assert.equal(submit(ended, edit(ended.job, { ...next, time: '19:00' }, {
      eventId: 'rejected', fields: { entryUrl: newUrl },
    }), agent).ok, false);
    const restored = commit(ended, { kind: 'clear-outcome', jobId: target.jobId, expectedVersion: ended.job.version });
    assert.equal(!!getInvitationEntry(restored.job, restored.detail!), original === state);
    const done = commit(restored, {
      kind: 'update-step', ...target, expectedVersion: restored.job.version,
      payload: { targetKind: 'interview', patch: { status: 'done' } },
    });
    assert.equal(getInvitationEntry(done.job, done.detail!), null);
    assert.deepEqual(done.detail, original.detail);
    assert.equal(submit(done, edit(done.job, next, { eventId: 'later', fields: { location: '大厅' } }), agent).ok, false);
  }
});

it('手动调整和清空的字段都不能被自动改写，冲突时整次暂停，未冲突的明确沿用有效', () => {
  const state = registered();
  const edited = commit(state, save(state.job, {
    eventId: 'manual', fields: { entryUrl: newUrl, platform: null },
  }));
  assert.deepEqual(edited.detail?.messages, state.detail?.messages);
  assert.equal(edited.detail?.sources.platform, 'manual');
  assert.equal(edited.detail?.fields.platform, undefined);
  for (const fields of [{ entryUrl: url }, { platform: '原平台' }, { format: 'offline' }] as const) {
    const result = submit(edited, edit(edited.job, next, {
      eventId: 'rescheduled', fields, message: { ...mail, text: '新安排' },
    }), agent);
    assert.ok(!result.ok && result.failure.reason === 'invalidInput');
    assert.match(result.failure.message, /手动更正/);
  }
  const kept = commit(edited, edit(edited.job, next, {
    eventId: 'keep', message: { ...mail, text: '沿用原地址。' },
  }, true), agent);
  assert.equal(kept.detail?.sources.entryUrl, 'manual');
  assert.equal(getInvitationEntry(kept.job, kept.detail!)?.url, newUrl);
  assert.equal(kept.detail?.messages.length, 2);
});

it('整场清除只删除目标资料、回执变为最小标记。旧任务不复生，独立新改期仍能登记', () => {
  const state = registered();
  const another = { ...state.events[0], eventId: 'unrelated', nodeId: 'another' };
  const edited = commit(state, save(state.job, {
    eventId: 'manual', fields: { preparation: '带画册' },
  }));
  const cleared = commit({ ...edited, events: [...edited.events, another] }, {
    kind: 'clear-invitation', ...target, expectedVersion: 3,
  });
  assert.equal(cleared.detail, null);
  assert.equal(cleared.withdrawn, false);
  assert.deepEqual(cleared.job.flow, state.job.flow);
  assert.deepEqual(cleared.events, [
    { ...agent, ...target, eventId: invitation.eventId, message: 'deleted', fields: 'deleted' },
    { ...target, eventId: 'manual', message: 'notSubmitted', fields: 'deleted' },
    another,
  ]);
  assert.equal(submit(cleared, save(cleared.job, invitation)).ok, false);
  const accepted = commit(cleared, edit(cleared.job, next, {
    eventId: 'new-mail', fields: { entryUrl: newUrl },
  }), agent);
  assert.equal(accepted.detail?.fields.entryUrl, newUrl);
  assert.deepEqual(accepted.detail?.messages, []);
});

it('撤回必须确认清理，有无邀请的节点均留下撤回标记，旧任务无法用新版本重建', () => {
  for (const original of [registered(), commit(initial, log(empty))]) {
    const remove: JobCommand = { kind: 'remove-latest-step', jobId: empty.id, expectedLastNodeId: target.nodeId, expectedVersion: 2 };
    if (original.detail) assert.equal(submit(original, remove).ok, false);
    const removed = commit(original, { ...remove, confirmInvitationDeletion: !!original.detail });
    assert.deepEqual(removed.job.flow, []);
    assert.equal(removed.detail, null);
    assert.equal(removed.withdrawn, true);
    assert.ok(removed.events.every(e => e.fields === 'deleted' && e.message === 'deleted' && !e.fingerprint));
    for (const input of [undefined, invitation, { ...invitation, eventId: 'different' }]) {
      const result = submit(removed, log(removed.job, input), input && agent);
      assert.ok(!result.ok && result.failure.reason === 'invalidInput');
      assert.match(result.failure.message, /撤回/);
    }
  }
});

it('授权、版本、目标或事实不一致不确认，改期不能只换入口，换标识同一时刻要求核对', () => {
  const state = registered();
  const [event] = state.events;
  const command = log(empty, invitation);
  assert.equal(isInvitationReplay(event, command, agent), true);
  assert.equal(isInvitationReplay(event, command, { ...agent, policyVersion: 4 }), false);
  assert.equal(isInvitationReplay(event, command, { ...agent, bindingId: 'rebound' }), false);
  assert.equal(isInvitationReplay(event, { ...command, jobId: 'other' }, agent), false);
  assert.equal(isInvitationReplay(event, log(empty, invitation, next), agent), false);
  assert.equal(invitationFingerprint(command), invitationFingerprint(log(empty, {
    message: invitation.message, fields: invitation.fields, eventId: invitation.eventId,
  })));
  assert.deepEqual(submit(state, save(empty, { eventId: 'stale', fields: { entryUrl: newUrl } })), {
    ok: false, failure: { reason: 'versionConflict' },
  });
  assert.ok(!submit(state, edit(state.job, time, { eventId: 'other', fields: { entryUrl: newUrl } }), agent).ok);
  const sameInstant = { ...time, date: '2031-04-11', time: '07:00', timeZone: 'Asia/Shanghai' };
  for (const slot of [time, sameInstant, { precision: 'date', date: time.date }] as const) {
    const extra = log(state.job, { ...invitation, eventId: 'forwarded' }, slot);
    assert.ok(extra.kind === 'log-step');
    const ambiguous = submit({ ...state, detail: null }, { ...extra, nodeId: 'other' }, agent);
    assert.ok(!ambiguous.ok && ambiguous.failure.reason === 'invalidInput');
    assert.match(ambiguous.failure.message, /可能是同一场/);
  }
  const ambiguousClock = { ...time, time: '01:30', date: '2031-11-02' };
  assert.ok(!submit(state, edit(state.job, ambiguousClock, { eventId: 'dst', fields: { location: '大厅' } }), agent).ok);
});

it('来信有两个可能的入口时可保存原文并停用旧地址，不能同时声明无冲突沿用', () => {
  const state = registered();
  const input = { eventId: 'two-entries', message: {
    ...mail, text: '面试入口：' + url + '\n另一会议链接：' + newUrl,
  } };
  assert.ok(!submit(state, edit(state.job, next, input, true), agent).ok);
  const moved = commit(state, edit(state.job, next, input), agent);
  assert.equal(moved.detail?.messages.length, 2);
  assert.equal(moved.detail?.entryStatus, 'review');
  assert.equal(getInvitationEntry(moved.job, moved.detail!), null);
});

it('建档与场次同次提交保留 v1，明确的不同轮次不与未定时间的历史场次合并', () => {
  const command = log(empty, invitation);
  const saved = dispatchJobCommand(empty, command);
  assert.ok(saved.ok);
  const first = applyInvitationChange({
    previous: null, job: { ...saved.job, version: 1 }, command, agent, detail: null, events: [],
  });
  assert.ok(first.ok && first.detail);
  assert.equal(first.job.version, 1);
  const other: Snapshot = {
    ...initial, job: { ...empty, flow: [{ kind: 'interview', id: 'other', round: '初面', status: 'done' }] },
  };
  const registered = commit(other, command, agent);
  assert.equal(registered.job.flow.length, 2);
  assert.equal(registered.detail?.nodeId, target.nodeId);
});

it('已有安排处于夏令时回拨重叠区间时，助手不能据此改期', () => {
  const repeatedTime = { ...time, time: '01:30', date: '2031-11-02' };
  const old = commit(initial, log(empty, undefined, repeatedTime));
  const result = submit(old, edit(old.job, next, invitation), agent);
  assert.ok(!result.ok && result.failure.reason === 'invalidInput');
  assert.match(result.failure.message, /时区/);
});
