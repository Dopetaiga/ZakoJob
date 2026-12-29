import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isValidIanaTimeZone, projectDeadline, type Deadline } from '../../src/domain/index.ts';

function at(date: string, time: string, timeZone = 'America/Los_Angeles'): Deadline {
  return Object.freeze({ precision: 'datetime', date, time, timeZone });
}

it('洛杉矶冬夏两季的邀请按当日偏移换算到上海，保留原记录并正确跨年、跨日', () => {
  assert.deepEqual(projectDeadline(at('2026-12-31', '10:00'), 'Asia/Shanghai'), {
    date: '2027-01-01', time: '02:00', epochMs: Date.parse('2026-12-31T18:00:00Z'),
  });
  assert.deepEqual(projectDeadline(at('2026-07-01', '09:00'), 'Asia/Shanghai'), {
    date: '2026-07-02', time: '00:00', epochMs: Date.parse('2026-07-01T16:00:00Z'),
  });
});

it('非整点偏移支持向前跨日，显示时区的回拨不改变唯一的输入瞬间', () => {
  assert.deepEqual(projectDeadline(at('2026-01-01', '00:00', 'Asia/Kathmandu'), 'Asia/Kolkata'), {
    date: '2025-12-31', time: '23:45', epochMs: Date.parse('2025-12-31T18:15:00Z'),
  });
  for (const time of ['08:30', '09:30']) {
    assert.deepEqual(projectDeadline(at('2026-11-01', time, 'UTC'), 'America/Los_Angeles'), {
      date: '2026-11-01', time: '01:30', epochMs: Date.parse(`2026-11-01T${time}:00Z`),
    });
  }
});

it('源时区的跳时缺口和重复读数均不猜测，含半小时调整及整日跳过', () => {
  for (const when of [
    at('2026-03-08', '02:30'), at('2026-11-01', '01:30'),
    at('2026-04-05', '01:45', 'Australia/Lord_Howe'),
    at('2026-10-04', '02:15', 'Australia/Lord_Howe'),
    at('2011-12-30', '12:00', 'Pacific/Apia'),
  ]) {
    assert.equal(projectDeadline(when, 'UTC'), undefined);
    assert.equal(projectDeadline(when, 'America/Los_Angeles'), undefined);
  }
  assert.equal(projectDeadline(at('2026-03-08', '01:59'), 'UTC')?.time, '09:59');
  assert.equal(projectDeadline(at('2026-03-08', '03:00'), 'UTC')?.time, '10:00');
  assert.equal(projectDeadline(at('2026-11-01', '02:00'), 'UTC')?.time, '10:00');
});

it('纯日期、旧时刻、非法日期或时刻、无效源或目标时区均不换算', () => {
  const date = '2026-01-01';
  assert.equal(projectDeadline({ precision: 'date', date }, 'UTC'), undefined);
  assert.equal(projectDeadline({ precision: 'datetime', date, time: '10:00' }, 'UTC'), undefined);
  for (const when of [at('2026-02-29', '10:00'), at(date, '24:00'), at(date, '12:60'), at(date, '9:30')]) {
    assert.equal(projectDeadline(when, 'UTC'), undefined);
  }
  for (const zone of ['', ' ', '+08', '+08:00', '-0500', 'CST', 'PST', 'Mars/Olympus']) {
    assert.equal(isValidIanaTimeZone(zone), false);
    assert.equal(projectDeadline(at(date, '00:00', zone), 'UTC'), undefined);
    assert.equal(projectDeadline(at(date, '00:00'), zone), undefined);
  }
  for (const value of [undefined, null, 123, {}, ['UTC']]) assert.equal(isValidIanaTimeZone(value), false);
  for (const zone of ['UTC', 'Asia/Shanghai', 'Etc/GMT+5']) assert.equal(isValidIanaTimeZone(zone), true);
});

it('宿主时区不影响结果，时间戳 0 也是有效瞬间', () => {
  const original = process.env.TZ;
  try {
    for (const zone of ['America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = zone;
      assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
      assert.deepEqual(projectDeadline(at('1970-01-01', '00:00', 'UTC'), 'America/Los_Angeles'), {
        date: '1969-12-31', time: '16:00', epochMs: 0,
      });
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
