import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  consumePrefillFromLocation,
  encodePrefill,
  parsePrefill,
  parsePrefillHash,
  removePrefillFromHash,
  type CreateJobPrefill,
  type LogStepPrefill,
} from '../../src/ui/prefill.ts';

function rawBase64Url(value: string): string {
  return btoa(unescape(encodeURIComponent(value)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('Agent 邮件预填载荷', () => {
  it('同轮加试只接受面试布尔标记，预填不能更正、晋级或夹带邀请', () => {
    const step = { kind: 'interview' } as const;
    const progress = { mode: 'log-step', jobId: 'job-42', step } as const;
    for (const sameRound of [true, false]) {
      const payload = { ...progress, step: { ...step, sameRound } };
      assert.deepEqual(parsePrefill(encodePrefill(payload)), payload);
    }
    const create = { mode: 'create-job', company: '青禾', position: '工程师' };
    const url = 'https://rooms.example.test/join/private-room';
    for (const payload of [
      { ...progress, step: { kind: 'assessment', sameRound: true } },
      { ...progress, step: { ...step, sameRound: 'true' } },
      { ...progress, step: { ...step, status: 'done' } },
      { ...progress, step: { ...step, passedBy: { nodeId: 'x' } } },
      { ...progress, mode: 'reschedule-step', nodeId: 'x' },
      { ...progress, invitation: { message: { text: '私密内容' } } },
      { ...progress, step: { ...step, entryUrl: url } },
      { ...progress, step: { ...step, roundLabel: url } },
      { ...create, url },
      { ...create, url: 'https://video.example.test/room/demo' },
      { ...create, url: 'https://video.example.test/app/meet/demo' },
      { ...create, url: 'https://video.example.test/%6deeting/demo' },
      { ...create, jd: '会议入口：https://video.example.test/example' },
      { ...create, jd: '设备要求\n' + url },
      { ...create, jd: '发件人：虚构\n邮件主题：虚构\n正文' },
      { ...create, jd: 'AGENT_API_TOKEN=example-private' },
    ]) {
      const hash = '#prefill=' + rawBase64Url(JSON.stringify(payload));
      const replacements: string[] = [];
      assert.equal(consumePrefillFromLocation(
        { href: 'https://board.example/' + hash, hash },
        { replaceState: (_data, _unused, value) => replacements.push(String(value)) },
      ), null);
      assert.deepEqual(replacements, ['/']);
      assert.throws(() => encodePrefill(payload as LogStepPrefill), /^Error: 预填内容未通过校验。$/);
    }
    assert.equal(parsePrefillHash('#prefill=' + encodePrefill(progress) + '&prefill=invalid'), null);
  });

  it('保留招聘站的 join-us 路径和普通岗位描述', () => {
    const job: CreateJobPrefill = {
      mode: 'create-job', url: 'https://jobs.example.test/join-us/42', jd: '负责会议平台，50% 远程。',
    };
    assert.deepEqual(parsePrefill(encodePrefill(job)), job);
  });

  it('编码并解析 Unicode 新建岗位字段', () => {
    const payload: CreateJobPrefill = {
      mode: 'create-job',
      url: 'https://jobs.example.com/frontend',
      company: '青禾科技',
      position: '前端工程师',
      location: '上海',
      salary: '30k',
      jd: '熟悉 TypeScript',
    };
    const parsed = parsePrefill(encodePrefill(payload));
    assert.deepEqual(parsed, payload);
  });

  it('解析面试登记并保留仅日期精度', () => {
    const payload: LogStepPrefill = {
      mode: 'log-step',
      jobId: 'job-42',
      step: { kind: 'interview', roundLabel: '二面', date: '2026-12-17' },
    };
    const parsed = parsePrefill(encodePrefill(payload));
    assert.deepEqual(parsed, payload);
    assert.equal(parsed?.mode === 'log-step' ? parsed.step.time : 'unexpected', undefined);
  });

  it('仅凭招聘链接预填，保留缺省轮次以及来源时区', () => {
    const payload: LogStepPrefill = {
      mode: 'log-step',
      url: 'https://jobs.example.com/roles?id=42',
      step: { kind: 'interview', date: '2028-02-29', time: '10:00', timeZone: 'America/Los_Angeles' },
    };
    assert.deepEqual(parsePrefill(encodePrefill(payload)), payload);
    const legacy = { ...payload, step: { kind: 'assessment', date: '2027-01-10', time: '00:00' } } as const;
    assert.deepEqual(parsePrefill(encodePrefill(legacy)), legacy);
    const partial = { mode: 'log-step', company: '青禾', step: { kind: 'interview' } } as const;
    assert.deepEqual(parsePrefill(encodePrefill(partial)), partial);
  });

  it('有其他匹配线索时也拒绝非法链接、无效时区、日期与时区混用及超长字段', () => {
    const step = { kind: 'written_offer', date: '2027-01-10', time: '10:00' };
    for (const fields of [
      { url: 'file:///jobs/42' },
      { url: 'https://user:pass@jobs.example.com/42' },
      { url: 'https://jobs.example.com/' + 'a'.repeat(2048) },
      { jobId: ' ', company: '青禾', position: '工程师' },
      { step: { kind: 'interview', roundLabel: ' '.repeat(129) } },
      { step: { kind: 'assessment', date: step.date, timeZone: 'UTC' } },
      { step: { ...step, time: '24:00' } },
      ...['', 'PST', '+08:00', 'Mars/Olympus', 'x'.repeat(257), null].map(timeZone => ({
        step: { ...step, timeZone },
      })),
    ]) {
      const payload = { mode: 'log-step', jobId: 'job-42', step, ...fields };
      assert.equal(parsePrefill(rawBase64Url(JSON.stringify(payload))), null, JSON.stringify(fields));
    }
  });

  it('拒绝非法 JSON、非法模式、超长字符串和超大载荷', () => {
    assert.equal(parsePrefill('not-json'), null);
    assert.equal(parsePrefill(rawBase64Url('{"mode":"delete-everything"}')), null);
    assert.equal(
      parsePrefill(rawBase64Url(JSON.stringify({ mode: 'create-job', company: '青禾', position: '开发', ownerUserId: 'untrusted' }))),
      null,
    );
    assert.equal(
      parsePrefill(rawBase64Url(JSON.stringify({ mode: 'create-job', company: 'x'.repeat(257), position: '开发' }))),
      null,
    );
    assert.equal(parsePrefill('A'.repeat(32_769)), null);
  });

  it('拒绝非 HTTP(S) 招聘地址与不合法时间字段', () => {
    assert.equal(
      parsePrefill(rawBase64Url(JSON.stringify({ mode: 'create-job', url: 'javascript:alert(1)' }))),
      null,
    );
    assert.equal(
      parsePrefill(rawBase64Url(JSON.stringify({
        mode: 'log-step',
        jobId: 'job-42',
        step: { kind: 'interview', roundLabel: '二面', time: '12:00' },
      }))),
      null,
    );
    assert.equal(
      parsePrefill(rawBase64Url(JSON.stringify({
        mode: 'log-step',
        jobId: 'job-42',
        step: { kind: 'interview', roundLabel: '二面', date: '2026-02-30' },
      }))),
      null,
    );
  });

  it('从 hash 解析预填并只移除 prefill 片段', () => {
    const payload = encodePrefill({
      mode: 'create-job',
      company: '青禾科技',
      position: '后端工程师',
    });
    assert.equal(parsePrefillHash(`#tab=board&prefill=${payload}`)?.mode, 'create-job');
    assert.equal(removePrefillFromHash(`#tab=board&prefill=${payload}`), '#tab=board');
    assert.equal(removePrefillFromHash(`#prefill=${payload}`), '');
  });

  it('消费后立即清理地址栏，非法载荷也只清理一次', () => {
    const payload = encodePrefill({ mode: 'create-job', company: '青禾', position: '工程师' });
    const replacements: string[] = [];
    const location = { href: `https://board.example/app?theme=warm#prefill=${payload}`, hash: `#prefill=${payload}` };
    const history = {
      replaceState(_data: unknown, _unused: string, url?: string | URL | null) {
        replacements.push(String(url));
      },
    };

    assert.equal(consumePrefillFromLocation(location, history)?.mode, 'create-job');
    assert.deepEqual(replacements, ['/app?theme=warm']);

    const invalidLocation = { href: 'https://board.example/#prefill=invalid', hash: '#prefill=invalid' };
    assert.equal(consumePrefillFromLocation(invalidLocation, history), null);
    assert.deepEqual(replacements, ['/app?theme=warm', '/']);
  });
});
