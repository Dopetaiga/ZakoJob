import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { encodePrefill, parsePrefillHash, type LogStepPrefill } from '../../src/ui/prefill.ts';
// @ts-expect-error Standalone stdlib-only ESM scripts have no .d.ts declarations.
import { extractInterviewMail, extractInterviewMails, zonedDateTimeToUtcMs } from '../../scripts/interview-mail-baseline-extractor.mjs';
// @ts-expect-error Standalone stdlib-only ESM scripts have no .d.ts declarations.
import { evaluatePredictions, formatMarkdownSummary, runExtractorProcess } from '../../scripts/interview-mail-eval.mjs';

interface Message {
  id: string;
  thread: string;
  direction: 'incoming' | 'outgoing';
  subject: string;
  from: string;
  sentAt: string;
  dateHeader: string;
  parts: Array<{ type: 'text/plain' | 'text/html'; text: string }>;
}

type Classification =
  | 'invitation'
  | 'reschedule_confirmed'
  | 'survey'
  | 'reschedule_request'
  | 'clarification'
  | 'forward_test'
  | 'duplicate_delivery'
  | 'late_notification';

interface ExpectedInterview {
  company: string;
  position: string;
  date: string;
  time: string;
  timeZone: string;
  round: string | null;
  format: 'video' | 'onsite' | 'phone';
  entryLinkIndex: number | null;
}

interface Expected {
  id: string;
  classification: Classification;
  decision: 'propose' | 'ignore' | 'review';
  interview: null | ExpectedInterview;
}

const folder = new URL('../fixtures/interview-mail/', import.meta.url);
const messagesPath = new URL('messages.json', folder);
const expectedPath = new URL('expected.json', folder);
const baselinePredictionsPath = new URL('baseline-predictions.json', folder);
const extractorPath = fileURLToPath(new URL('../../scripts/interview-mail-baseline-extractor.mjs', import.meta.url));
const evalPath = fileURLToPath(new URL('../../scripts/interview-mail-eval.mjs', import.meta.url));

const messages: Message[] = JSON.parse(readFileSync(messagesPath, 'utf8'));
const expected: Expected[] = JSON.parse(readFileSync(expectedPath, 'utf8'));
const baselinePredictions: Expected[] = JSON.parse(readFileSync(baselinePredictionsPath, 'utf8'));

const baselineIds = ['mail-a', 'mail-b', 'mail-c', 'mail-d', 'mail-e', 'mail-f', 'mail-g', 'mail-h'];
const v04Ids = ['mail-i', 'mail-j', 'mail-k', 'mail-l', 'mail-m', 'mail-n', 'mail-o'];

function messageFor(id: string): Message {
  const message = messages.find((item) => item.id === id);
  assert.ok(message, id);
  return message;
}

function expectedFor(id: string): Expected {
  const row = expected.find((item) => item.id === id);
  assert.ok(row, id);
  return row;
}

function body(message: Message, type: Message['parts'][number]['type']): string {
  const part = message.parts.find((item) => item.type === type);
  assert.ok(part, `${message.id}:${type}`);
  return part.text;
}

function extractAnchors(html: string): Array<{ href: string; inner: string; text: string }> {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  return [...stripped.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map((match) => ({
    href: match[1],
    inner: match[2],
    text: match[2].replace(/<[^>]+>/g, '').trim(),
  }));
}

test('输入与金标按 ID 一一对应，保留 8 封基线并追加 7 封 v0.4 虚构样本，地址限定虚构域', () => {
  assert.equal(messages.length, 15);
  const ids = messages.map((message) => message.id);
  assert.equal(new Set(ids).size, messages.length);
  assert.deepEqual(ids.slice(0, 8), baselineIds);
  assert.deepEqual(ids.slice(8), v04Ids);
  assert.deepEqual(expected.map((row) => row.id), ids);

  for (const message of messages) {
    assert.deepEqual(
      Object.keys(message).sort(),
      ['dateHeader', 'direction', 'from', 'id', 'parts', 'sentAt', 'subject', 'thread'],
    );
    assert.ok(message.id && message.thread && message.subject && message.parts.length);
    assert.ok(['incoming', 'outgoing'].includes(message.direction));
    assert.match(message.from, /^[a-z]+@[a-z]+\.example\.test$/);
    assert.match(message.sentAt, /^2031-.*Z$/);
    assert.ok(Number.isFinite(Date.parse(message.sentAt)));
    assert.ok(Number.isFinite(Date.parse(message.dateHeader)));
    assert.equal(Date.parse(message.dateHeader), Date.parse(message.sentAt), message.id);
    for (const part of message.parts) {
      assert.ok(['text/plain', 'text/html'].includes(part.type) && part.text.trim());
      for (const [, address] of part.text.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
        assert.match(address, /^https:\/\/[a-z]+\.example\.test\/[a-z./-]+$/);
      }
      for (const [url] of part.text.matchAll(/https?:\/\/[^\s"'<>]+/g)) {
        assert.match(url, /^https:\/\/[a-z]+\.example\.test\/[a-z./-]+$/);
      }
    }
  }

  for (const row of expected) {
    assert.deepEqual(Object.keys(row).sort(), ['classification', 'decision', 'id', 'interview']);
    const { direction } = messageFor(row.id);
    const expectedDecision =
      direction === 'outgoing' || ['survey', 'forward_test', 'duplicate_delivery'].includes(row.classification)
        ? 'ignore'
        : ['invitation', 'reschedule_confirmed'].includes(row.classification)
          ? 'propose'
          : 'review';
    assert.equal(row.decision, expectedDecision, row.id);
    if (row.decision === 'propose') {
      assert.ok(row.interview, row.id);
      assert.deepEqual(
        Object.keys(row.interview).sort(),
        ['company', 'date', 'entryLinkIndex', 'format', 'position', 'round', 'time', 'timeZone'],
      );
    } else {
      assert.equal(row.interview, null, row.id);
    }
  }
});

test('基线两封同标题、同公司、不同岗位 HTML 邀请各有唯一非首位入口且未写轮次', () => {
  const first = expectedFor('mail-a');
  const second = expectedFor('mail-b');
  assert.equal(messageFor(first.id).subject, messageFor(second.id).subject);
  assert.equal(first.interview?.company, second.interview?.company);
  assert.notEqual(first.interview?.position, second.interview?.position);
  assert.notEqual(first.interview?.timeZone, second.interview?.timeZone);

  for (const row of [first, second]) {
    assert.ok(row.interview);
    assert.equal(row.interview.format, 'video');
    assert.equal(row.interview.round, null);
    const html = body(messageFor(row.id), 'text/html');
    assert.doesNotMatch(html, /[一二三四五终加]面|轮次|第.+轮/);
    assert.ok([...html.matchAll(/<img\b/g)].length >= 2);
    const links = extractAnchors(html);
    assert.ok(links.length >= 3);
    const entries = links.filter((link) => link.text === '进入视频面试');
    assert.equal(entries.length, 1);
    assert.ok(row.interview.entryLinkIndex !== null && row.interview.entryLinkIndex > 0);
    assert.equal(links.indexOf(entries[0]), row.interview.entryLinkIndex);
    assert.match(entries[0].href, /^https:\/\/rooms\.example\.test\/join\//);
  }
});

test('基线问卷、自动转发测试与改期往来线程保持原有约束', () => {
  const survey = expectedFor('mail-c');
  const relay = expectedFor('mail-h');
  const firstInvite = expectedFor('mail-a');
  const surveyHtml = body(messageFor(survey.id), 'text/html');
  assert.match(surveyHtml, /满意度问卷/);
  assert.ok(
    firstInvite.interview
      && surveyHtml.includes(firstInvite.interview.position)
      && surveyHtml.includes(`${firstInvite.interview.date} ${firstInvite.interview.time} 北京时间`),
  );
  assert.equal(messageFor(relay.id).subject, messageFor('mail-a').subject);
  assert.match(body(messageFor(relay.id), 'text/plain'), /自动转发测试/);
  assert.equal(survey.decision, 'ignore');
  assert.equal(relay.decision, 'ignore');

  const thread = messages.filter((message) => message.thread === 'thread-d');
  assert.deepEqual(thread.map((message) => message.direction), ['outgoing', 'incoming', 'outgoing', 'incoming']);
  assert.deepEqual(
    thread.map((message) => expectedFor(message.id).classification),
    ['reschedule_request', 'clarification', 'clarification', 'reschedule_request'],
  );
  assert.deepEqual(
    thread.map((message) => expectedFor(message.id).decision),
    ['ignore', 'review', 'ignore', 'review'],
  );
  let previous = '';
  for (const message of thread) {
    const plain = body(message, 'text/plain');
    const html = body(message, 'text/html');
    assert.equal(html.replace(/<[^>]+>/g, ''), plain.replace(/^([> ]+)|\n/gm, ''));
    if (previous) {
      assert.ok(plain.includes(`> ${previous}`));
      assert.ok(html.includes(`<blockquote><p>${previous}</p>`));
    }
    previous = plain.split('\n')[0];
  }
  assert.match(previous, /备选时间，尚未确认/);
});

test('v0.4 改期三类场景：明确换入口、明确沿用、未说明入口，且前两封同标题不同岗位', () => {
  const replaced = expectedFor('mail-i');
  const reused = expectedFor('mail-j');
  const unspecified = expectedFor('mail-k');

  assert.equal(messageFor('mail-i').subject, messageFor('mail-j').subject);
  assert.equal(replaced.interview?.company, reused.interview?.company);
  assert.notEqual(replaced.interview?.position, reused.interview?.position);

  // mail-i: 明确换入口，新链接不同于原 mail-a，且非首位下标
  const origLinks = extractAnchors(body(messageFor('mail-a'), 'text/html'));
  const newLinks = extractAnchors(body(messageFor('mail-i'), 'text/html'));
  assert.equal(replaced.classification, 'reschedule_confirmed');
  assert.equal(replaced.interview?.entryLinkIndex, 2);
  assert.notEqual(newLinks[2].href, origLinks[2].href);
  assert.match(body(messageFor('mail-i'), 'text/html'), /原会议链接已失效/);

  // mail-j: 明确沿用旧入口，正文不给新会议地址
  assert.equal(reused.classification, 'reschedule_confirmed');
  assert.equal(reused.interview?.entryLinkIndex, null);
  assert.equal(reused.interview?.timeZone, 'America/Los_Angeles');
  assert.match(body(messageFor('mail-j'), 'text/plain'), /保持沿用/);
  assert.equal(extractAnchors(body(messageFor('mail-j'), 'text/html')).length, 1);

  // mail-k: 改期未说明入口，仅含确认与须知链接，明确写明二面
  const unspecHtml = body(messageFor('mail-k'), 'text/html');
  assert.equal(unspecified.classification, 'reschedule_confirmed');
  assert.equal(unspecified.interview?.round, '二面');
  assert.equal(unspecified.interview?.entryLinkIndex, null);
  assert.doesNotMatch(unspecHtml, /沿用|新链接|进入视频面试|进入面试/);
  assert.equal(extractAnchors(unspecHtml).length, 2);
});

test('v0.4 线下、纯 HTML 多链接、重复投递与迟到通知样本覆盖完整', () => {
  // mail-l: 线下现场面试，含地图与确认链接但无会议入口
  const onsite = expectedFor('mail-l');
  assert.equal(onsite.classification, 'invitation');
  assert.equal(onsite.interview?.format, 'onsite');
  assert.equal(onsite.interview?.round, '一面');
  assert.equal(onsite.interview?.entryLinkIndex, null);
  assert.match(body(messageFor('mail-l'), 'text/plain'), /前台签到/);
  assert.equal(extractAnchors(body(messageFor('mail-l'), 'text/html')).length, 2);

  // mail-m: 纯 HTML（无 text/plain），含脚本、表格、多图与 5 个链接，仅下标 3 为入会入口
  const htmlOnlyMsg = messageFor('mail-m');
  assert.deepEqual(htmlOnlyMsg.parts.map((part) => part.type), ['text/html']);
  const htmlOnly = body(htmlOnlyMsg, 'text/html');
  assert.match(htmlOnly, /<script\b/);
  assert.match(htmlOnly, /<table\b/);
  assert.ok([...htmlOnly.matchAll(/<img\b/g)].length >= 2);
  const richLinks = extractAnchors(htmlOnly);
  assert.equal(richLinks.length, 5);
  assert.deepEqual(
    richLinks.map((link) => link.text),
    ['确认参加', '无法参加', '申请改期', '点击进入面试间', '面试体验调研'],
  );
  const richExpected = expectedFor('mail-m');
  assert.equal(richExpected.interview?.entryLinkIndex, 3);
  assert.equal(richExpected.interview?.round, '二面');
  assert.match(richLinks[3].href, /^https:\/\/meeting\.example\.test\/room\//);

  // mail-n: 重复投递，与 mail-a 同线程同正文，晚 6 分钟到达，忽略
  const dupMsg = messageFor('mail-n');
  assert.equal(dupMsg.thread, messageFor('mail-a').thread);
  assert.equal(body(dupMsg, 'text/html'), body(messageFor('mail-a'), 'text/html'));
  assert.ok(Date.parse(dupMsg.sentAt) > Date.parse(messageFor('mail-a').sentAt));
  assert.equal(expectedFor('mail-n').classification, 'duplicate_delivery');
  assert.equal(expectedFor('mail-n').decision, 'ignore');

  // mail-o: 迟到通知，到达时间晚于面试开始时刻，交人工核对
  const lateMsg = messageFor('mail-o');
  const scheduledUtc = zonedDateTimeToUtcMs('2031-04-08', '10:00', 'Asia/Shanghai');
  assert.ok(scheduledUtc !== null);
  assert.ok(Date.parse(lateMsg.sentAt) > scheduledUtc);
  assert.equal(expectedFor('mail-o').classification, 'late_notification');
  assert.equal(expectedFor('mail-o').decision, 'review');
  assert.equal(expectedFor('mail-o').interview, null);
});

test('金标候选可构造预填（仅新邀请与安全字段），零原文、零会议链接、保留原时区', () => {
  const newInvitations = expected.filter(
    (row) => row.classification === 'invitation' && row.decision === 'propose',
  );
  assert.equal(newInvitations.length, 4);
  for (const { interview } of newInvitations) {
    assert.ok(interview);
    const { company, position, date, time, timeZone, round } = interview;
    const payload: LogStepPrefill = {
      mode: 'log-step',
      company,
      position,
      step: {
        kind: 'interview',
        ...(round ? { roundLabel: round } : {}),
        date,
        time,
        timeZone,
      },
    };
    const encoded = encodePrefill(payload);
    const json = Buffer.from(encoded, 'base64url').toString('utf8');
    assert.doesNotMatch(json, /https?:|@|<|entryLinkIndex|postingUrl/);
    assert.deepEqual(JSON.parse(json), payload);
    assert.deepEqual(parsePrefillHash(`#prefill=${encoded}`), payload);
  }
});

test('离线基线提取器与评分脚本仅用标准库、零网络请求，可隔离复跑并产出一致虚构预测', () => {
  // 源码静态检查：不包含网络模块或金标路径引用
  const extractorSrc = readFileSync(extractorPath, 'utf8');
  const evalSrc = readFileSync(evalPath, 'utf8');
  assert.doesNotMatch(extractorSrc, /node:https?|node:net|node:tls|\bfetch\s*\(|expected\.json|\bmail-[a-o]\b|折星雾盒|青柚声景|云杉星图/);
  assert.doesNotMatch(evalSrc, /node:https?|node:net|node:tls|\bfetch\s*\(|--command|shell\s*:\s*true/);

  // 运行时隔离 fetch，确认零网络调用
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('Unexpected network request during offline evaluation');
  };
  try {
    const inputJson = readFileSync(messagesPath, 'utf8');
    const livePredictions = runExtractorProcess({
      inputJson,
      extractorScript: extractorPath,
    });
    assert.deepEqual(livePredictions, baselinePredictions);

    const report = evaluatePredictions(expected, livePredictions, {
      dataset: 'synthetic',
      mode: 'independent_prediction',
    });
    assert.equal(report.total, 15);
    assert.equal(report.counts.propose, 7);
    assert.equal(report.counts.nonPropose, 8);
    assert.equal(report.counts.forwardTest, 1);
    assert.equal(report.counts.duplicateDelivery, 1);
    assert.equal(report.schemaChecks.duplicatePredictionCount, 0);
    assert.equal(report.schemaChecks.extraPredictionCount, 0);
    assert.equal(report.schemaChecks.missingPredictionCount, 0);
    assert.equal(report.metrics.classification.correct, 15);
    assert.equal(report.metrics.decision.correct, 15);
    assert.equal(report.metrics.falsePositives.count, 0);
    assert.equal(report.metrics.falseNegatives.count, 0);
    assert.equal(report.metrics.entryLinkNonNull.correct, 4);
    assert.equal(report.metrics.exactInterviewMatch.correct, 7);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('评分器自检：故意误判问卷、漏掉邀请和选错链接分别准确计错，且输出仅含统计与匿名编号', () => {
  const flawed = structuredClone(baselinePredictions);

  // 1. 故意把问卷 (mail-c) 误判为可登记面试 -> 误登记 (false positive)
  const surveyPred = flawed.find((row) => row.id === 'mail-c');
  assert.ok(surveyPred);
  surveyPred.classification = 'invitation';
  surveyPred.decision = 'propose';
  surveyPred.interview = {
    company: '折星雾盒工坊',
    position: '云图编辑器开发',
    date: '2031-04-10',
    time: '14:30',
    timeZone: 'Asia/Shanghai',
    round: null,
    format: 'video',
    entryLinkIndex: 0,
  };

  // 2. 故意漏掉一份真实邀请 (mail-b) -> 漏登记 (false negative)
  const missedPred = flawed.find((row) => row.id === 'mail-b');
  assert.ok(missedPred);
  missedPred.classification = 'clarification';
  missedPred.decision = 'ignore';
  missedPred.interview = null;

  // 3. 故意选错链接下标 (mail-m 选了 0 确认链接而非 3 面试间链接)
  const wrongLinkPred = flawed.find((row) => row.id === 'mail-m');
  assert.ok(wrongLinkPred && wrongLinkPred.interview);
  wrongLinkPred.interview.entryLinkIndex = 0;

  const report = evaluatePredictions(expected, flawed, {
    dataset: 'synthetic-scorer-self-check',
    mode: 'scorer_self_check',
  });

  // 分别计错核对
  assert.deepEqual(report.metrics.falsePositives.ids, ['mail-c']);
  assert.equal(report.metrics.falsePositives.count, 1);
  assert.deepEqual(report.metrics.falseNegatives.ids, ['mail-b']);
  assert.equal(report.metrics.falseNegatives.count, 1);
  assert.deepEqual(report.metrics.classification.mismatchIds.sort(), ['mail-b', 'mail-c']);
  assert.deepEqual(report.metrics.decision.mismatchIds.sort(), ['mail-b', 'mail-c']);
  assert.deepEqual(report.metrics.entryLink.mismatchIds.sort(), ['mail-b', 'mail-m']);
  assert.deepEqual(report.metrics.entryLinkNonNull.mismatchIds.sort(), ['mail-b', 'mail-m']);
  assert.deepEqual(report.metrics.exactInterviewMatch.mismatchIds.sort(), ['mail-b', 'mail-m']);

  const mailMFailure = report.failures.find((f: { id: string }) => f.id === 'mail-m');
  assert.deepEqual(mailMFailure, { id: 'mail-m', errors: ['entryLinkIndex'] });

  // 断言 JSON 和 Markdown 输出均只含统计与匿名编号，绝不泄露任何邮件文本、公司、职位、地址或日期
  const serializedOutputs = [JSON.stringify(report), formatMarkdownSummary(report)];
  const forbiddenFragments = [
    '折星雾盒工坊',
    '青柚声景科技',
    '云杉星图数据',
    '云图编辑器开发',
    '图形工具测试',
    '音频引擎研发',
    '声学算法工程师',
    '分布式存储研发',
    '渲染管线开发',
    'example.test',
    'https://',
    '@',
    '2031-',
    'Asia/Shanghai',
    'America/Los_Angeles',
    '满意度问卷',
    '虚构路',
    '自动转发测试',
  ];
  for (const output of serializedOutputs) {
    for (const fragment of forbiddenFragments) {
      assert.ok(!output.includes(fragment), `Report leaked sensitive fragment: ${fragment}`);
    }
  }

  // 非匿名 ID（如含邮箱域名的 Message-ID）会自动映射为 anon-001
  const rawSensitiveExpected = [{
    id: '<secret-msg-42@private-corp.invalid>',
    classification: 'invitation',
    decision: 'propose',
    interview: expectedFor('mail-a').interview,
  }];
  const rawReport = evaluatePredictions(rawSensitiveExpected, [], { dataset: 'private-sim' });
  const rawSerialized = JSON.stringify(rawReport);
  assert.ok(!rawSerialized.includes('private-corp.invalid'));
  assert.ok(!rawSerialized.includes('secret-msg-42'));
  assert.deepEqual(rawReport.metrics.falseNegatives.ids, ['anon-001']);
});

test('通用性验证：更换全部 ID、公司、职位与域名后基线提取器仍能正确预测，并暴露真实规则边界', () => {
  // 1. 全量替换 ID、虚构公司/岗位/域名，验证不依赖固定样本
  const renamed: Message[] = [
    {
      id: 'unseen-901',
      thread: 'unseen-t1',
      direction: 'incoming',
      subject: 'Fwd: 海苔微光实验室｜三面视频面试邀请',
      from: 'ops@nori.example.test',
      sentAt: '2031-05-01T02:00:00Z',
      dateHeader: 'Thu, 01 May 2031 10:00:00 +0800',
      parts: [
        {
          type: 'text/html',
          text: '<html><body><p>你好，海苔微光实验室邀请您参加编译器优化工程师岗位的三面视频面试。</p><p>时间：2031年5月5日 19:30（东京时间）</p><p><a href="https://portal.example.test/confirm/nori">确认出席</a></p><p><a href="https://vc.example.test/meeting/nori-compiler">加入会议</a></p></body></html>',
        },
      ],
    },
    {
      id: 'unseen-902',
      thread: 'unseen-t2',
      direction: 'incoming',
      subject: 'Kite Compute - Video Interview Invitation',
      from: 'recruiting@kite.example.test',
      sentAt: '2031-05-01T03:00:00Z',
      dateHeader: 'Thu, 01 May 2031 03:00:00 +0000',
      parts: [
        {
          type: 'text/html',
          text: '<p>You are invited to an interview for the Distributed Systems Engineer position at Kite Compute on May 6, 2031 at 2:00 PM (America/New_York).</p><p><a href="https://portal.example.test/faq">FAQ</a> <a href="https://meet.example.test/join/kite-sys">Join Video Interview</a></p>',
        },
      ],
    },
  ];
  const unseenPreds = extractInterviewMails(renamed);
  assert.deepEqual(unseenPreds[0], {
    id: 'unseen-901',
    classification: 'invitation',
    decision: 'propose',
    interview: {
      company: '海苔微光实验室',
      position: '编译器优化工程师',
      date: '2031-05-05',
      time: '19:30',
      timeZone: 'Asia/Tokyo',
      round: '三面',
      format: 'video',
      entryLinkIndex: 1,
    },
  });
  assert.deepEqual(unseenPreds[1], {
    id: 'unseen-902',
    classification: 'invitation',
    decision: 'propose',
    interview: {
      company: 'Kite Compute',
      position: 'Distributed Systems Engineer',
      date: '2031-05-06',
      time: '14:00',
      timeZone: 'America/New_York',
      round: null,
      format: 'video',
      entryLinkIndex: 1,
    },
  });

  // 2. 真实规则边界与保守降级：缺失/歧义时区、相对日期、省略公司岗位的短改期、双入口链接
  const ambiguousTz = extractInterviewMail({
    id: 'edge-tz',
    direction: 'incoming',
    subject: '风筝算力工坊｜视频面试邀请',
    from: 'hr@kite.example.test',
    sentAt: '2031-05-01T01:00:00Z',
    parts: [{ type: 'text/plain', text: '风筝算力工坊邀请你参加内核开发岗位视频面试，时间：2031-05-04 10:00 CST。' }],
  }).prediction;
  assert.equal(ambiguousTz.decision, 'review');
  assert.equal(ambiguousTz.interview, null);

  const relativeDate = extractInterviewMail({
    id: 'edge-rel',
    direction: 'incoming',
    subject: '风筝算力工坊｜视频面试邀请',
    from: 'hr@kite.example.test',
    sentAt: '2031-05-01T01:00:00Z',
    parts: [{ type: 'text/plain', text: '风筝算力工坊邀请你参加内核开发岗位视频面试，时间定在明天下午 3 点北京时间。' }],
  }).prediction;
  assert.equal(relativeDate.decision, 'review');
  assert.equal(relativeDate.interview, null);

  const twoLinks = extractInterviewMail({
    id: 'edge-two-links',
    direction: 'incoming',
    subject: '风筝算力工坊｜视频面试邀请',
    from: 'hr@kite.example.test',
    sentAt: '2031-05-01T01:00:00Z',
    parts: [{
      type: 'text/html',
      text: '<p>风筝算力工坊邀请你参加内核开发岗位视频面试，时间 2031-05-04 10:00 北京时间。</p><a href="https://rooms.example.test/join/one">进入视频面试</a><a href="https://rooms.example.test/join/two">进入视频面试</a>',
    }],
  }).prediction;
  assert.equal(twoLinks.decision, 'review');
  assert.equal(twoLinks.interview, null);

  const threadDependentReschedule = extractInterviewMail({
    id: 'edge-short-reschedule',
    direction: 'incoming',
    subject: '回复：面试时间',
    from: 'hr@kite.example.test',
    sentAt: '2031-05-01T01:00:00Z',
    parts: [{ type: 'text/plain', text: '面试时间已调整为 2031-05-08 15:00 北京时间，原链接沿用。' }],
  }).prediction;
  assert.equal(threadDependentReschedule.decision, 'review');
  assert.equal(threadDependentReschedule.interview, null);
});

test('安全边界：禁用任意命令执行、隔离未受信预测文本、匿名 ID 严格对应输入且异常不泄露原文', () => {
  // 1. CLI 拒绝 --command
  const rejectCmd = spawnSync(process.execPath, [evalPath, '--expected', fileURLToPath(expectedPath), '--command', 'echo hi'], {
    encoding: 'utf8',
    shell: false,
  });
  assert.notEqual(rejectCmd.status, 0);
  assert.match(rejectCmd.stderr, /Unsupported CLI option/);

  // 2. 畸形 JSON 经 stdin 传入提取器时，stderr 绝不回显 JSON 敏感片段
  const secretToken = 'SECRET_BODY_SNIPPET_9981_PRIVATE_MAIL';
  const badExtractor = spawnSync(process.execPath, [extractorPath], {
    input: `[{"id":"x","body":"${secretToken}"`,
    encoding: 'utf8',
    shell: false,
  });
  assert.notEqual(badExtractor.status, 0);
  assert.ok(!badExtractor.stderr.includes(secretToken));
  assert.ok(!badExtractor.stdout.includes(secretToken));

  // 3. 评分器读取畸形 JSON 文件或收到子进程 stderr 泄露时，均不回显原文或敏感片段
  const tempDir = mkdtempSync(join(tmpdir(), 'zakojob-eval-sec-'));
  try {
    const badJsonPath = join(tempDir, 'bad.json');
    writeFileSync(badJsonPath, `{"secret":"${secretToken}"`, 'utf8');
    const badEval = spawnSync(process.execPath, [evalPath, '--expected', badJsonPath, '--predictions', badJsonPath], {
      encoding: 'utf8',
      shell: false,
    });
    assert.notEqual(badEval.status, 0);
    assert.ok(!badEval.stderr.includes(secretToken));
    assert.ok(!badEval.stdout.includes(secretToken));

    const leakyExtractorPath = join(tempDir, 'leaky.mjs');
    writeFileSync(
      leakyExtractorPath,
      `process.stderr.write(${JSON.stringify(`LEAK:${secretToken}`)}); process.exit(2);\n`,
      'utf8',
    );
    const leakyEval = spawnSync(
      process.execPath,
      [evalPath, '--input', fileURLToPath(messagesPath), '--expected', fileURLToPath(expectedPath), '--extractor', leakyExtractorPath],
      { encoding: 'utf8', shell: false },
    );
    assert.notEqual(leakyEval.status, 0);
    assert.ok(!leakyEval.stderr.includes(secretToken));
    assert.ok(!leakyEval.stdout.includes(secretToken));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  // 4. 未受信预测注入任意字符串到所有字段时，评分输出绝不复制任何未受信文本
  const poisonedPreds = [
    {
      id: 'mail-a',
      classification: `POISON_CLASS_${secretToken}`,
      decision: `POISON_DECISION_${secretToken}`,
      extra: `POISON_EXTRA_${secretToken}`,
      interview: {
        company: `POISON_CO_${secretToken}`,
        position: `POISON_POS_${secretToken}`,
        date: secretToken,
        time: secretToken,
        timeZone: secretToken,
        round: secretToken,
        format: secretToken,
        entryLinkIndex: secretToken,
      },
    },
    {
      id: `POISON_UNKNOWN_ID_${secretToken}`,
      classification: 'invitation',
      decision: 'propose',
      interview: null,
    },
  ];
  const poisonedReport = evaluatePredictions(expected, poisonedPreds, {
    dataset: 'synthetic-poison-check',
    mode: 'scorer_self_check',
    inputIds: messages.map((m) => m.id),
  });
  const poisonedOutputs = [JSON.stringify(poisonedReport), formatMarkdownSummary(poisonedReport)];
  for (const text of poisonedOutputs) {
    assert.ok(!text.includes(secretToken));
    assert.ok(!text.includes('POISON_'));
  }

  // 5. 匿名 ID 严格与输入列表一一对应，输入与金标 ID 集合不一致时抛安全错误且不泄露原始 ID
  assert.throws(
    () => evaluatePredictions(
      [{ id: `secret-a@corp.invalid`, classification: 'invitation', decision: 'propose', interview: expectedFor('mail-a').interview }],
      [],
      { inputIds: [`secret-b@corp.invalid`] },
    ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(!err.message.includes('corp.invalid'));
      assert.ok(!err.message.includes('secret-'));
      return true;
    },
  );
});
