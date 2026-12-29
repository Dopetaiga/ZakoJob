import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  classifyInvitationLink, invitationMessageBytes, isMeetingUrl, MAX_INVITATION_MESSAGE_BYTES,
  normalizeInvitationMessage, validateInvitationInput, type InvitationMessageInput,
} from '../../src/domain/invitations.ts';
import { validateInvitationCommand, validateInvitationExtension } from '../../src/data/invitations.ts';
import type { JobCommand } from '../../src/data/contract.ts';

const headers = {
  subject: '云盒设计｜下一场面试', sender: '小蓝 <team@example.test>',
  sentAt: '2031-04-07T10:15:00+08:00',
};
const entryUrl = 'https://rooms.example.test/join/design?a=1&code=blue%2Bgreen';

function read(message: InvitationMessageInput, source: 'agent' | 'manual' = 'agent') {
  const result = normalizeInvitationMessage('mail-01', message, source);
  assert.ok(result.ok, typeof result.message === 'string' ? result.message : undefined);
  return result.message;
}

it('纯文本保留段落、硬换行、引用、落款、原始时区与链接，手填不补头信息', () => {
  const text = '你好，🎨\r\n\r\n  作品介绍\r请准备三页。\n会议入口：' + entryUrl +
    '\n\n> 这是上次来信。\n>   保留缩进\n\n云盒设计\n';
  const parsed = read({ ...headers, complete: true, text });
  assert.deepEqual(parsed, {
    ...headers, eventId: 'mail-01', source: 'agent', text: text.replace(/\r\n?/g, '\n'),
    links: [{ index: 0, label: '会议入口：', href: entryUrl }],
  });
  assert.deepEqual(read({ complete: true, text: '手动补充' }, 'manual'), {
    eventId: 'mail-01', source: 'manual', text: '手动补充', links: [],
  });
});

it('离线提取表格、落款、引用、图片替代文字和锚点。外部资源、脚本和附件不进入正文', t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('不应访问网络'); });
  const parsed = read({
    ...headers, complete: true, html: [
      '<html><head><title>不展示</title><link rel="stylesheet" href="https://style.example.test">',
      '<style>@import "https://track.example.test";</style></head><body>',
      '<p>你好，<strong>小树</strong>！<br><br>请准时参加。</p>',
      '<table><tr><th>时间</th><td>周四 14:30</td></tr>',
      '<tr><th><div>地点</div></th><td><p>线上 &amp; 直播</p></td></tr></table>',
      '<p><a href="https://other.example.test/id"><img src="https://img.example.test/i" alt="问卷"></a></p>',
      '<p><a href="https://rooms.example.test/join/design?a=1&amp;code=blue%2Bgreen">进入<strong>面试</strong></a></p>',
      '<address>云盒设计<br>人事组</address><blockquote><p>上次来信</p><p>作品集</p></blockquote>',
      '<footer>本信仅供收件人使用。</footer>',
      '<script>fetch("https://external.example.test")</script><iframe src="https://outside.example.test"></iframe>',
      '<object data="cid:attached">附件内容</object><img src="cid:local">',
      '</body></html>',
    ].join(''),
  });
  assert.equal(fetch.mock.calls.length, 0);
  assert.equal(parsed.text, [
    '你好，小树！', '', '请准时参加。', '时间\t周四 14:30', '地点\t线上 & 直播',
    '问卷', '进入面试', '云盒设计', '人事组', '> 上次来信', '> 作品集', '本信仅供收件人使用。',
  ].join('\n'));
  assert.deepEqual(parsed.links, [
    { index: 0, label: '问卷', href: 'https://other.example.test/id' },
    { index: 1, label: '进入面试', href: entryUrl },
  ]);
  assert.deepEqual(parsed.links.map(classifyInvitationLink), ['blocked', 'meeting']);
});

it('双表示只生成一封，优先完整纯文本，同时保留 HTML 的链接顺序及目标', () => {
  const text = '项目说明\n请先阅读。\n\n参加面试\n云盒设计';
  const html = '<p><a href="https://guide.example.test/doc">项目说明</a></p>' +
    '<a href="' + entryUrl + '">参加面试</a>';
  const parsed = read({ ...headers, complete: true, text, html });
  assert.equal(parsed.text, text);
  assert.deepEqual(parsed.links.map(link => link.href), ['https://guide.example.test/doc', entryUrl]);
  assert.equal(read({ ...headers, complete: true, text: ' ', html }).text, '项目说明\n参加面试');
});

it('256 KiB UTF-8 上限涵盖头信息、完整正文、链接及存储元数据，等于上限可保存', () => {
  const html = '<a href="' + entryUrl + '">参加面试</a>';
  const base = { ...headers, complete: true, text: '作品集🎨', html };
  const size = invitationMessageBytes(read(base));
  const text = base.text + 'a'.repeat(MAX_INVITATION_MESSAGE_BYTES - size);
  const boundary = read({ ...base, text });
  assert.equal(Buffer.byteLength(JSON.stringify(boundary), 'utf8'), 256 * 1024);
  for (const extra of [
    { text: text + 'x' }, { subject: headers.subject + '字' }, { html: html.replace('design', 'design2') },
    { html: '<!--' + 'a'.repeat(256 * 1024) + '-->' },
  ]) {
    const bad = normalizeInvitationMessage('mail-01', { ...base, text, ...extra }, 'agent');
    assert.ok(!bad.ok);
    assert.match(bad.message, /256 KiB/);
    assert.ok(!bad.message.includes(entryUrl));
  }
});

it('缺头、截断、解码损坏、空信、无时区或非法发送时间明确拒绝，不回显原文', () => {
  const original = { ...headers, text: entryUrl, complete: true };
  for (const [patch, expected] of [
    [{ complete: false }, /截断/], [{ text: '不能解码\ufffd' }, /解码/],
    [{ text: '\ud800' }, /解码/], [{ text: '', html: '<script>处理</script>' }, /可读/],
    [{ text: '', html: '<p>&#0;</p>' }, /解码/], [{ sender: '' }, /发件人/],
    [{ sentAt: '2031-04-07T10:15:00' }, /偏移/], [{ sentAt: '2031-02-30T10:15:00Z' }, /日期/],
    [{ sentAt: '2031-04-07T10:15:00+25:00' }, /日期/],
  ] as const) {
    const result = normalizeInvitationMessage('mail-01', { ...original, ...patch }, 'agent');
    assert.ok(!result.ok);
    assert.match(result.message, expected);
    assert.ok(!result.message.includes(entryUrl));
    assert.ok(!result.message.includes(headers.sender));
  }
});

it('拒绝凭据、非网页协议、操作链接与相互冲突的入口，保留核实的专属地址参数', () => {
  assert.ok(isMeetingUrl(entryUrl));
  assert.equal(classifyInvitationLink({ label: '设备说明', href: 'https://guide.example.test/doc' }), 'other');
  for (const url of [
    '/join/room', '//rooms.example.test', 'http://rooms.example.test/join',
    'javascript:void(0)', 'data:text/html,abc', 'file:///private', 'mailto:team@example.test',
    'https://user:p@rooms.example.test/join', 'https://@rooms.example.test/join',
    'https://rooms.example.test\\@other.example.test', 'https://rooms.example.test/%00/join',
    'https://rooms.example.test/进 入', 'https://rooms.example.test/join%0A',
    'https://forms.example.test/join/1', 'https://feedback.example.test/2',
    'https://rooms.example.test/confirm', 'https://rooms.example.test/confirmInterview',
    'https://rooms.example.test/reschedule', 'https://rooms.example.test/?action=decline',
    'https://rooms.example.test/%73urvey', 'https://rooms.example.test/login',
    'https://rooms.example.test/取消', 'https://rooms.example.test/#问卷',
  ]) {
    assert.equal(isMeetingUrl(url), false, url);
    const error = validateInvitationInput({ eventId: 'mail', fields: { entryUrl: url } });
    assert.ok(error && !error.includes(url));
  }
  for (const label of ['确认面试', '改期', '登录', '问卷', '拒绝', '取消', '调研']) {
    const html = '<a href="' + entryUrl + '">' + label + '</a>';
    assert.ok(validateInvitationInput({
      eventId: 'mail', fields: { entryUrl }, message: { ...headers, html, complete: true },
    }, true));
  }
  const two = '<a href="' + entryUrl + '">进入面试</a><a href="https://rooms.example.test/join/2">进入面试</a>';
  assert.ok(validateInvitationInput({
    eventId: 'mail', fields: { entryUrl }, message: { ...headers, html: two, complete: true },
  }, true));
  assert.equal(validateInvitationInput({ eventId: 'mail', message: { ...headers, html: two, complete: true } }, true), null);
});

it('白名单限制单封、事件标识和面试操作，禁止自报来源或确认', () => {
  const invitation = { eventId: 'mail', fields: { entryUrl } };
  for (const value of [
    invitation.fields, { eventId: 'x' }, [invitation], { ...invitation, eventId: headers.sender },
    { ...invitation, eventId: 'team@example.test' }, { ...invitation, eventId: 'a'.repeat(161) },
    { ...invitation, source: 'manual' }, { ...invitation, fields: { format: 'offline', entryUrl } },
    { ...invitation, message: { complete: true, text: '原文', preview: true } },
    { ...invitation, fields: { body: '原文' } }, { ...invitation, fields: { entryUrl: null } },
  ]) assert.ok(validateInvitationInput(value, true));
  const command = { jobId: 'job', nodeId: 'node', expectedVersion: 1, invitation };
  assert.equal(validateInvitationCommand({ ...command, kind: 'save-invitation' }), null);
  for (const bad of [
    { nodeId: invitation.eventId }, { jobId: '' }, { expectedVersion: 0 }, { policyVersion: 1 },
    { acknowledged: true }, { kind: 'clear-invitation' }, { kind: 'delete-message', eventId: 'mail' },
  ]) assert.ok(validateInvitationCommand({ ...command, kind: 'save-invitation', ...bad }));
  for (const bad of [
    { kind: 'log-step', step: { kind: 'assessment' } },
    { kind: 'update-step', payload: { targetKind: 'offer', patch: {} } },
    { kind: 'log-step', step: { kind: 'interview', round: '一面' }, keepEntry: true },
    { kind: 'update-step', payload: { targetKind: 'interview', patch: {} }, keepEntry: 'true' },
    { kind: 'set-star', starred: true },
  ]) assert.ok(validateInvitationExtension({ ...command, ...bad } as JobCommand));
});
