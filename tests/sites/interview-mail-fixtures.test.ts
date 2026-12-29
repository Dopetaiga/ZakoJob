import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { encodePrefill, parsePrefillHash, type LogStepPrefill } from '../../src/ui/prefill.ts';

interface Message {
  id: string;
  thread: string;
  direction: 'incoming' | 'outgoing';
  subject: string;
  from: string;
  sentAt: string;
  parts: Array<{ type: 'text/plain' | 'text/html'; text: string }>;
}

interface Expected {
  id: string;
  classification: 'invitation' | 'survey' | 'reschedule_request' | 'clarification' | 'forward_test';
  decision: 'propose' | 'ignore' | 'review';
  interview: null | {
    company: string;
    position: string;
    date: string;
    time: string;
    timeZone: string;
    round: null;
    format: 'video';
    entryLinkIndex: number;
  };
}

const folder = new URL('../fixtures/interview-mail/', import.meta.url);
const messages: Message[] = JSON.parse(readFileSync(new URL('messages.json', folder), 'utf8'));
const expected: Expected[] = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const invitations = expected.filter(row => row.classification === 'invitation');

function messageFor(id: string) {
  const message = messages.find(item => item.id === id);
  assert.ok(message, id);
  return message;
}

function body(message: Message, type: Message['parts'][number]['type']) {
  const part = message.parts.find(item => item.type === type);
  assert.ok(part, message.id);
  return part.text;
}

test('输入与金标按 ID 一一对应，邮件和资源地址限定在虚构域内', () => {
  assert.equal(messages.length, 8);
  const ids = messages.map(message => message.id);
  assert.equal(new Set(ids).size, messages.length);
  assert.deepEqual(expected.map(row => row.id).sort(), ids.sort());
  for (const message of messages) {
    assert.deepEqual(Object.keys(message).sort(), ['direction', 'from', 'id', 'parts', 'sentAt', 'subject', 'thread']);
    assert.ok(message.id && message.thread && message.subject && message.parts.length);
    assert.ok(['incoming', 'outgoing'].includes(message.direction));
    assert.match(message.from, /^[a-z]+@[a-z]+\.example\.test$/);
    assert.match(message.sentAt, /^2031-.*Z$/);
    assert.ok(Number.isFinite(Date.parse(message.sentAt)));
    for (const part of message.parts) {
      assert.ok(['text/plain', 'text/html'].includes(part.type) && part.text.trim());
      for (const [, address] of part.text.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
        assert.match(address, /^https:\/\/[a-z]+\.example\.test\/[a-z./-]+$/);
      }
    }
  }
  for (const row of expected) {
    assert.deepEqual(Object.keys(row).sort(), ['classification', 'decision', 'id', 'interview']);
    const { direction } = messageFor(row.id);
    const decision = direction === 'outgoing' || ['survey', 'forward_test'].includes(row.classification)
      ? 'ignore' : row.classification === 'invitation' ? 'propose' : 'review';
    assert.equal(row.decision, decision, row.id);
    if (decision === 'propose') assert.ok(row.interview);
    else assert.equal(row.interview, null, row.id);
  }
});

test('同标题、同公司、不同岗位的两封 HTML 邀请各有唯一的非首位入口', () => {
  assert.equal(invitations.length, 2);
  const [first, second] = invitations;
  assert.equal(messageFor(first.id).subject, messageFor(second.id).subject);
  assert.equal(first.interview?.company, second.interview?.company);
  assert.notEqual(first.interview?.position, second.interview?.position);
  for (const { id, interview } of invitations) {
    assert.ok(interview);
    assert.equal(messageFor(id).direction, 'incoming');
    assert.deepEqual(Object.keys(interview).sort(),
      ['company', 'date', 'entryLinkIndex', 'format', 'position', 'round', 'time', 'timeZone']);
    const html = body(messageFor(id), 'text/html');
    assert.equal(interview.format, 'video');
    assert.equal(interview.round, null);
    assert.doesNotMatch(html, /[一二三四五终加]面|轮次|第.+轮/);
    for (const value of [interview.company, interview.position, interview.date, interview.time,
      interview.timeZone === 'Asia/Shanghai' ? '北京时间' : interview.timeZone]) {
      assert.ok(html.includes(value), id);
    }
    assert.ok([...html.matchAll(/<img\b/g)].length >= 2);
    // 仅核对这套固定 HTML 的锚点顺序，包含以图片为内容的链接。
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)<\/a>/gs)];
    assert.ok(links.length >= 3);
    const entries = links.filter(link => link[2].replace(/<[^>]+>/g, '') === '进入视频面试');
    assert.equal(entries.length, 1);
    assert.ok(interview.entryLinkIndex > 0);
    assert.equal(links.indexOf(entries[0]), interview.entryLinkIndex);
    assert.match(entries[0][1], /^https:\/\/rooms\.example\.test\/join\//);
  }
});

test('满意度问卷提到已有场次，自动转发测试复用邀请标题，均忽略', () => {
  const survey = expected.find(row => row.classification === 'survey');
  const relay = expected.find(row => row.classification === 'forward_test');
  assert.ok(survey && relay);
  const html = body(messageFor(survey.id), 'text/html');
  assert.match(html, /满意度问卷/);
  assert.ok(invitations.some(({ interview }) => interview && html.includes(interview.position)
    && html.includes(interview.date + ' ' + interview.time + ' 北京时间') && interview.timeZone === 'Asia/Shanghai'));
  assert.equal(messageFor(relay.id).subject, messageFor(invitations[0].id).subject);
  assert.match(body(messageFor(relay.id), 'text/plain'), /自动转发测试/);
  assert.equal(survey.decision, 'ignore');
  assert.equal(relay.decision, 'ignore');
});

test('改期往来的双版本与引用历史一致，发件忽略，收件待核对', () => {
  const thread = messages.filter(message => message.thread === 'thread-d');
  assert.deepEqual(thread.map(message => message.direction), ['outgoing', 'incoming', 'outgoing', 'incoming']);
  const labels = thread.map(message => expected.find(row => row.id === message.id));
  assert.deepEqual(labels.map(row => row?.classification),
    ['reschedule_request', 'clarification', 'clarification', 'reschedule_request']);
  assert.deepEqual(labels.map(row => row?.decision), ['ignore', 'review', 'ignore', 'review']);
  let previous = '';
  for (const message of thread) {
    const plain = body(message, 'text/plain');
    const html = body(message, 'text/html');
    assert.equal(html.replace(/<[^>]+>/g, ''), plain.replace(/^([> ]+)|\n/gm, ''));
    if (previous) {
      assert.ok(plain.includes('> ' + previous));
      assert.ok(html.includes('<blockquote><p>' + previous + '</p>'));
    }
    previous = plain.split('\n')[0];
  }
  assert.match(previous, /备选时间，尚未确认/);
});

test('仅两条金标候选可构造预填，保留原时区，省略轮次和全部链接', () => {
  const candidates = expected.filter(row => row.decision === 'propose');
  assert.equal(candidates.length, 2);
  for (const { interview } of candidates) {
    assert.ok(interview);
    const { company, position, date, time, timeZone } = interview;
    const payload: LogStepPrefill = {
      mode: 'log-step', company, position, step: { kind: 'interview', date, time, timeZone },
    };
    const encoded = encodePrefill(payload);
    const json = Buffer.from(encoded, 'base64url').toString('utf8');
    assert.doesNotMatch(json, /https?:|@|<|entryLinkIndex|postingUrl|roundLabel/);
    assert.deepEqual(JSON.parse(json), payload);
    assert.deepEqual(parsePrefillHash('#prefill=' + encoded), payload);
  }
});
