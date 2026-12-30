import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeadlineFromInputs, deriveUpcomingAgenda, formatTimeValue,
  getDisplayTime, getLocalTimeZone, getStepTimeDisplay,
} from '../../src/ui/format.ts';

const invitation = {
  precision: 'datetime', date: '2027-03-12', time: '10:00', timeZone: 'America/Los_Angeles',
} as const;

describe('工作台本地时间', () => {
  it('岗位卡与近期安排共用首行时间和次行来源的文本，纯日期不附注释', () => {
    const timeZone = getLocalTimeZone() === invitation.timeZone ? 'Asia/Shanghai' : invitation.timeZone;
    const scheduledAt = { ...invitation, timeZone };
    const step = { id: 'i', kind: 'interview', status: 'pending', roundLabel: '二面', scheduledAt } as const;
    const [agenda] = deriveUpcomingAgenda([{
      id: 'j', company: '示例', position: '测试', version: 1, result: null, starred: false, steps: [step],
    }]);
    const text = getStepTimeDisplay(step)!.text;
    assert.equal(agenda!.timeText, text);
    const [local, ...notes] = text.split('\n');
    assert.match(local!, /\d{2}:\d{2}$/);
    assert.deepEqual(notes, ['原 2027-03-12 10:00 ' + timeZone]);
    assert.doesNotMatch(formatTimeValue({ precision: 'date', date: invitation.date }), /\n/);
  });

  it('仅转换显示值，跨日时附来源，同区不重复说明，保留样稿标签', () => {
    const local = getDisplayTime(invitation, 'Asia/Shanghai');
    assert.equal(local.date, '2027-03-13');
    assert.equal(local.time, '02:00');
    assert.equal(local.note, '原 2027-03-12 10:00 America/Los_Angeles');
    const original = getDisplayTime(invitation, invitation.timeZone);
    assert.equal(original.date, '2027-03-12');
    assert.equal(original.time, '10:00');
    assert.equal(original.note, undefined);
    assert.equal(original.sortKey, local.sortKey);
    assert.equal(formatTimeValue({ ...invitation, label: '周五 10:00' }), '周五 10:00');
  });

  it('目标时区回拨时，钟表读数较小的第二个时刻仍排在后面', () => {
    const utc = { ...invitation, date: '2027-11-07', timeZone: 'UTC' };
    const first = getDisplayTime({ ...utc, time: '08:45' }, invitation.timeZone);
    const second = getDisplayTime({ ...utc, time: '09:15' }, invitation.timeZone);
    assert.equal(first.time, '01:45');
    assert.equal(second.time, '01:15');
    assert.ok(first.sortKey < second.sortKey);
  });

  it('缺区、非法区和夏令时缺口或重叠均保留原文，不能作为明确时刻提交', () => {
    for (const value of [
      { ...invitation, timeZone: undefined },
      { ...invitation, timeZone: 'Mars/Olympus' },
      { ...invitation, date: '2027-03-14', time: '02:30' },
      { ...invitation, date: '2027-11-07', time: '01:30' },
    ]) {
      const display = getDisplayTime(value, 'Asia/Shanghai');
      assert.equal(display.date, value.date);
      assert.equal(display.time, value.time);
      assert.match(display.note!, /请核对/);
      if (value.timeZone) assert.ok(display.note!.includes(value.timeZone));
      assert.equal(buildDeadlineFromInputs(value.date, value.time, value.timeZone).ok, false);
    }
  });

  it('构造具体时刻只使用显式来源时区，东京本地换算不改变北京时间', () => {
    const date = '2027-04-16';
    for (const zone of [undefined, '', '   ']) {
      const result = buildDeadlineFromInputs(date, '14:00', zone);
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error, /IANA 时区/);
    }
    const when = buildDeadlineFromInputs(date, '14:00', 'Asia/Shanghai');
    assert.ok(when.ok && when.value);
    assert.equal(getDisplayTime(when.value, 'Asia/Tokyo').time, '15:00');
    assert.deepEqual(when.value, { precision: 'datetime', date, time: '14:00', timeZone: 'Asia/Shanghai' });
  });

  it('纯日期和待定没有时刻、换算或时区注释', () => {
    const date = { precision: 'date', date: '2027-03-12' } as const;
    assert.deepEqual(buildDeadlineFromInputs(date.date, '', invitation.timeZone), { ok: true, value: date });
    assert.deepEqual(buildDeadlineFromInputs('', '', invitation.timeZone), { ok: true, value: undefined });
    const display = getDisplayTime(date, 'Pacific/Kiritimati');
    assert.equal(display.date, date.date);
    assert.equal(display.time, undefined);
    assert.equal(display.note, undefined);
    assert.equal(formatTimeValue(), '');
  });
});
