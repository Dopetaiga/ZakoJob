#!/usr/bin/env node
/**
 * ZakoJob v0.4 — General offline baseline extractor for interview emails.
 *
 * Constraints:
 * - Node.js standard library only (zero external packages, zero network, zero model calls).
 * - Completely independent of gold labels; never branches on message IDs or fixture names.
 * - Input (stdin or --input <file>): JSON array of messages:
 *     { id, thread?, direction, subject, from, sentAt?, dateHeader?, parts: [{ type, text }] }
 * - Output (stdout): a single JSON array of predictions:
 *     { id, classification, decision, interview: null | {
 *         company, position, date, time, timeZone, round, format, entryLinkIndex
 *       }
 *     }
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NAMED_TIMEZONES = [
  [/北京时间|中国标准时间|上海时间|beijing\s+time|china\s+standard\s+time/i, 'Asia/Shanghai'],
  [/洛杉矶(?:当地)?时间|旧金山(?:当地)?时间|los\s+angeles\s+(?:local\s+)?time|san\s+francisco\s+(?:local\s+)?time|pacific\s+(?:daylight|standard)\s+time/i, 'America/Los_Angeles'],
  [/纽约(?:当地)?时间|new\s+york\s+(?:local\s+)?time|eastern\s+(?:daylight|standard)\s+time/i, 'America/New_York'],
  [/芝加哥(?:当地)?时间|chicago\s+(?:local\s+)?time|central\s+(?:daylight|standard)\s+time/i, 'America/Chicago'],
  [/伦敦(?:当地)?时间|london\s+(?:local\s+)?time|british\s+summer\s+time/i, 'Europe/London'],
  [/东京(?:当地)?时间|日本标准时间|tokyo\s+(?:local\s+)?time|japan\s+standard\s+time/i, 'Asia/Tokyo'],
  [/新加坡(?:当地)?时间|singapore\s+(?:standard\s+)?time/i, 'Asia/Singapore'],
  [/香港(?:当地)?时间|hong\s+kong\s+time/i, 'Asia/Hong_Kong'],
  [/台北(?:当地)?时间|taipei\s+time/i, 'Asia/Taipei'],
  [/悉尼(?:当地)?时间|sydney\s+(?:local\s+)?time/i, 'Australia/Sydney'],
  [/协调世界时|格林尼治标准时间/i, 'UTC'],
];

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const NEGATIVE_LINK_TEXT_RE =
  /确认|接受|拒绝|无法参加|改期|取消|调整|问卷|调研|反馈|评价|满意度|说明|指南|须知|调试|测试音视频|设备|帮助|常见问题|介绍|官网|登录|下载|路线|地图|导航|交通|隐私|退订|confirm|accept|decline|cancel|reschedule|rsvp|survey|feedback|guide|help|faq|check|device|camera|about|login|sign\s*in|download|map|directions|privacy|unsubscribe/i;

const NEGATIVE_LINK_URL_RE =
  /\/(?:confirm|accept|decline|cancel|reschedule|change|rsvp|survey|feedback|guide|help|faq|check|camera|device|about|studio|login|signin|download|map|directions|privacy|unsubscribe)\b/i;

const POSITIVE_LINK_TEXT_RE =
  /进入(?:新)?(?:视频)?面试(?:间)?|加入(?:视频)?面试|进入(?:视频)?会议|加入(?:视频)?会议|点击进入(?:新)?(?:视频)?(?:面试|会议)|(?:视频)?面试入口|会议入口|join\s+(?:the\s+)?(?:video\s+)?(?:interview|meeting|room)|enter\s+(?:the\s+)?(?:interview|meeting|room)|launch\s+meeting/i;

const POSITIVE_LINK_URL_RE =
  /(?:zoom\.us\/j\/|meeting\.tencent\.com|wemeet\.qq\.com|vc\.feishu\.cn|meeting\.dingtalk\.com|meet\.google\.com|teams\.microsoft\.com\/l\/meetup-join|webex\.com|\/(?:join|room|rooms|meeting|interview-room)\/)/i;

const FORWARD_TEST_RE =
  /自动转发测试|转发测试|转发通道测试|测试转发|forward(?:ing)?\s*test|auto[- ]?forward\s*test|仅用于(?:检查|测试).{0,24}(?:转发|过滤|规则)/i;

const SURVEY_RE =
  /满意度问卷|体验问卷|面试(?:体验)?(?:调研|问卷|反馈|评价)|填写(?:满意度)?问卷|feedback\s+survey|candidate\s+(?:experience\s+)?survey|rate\s+your\s+interview/i;

const TENTATIVE_RESCHEDULE_RE =
  /备选时间|尚未确认|暂未确认|未最终确认|是否方便|方便吗|可行吗|可以吗|有空吗|行程冲突|能否.{0,12}(?:改|调整)|proposed\s+(?:time|slot)|tentative|would\s+.{0,24}\s+work\s+for\s+you|please\s+(?:let\s+us\s+know|confirm)\s+(?:your\s+)?availability/i;

const CLARIFICATION_RE =
  /请问(?:是)?哪|哪一个岗位|哪个岗位|哪场面试|原面试安排在什么时间|能否(?:先)?帮忙查|which\s+(?:position|role|interview)|could\s+you\s+(?:please\s+)?clarify/i;

const CONFIRMED_RESCHEDULE_RE =
  /改期确认|面试改期|改期通知|时间调整确认|时间变更确认|时间调整通知|时间变更通知|面试(?:时间)?(?:已|现)?(?:确认)?(?:调整|更改|变更|改期|顺延|提前)(?:为|至|到)|已确认改期|rescheduled\s+to|updated\s+interview\s+time|interview\s+(?:has\s+been\s+)?rescheduled/i;

const INVITATION_RE =
  /面试邀请|面试通知|面试安排|邀请(?:您|你)参加.{0,36}面试|面试定于|面试时间|现场面试|线下面试|视频面试|电话面试|interview\s+invitation|invited\s+to\s+(?:an?\s+)?interview|interview\s+(?:is\s+)?scheduled/i;

const GENERIC_SUBJECT_PREFIX_RE =
  /^(?:re|fwd?|fw|回复|转发|面试邀请|面试通知|视频面试|现场面试|线下面试|关于面试)/i;

function decodeHtmlEntities(input) {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripUnsafeHtmlBlocks(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '');
}

function stripHtmlTags(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function htmlToReadableText(html, { stripBlockquotes = false } = {}) {
  let cleaned = stripUnsafeHtmlBlocks(html);
  if (stripBlockquotes) {
    cleaned = cleaned.replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, '\n');
  }
  cleaned = cleaned
    .replace(/<\/th>\s*<td\b[^>]*>/gi, '：')
    .replace(/<(?:br)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|section|article|header|footer|table|blockquote)>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(cleaned)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHtmlAnchors(html) {
  const cleaned = stripUnsafeHtmlBlocks(html);
  const anchors = [];
  const regex = /<a\b[^>]*\bhref=(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  let index = 0;
  while ((match = regex.exec(cleaned)) !== null) {
    const rawHref = match[1] ?? match[2] ?? '';
    const href = decodeHtmlEntities(rawHref).trim();
    const innerHtml = match[3] ?? '';
    const text = stripHtmlTags(innerHtml);
    const hasImageOnly = text.length === 0 && /<img\b/i.test(innerHtml);
    anchors.push({ index, href, text, hasImageOnly });
    index += 1;
  }
  return anchors;
}

function stripPlainQuotes(text, { isForward = false } = {}) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^>/.test(trimmed)) continue;
    if (!isForward && /^-{2,}\s*(?:Original Message|原始邮件)\s*-{2,}$/i.test(trimmed)) break;
    if (!isForward && /^(?:On\s+.+\s+wrote:|在\s+.+\s+写道[：:])$/i.test(trimmed)) break;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

function isValidIanaTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== 'string') return false;
  if (timeZone === 'UTC') return true;
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function getZonedParts(utcMs, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = {};
  for (const { type, value } of formatter.formatToParts(new Date(utcMs))) {
    if (type !== 'literal') parts[type] = Number.parseInt(value, 10);
  }
  return parts;
}

/**
 * Convert a local wall-clock datetime in a verified IANA timezone to UTC epoch ms.
 * Returns null if the timezone is invalid or the local wall-clock time does not exist (DST gap).
 */
export function zonedDateTimeToUtcMs(dateStr, timeStr, timeZone) {
  if (!dateStr || !timeStr || !isValidIanaTimeZone(timeZone)) return null;
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!dm || !tm) return null;
  const year = Number.parseInt(dm[1], 10);
  const month = Number.parseInt(dm[2], 10);
  const day = Number.parseInt(dm[3], 10);
  const hour = Number.parseInt(tm[1], 10);
  const minute = Number.parseInt(tm[2], 10);

  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 3; i += 1) {
    const p = getZonedParts(guess, timeZone);
    const displayedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetAsUtc - displayedAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  const verify = getZonedParts(guess, timeZone);
  if (
    verify.year !== year ||
    verify.month !== month ||
    verify.day !== day ||
    verify.hour !== hour ||
    verify.minute !== minute
  ) {
    return null;
  }
  return guess;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function extractTimeZoneFromText(text) {
  // 1. Explicit IANA identifier (e.g. America/Los_Angeles, Asia/Shanghai)
  const ianaMatches = text.matchAll(/\b([A-Z][A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)\b/g);
  for (const match of ianaMatches) {
    const candidate = match[1];
    if (isValidIanaTimeZone(candidate)) return candidate;
  }
  // 2. Unambiguous named timezone phrases
  for (const [pattern, iana] of NAMED_TIMEZONES) {
    if (pattern.test(text)) return iana;
  }
  // 3. Explicit UTC label (not numeric offset like UTC+8, and not ambiguous abbreviations like CST/PST)
  if (/\bUTC\b(?![+-]\d)/.test(text)) return 'UTC';
  return null;
}

function parseTimeFromMatch(hourRaw, minuteRaw, meridiem, cnPeriod) {
  let hour = Number.parseInt(hourRaw, 10);
  const minute = Number.parseInt(minuteRaw, 10);
  if (minute < 0 || minute > 59) return null;
  if (meridiem) {
    const upper = meridiem.toUpperCase();
    if (hour < 1 || hour > 12) return null;
    if (upper === 'AM') hour = hour === 12 ? 0 : hour;
    if (upper === 'PM') hour = hour === 12 ? 12 : hour + 12;
  } else if (cnPeriod) {
    if ((cnPeriod === '下午' || cnPeriod === '晚上') && hour >= 1 && hour < 12) {
      hour += 12;
    } else if (cnPeriod === '凌晨' && hour === 12) {
      hour = 0;
    }
  }
  if (hour < 0 || hour > 23) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function stripEmailHeaderDateLines(text) {
  return text.replace(/^(?:Date|Sent|发送时间|发件时间)\s*[:：][^\n]*$/gim, (match) => ' '.repeat(match.length));
}

function findDateTimeOccurrences(rawText) {
  const text = stripEmailHeaderDateLines(rawText);
  const results = [];

  // ISO / slash / Chinese numeric dates with optional time nearby
  const numericDateRe = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/g;
  let m;
  while ((m = numericDateRe.exec(text)) !== null) {
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    if (!isValidCalendarDate(year, month, day)) continue;
    const date = `${year}-${pad2(month)}-${pad2(day)}`;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 56);
    const around = text.slice(Math.max(0, m.index - 32), Math.min(text.length, m.index + m[0].length + 64));
    const timeMatch = /^(?:[\s,，(（]*(?:周[一二三四五六日天]|星期[一二三四五六日天]|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun)[)）]?)?[\s,，]*(?:at\s+)?(上午|下午|晚上|中午|凌晨)?\s*(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?\s*(AM|PM|am|pm)?/i.exec(after);
    const cnDotTimeMatch = !timeMatch
      ? /^(?:[\s,，(（]*(?:周[一二三四五六日天]|星期[一二三四五六日天])[)）]?)?[\s,，]*(上午|下午|晚上|中午|凌晨)?\s*(\d{1,2})点(?:(\d{1,2})分?)?/.exec(after)
      : null;
    const time = timeMatch
      ? parseTimeFromMatch(timeMatch[2], timeMatch[3], timeMatch[4], timeMatch[1])
      : cnDotTimeMatch
        ? parseTimeFromMatch(cnDotTimeMatch[2], cnDotTimeMatch[3] ?? '00', null, cnDotTimeMatch[1])
        : null;
    const timeZone = extractTimeZoneFromText(around);
    results.push({ index: m.index, date, time, timeZone });
  }

  // English Month DD, YYYY (e.g., April 10, 2031 at 2:30 PM)
  const enDateRe = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi;
  while ((m = enDateRe.exec(text)) !== null) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number.parseInt(m[2], 10);
    const year = Number.parseInt(m[3], 10);
    if (!month || !isValidCalendarDate(year, month, day)) continue;
    const date = `${year}-${pad2(month)}-${pad2(day)}`;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 48);
    const around = text.slice(Math.max(0, m.index - 24), Math.min(text.length, m.index + m[0].length + 64));
    const timeMatch = /^[\s,at@]*(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?\s*(AM|PM|am|pm)?/i.exec(after);
    const time = timeMatch ? parseTimeFromMatch(timeMatch[1], timeMatch[2], timeMatch[3], null) : null;
    const timeZone = extractTimeZoneFromText(around);
    results.push({ index: m.index, date, time, timeZone });
  }

  results.sort((a, b) => a.index - b.index);
  return results;
}

function extractSchedule(primaryText, isReschedule) {
  const fullOccurrences = findDateTimeOccurrences(primaryText);
  if (fullOccurrences.length === 0) {
    return { date: null, time: null, timeZone: null };
  }

  let chosen = null;
  if (isReschedule) {
    const newTimeAnchorRe =
      /(?:调整为|调整至|改期为|改期至|更改为|更改至|变更为|变更至|更新为|更新至|改至|改为|顺延至|提前至|新(?:的)?(?:面试)?时间[：:]?|rescheduled\s+to|moved\s+to|updated\s+to|new\s+(?:interview\s+)?time[:：]?)/gi;
    let lastAnchorEnd = -1;
    let anchorMatch;
    while ((anchorMatch = newTimeAnchorRe.exec(primaryText)) !== null) {
      lastAnchorEnd = anchorMatch.index + anchorMatch[0].length;
    }
    if (lastAnchorEnd >= 0) {
      chosen = fullOccurrences.find((item) => item.index >= lastAnchorEnd) ?? null;
    }
    if (!chosen) {
      chosen = fullOccurrences[fullOccurrences.length - 1];
    }
  } else {
    chosen = fullOccurrences.find((item) => item.time !== null) ?? fullOccurrences[0];
  }

  let timeZone = chosen.timeZone;
  if (!timeZone && chosen.time) {
    // Only inherit a timezone from the same message if exactly one distinct valid zone appears.
    const distinctZones = new Set(
      fullOccurrences.map((item) => item.timeZone).filter(Boolean),
    );
    const globalZone = extractTimeZoneFromText(primaryText);
    if (distinctZones.size === 1) {
      timeZone = [...distinctZones][0];
    } else if (distinctZones.size === 0 && globalZone) {
      timeZone = globalZone;
    }
  }

  return {
    date: chosen.date,
    time: chosen.time,
    timeZone: timeZone ?? null,
  };
}

function cleanEntity(raw) {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[\s「『【\[("']+/, '')
    .replace(/[\s」』】\])"'，。！？；：:,.]+$/, '')
    .replace(/^(?:你好|您好|同学|候选人|尊敬的候选人|关于|您原定于|你原定于|您的|你的|贵司|我司|本公司|在)+[，,：:\s]*/i, '')
    .replace(/(?:岗位|职位)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 && cleaned.length <= 60 ? cleaned : null;
}

function extractCompanyFromSubject(subject) {
  if (!subject) return null;
  const trimmed = subject.trim().replace(/^(?:(?:re|fwd?|fw|回复|转发)\s*[:：]\s*)+/i, '');
  const bracketMatch = /^【([^】]{2,36})】/.exec(trimmed);
  if (bracketMatch && !GENERIC_SUBJECT_PREFIX_RE.test(bracketMatch[1])) {
    return cleanEntity(bracketMatch[1]);
  }
  const sepMatch = /^([^｜|\-—:：]{2,36})\s*[｜|—-]/.exec(trimmed);
  if (sepMatch && !GENERIC_SUBJECT_PREFIX_RE.test(sepMatch[1].trim())) {
    return cleanEntity(sepMatch[1]);
  }
  return null;
}

function extractCompanyAndPosition(subject, primaryText) {
  let company = null;
  let position = null;

  // 1. Explicit key-value fields (tables or labeled lines)
  const kvCompany = /(?:^|\n)\s*(?:面试)?公司(?:名称)?[：:]\s*([^\n，。；]{2,40})/m.exec(primaryText)
    ?? /(?:^|\n)\s*Company\s*[:：]\s*([^\n,;]{2,40})/im.exec(primaryText);
  if (kvCompany) company = cleanEntity(kvCompany[1]);

  const kvPosition = /(?:^|\n)\s*(?:应聘|面试)?(?:岗位|职位)(?:名称)?[：:]\s*([^\n，。；]{2,40})/m.exec(primaryText)
    ?? /(?:^|\n)\s*(?:Position|Role|Job\s*Title)\s*[:：]\s*([^\n,;]{2,40})/im.exec(primaryText);
  if (kvPosition) position = cleanEntity(kvPosition[1]);

  // 2. Subject prefix as strong company hint
  if (!company) {
    company = extractCompanyFromSubject(subject);
  }

  // 3. Natural language Chinese patterns
  const cnPairPatterns = [
    /([^\n，。！？；：:\s]{2,28}?)邀请(?:您|你)参加([^\n，。！？；：:]{2,36}?)(?:岗位|职位)/,
    /感谢(?:您|你)?应聘([^\n，。！？；：:\s]{2,28}?)的([^\n，。！？；：:]{2,36}?)(?:岗位|职位)/,
    /(?:您|你)(?:在)?([^\n，。！？；：:\s]{2,28}?)应聘的([^\n，。！？；：:]{2,36}?)(?:岗位|职位)/,
    /([^\n，。！？；：:\s]{2,28}?)([^\n，。！？；：:\s]{2,36}?)(?:岗位|职位)的(?:视频|现场|线下|电话)?面试/,
  ];
  for (const pattern of cnPairPatterns) {
    if (company && position) break;
    const match = pattern.exec(primaryText);
    if (match) {
      if (!company) company = cleanEntity(match[1]);
      if (!position) {
        let candidatePos = match[2];
        if (company && candidatePos.startsWith(company)) {
          candidatePos = candidatePos.slice(company.length);
        }
        position = cleanEntity(candidatePos);
      }
    }
  }

  if (!position) {
    const posOnly =
      /(?:参加|应聘|申请|针对|关于)(?:[^\n，。！？；]{0,20}?的)?([^\n，。！？；：:\s]{2,36}?)(?:岗位|职位)/.exec(primaryText)
      ?? /([^\n，。！？；：:\s]{2,36}?)(?:岗位|职位)(?:的)?(?:[一二三四五终加]面|初试|复试|终面|视频面试|现场面试|线下面试|电话面试|面试)/.exec(primaryText);
    if (posOnly) {
      let candidatePos = posOnly[1];
      if (company && candidatePos.startsWith(company)) {
        candidatePos = candidatePos.slice(company.length);
      }
      position = cleanEntity(candidatePos);
    }
  }

  // 4. Natural language English patterns
  if (!company || !position) {
    const enMatch = /interview\s+for\s+(?:the\s+)?([^.,;\n]{2,50}?)\s+(?:position|role)?\s*(?:at|with)\s+([A-Z][^.,;\n]{1,40})/i.exec(primaryText);
    if (enMatch) {
      if (!position) position = cleanEntity(enMatch[1]);
      if (!company) company = cleanEntity(enMatch[2]);
    }
  }

  return { company, position };
}

function extractRound(subject, primaryText) {
  const kvRound = /(?:^|\n)\s*(?:面试)?轮次[：:]\s*([^\n，。；]{1,20})/m.exec(primaryText)
    ?? /(?:^|\n)\s*Round\s*[:：]\s*([^\n,;]{1,24})/im.exec(primaryText);
  if (kvRound) {
    const val = kvRound[1].trim();
    if (val && !/未注明|待定|无|none|n\/a/i.test(val)) return val;
  }

  const combined = `${subject}\n${primaryText}`;
  const cnRound = /(?:技术|业务|专业|综合|主管|总监|HR|hr)?[一二三四五六终加]面|初试|复试|终面|第[一二三四五六七八九十\d]+轮(?:面试)?/.exec(combined);
  if (cnRound) return cnRound[0];

  const enRound = /\b(?:Round\s+\d+|(?:First|Second|Third|Fourth|Final|Technical|HR|Onsite)\s+Round)\b/i.exec(combined);
  if (enRound) return enRound[0];

  return null;
}

function extractFormat(subject, primaryText, hasVideoEntryLink) {
  const combined = `${subject}\n${primaryText}`;
  if (/现场面试|线下面试|到场面试|面谈|前台签到|面试地点[：:]|公司地址[：:]|onsite\s+interview|in-person\s+interview/i.test(combined)) {
    // Only mark onsite if it is not explicitly a video interview
    if (!/视频面试|线上面试|远程面试|video\s+interview|online\s+interview/i.test(subject)) {
      return 'onsite';
    }
  }
  if (/视频面试|线上面试|远程面试|视频会议|腾讯会议|飞书会议|钉钉会议|面试间|video\s+interview|online\s+interview|virtual\s+interview|zoom|google\s+meet|microsoft\s+teams/i.test(combined)) {
    return 'video';
  }
  if (/电话面试|语音面试|phone\s+(?:screen|interview)/i.test(combined)) {
    return 'phone';
  }
  if (hasVideoEntryLink) return 'video';
  return null;
}

function selectEntryLink(anchors, format) {
  if (format === 'onsite' || !anchors.length) {
    return { entryLinkIndex: null, entryHref: null, ambiguous: false };
  }

  const candidates = [];
  for (const anchor of anchors) {
    let parsed;
    try {
      parsed = new URL(anchor.href);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.username || parsed.password) continue;

    if (anchor.hasImageOnly) continue;
    if (NEGATIVE_LINK_TEXT_RE.test(anchor.text)) continue;
    if (NEGATIVE_LINK_URL_RE.test(parsed.pathname)) continue;

    const strongText = POSITIVE_LINK_TEXT_RE.test(anchor.text);
    const strongUrl = POSITIVE_LINK_URL_RE.test(`${parsed.hostname}${parsed.pathname}`);
    if (strongText || (strongUrl && anchor.text.length > 0)) {
      candidates.push({ ...anchor, strongText, strongUrl });
    }
  }

  if (candidates.length === 0) {
    return { entryLinkIndex: null, entryHref: null, ambiguous: false };
  }

  // Prefer anchors with explicit join text if mixed with generic URL matches.
  const strongTextCandidates = candidates.filter((item) => item.strongText);
  const pool = strongTextCandidates.length > 0 ? strongTextCandidates : candidates;
  const uniqueHrefs = new Set(pool.map((item) => item.href));

  if (uniqueHrefs.size > 1) {
    return { entryLinkIndex: null, entryHref: null, ambiguous: true };
  }
  return {
    entryLinkIndex: pool[0].index,
    entryHref: pool[0].href,
    ambiguous: false,
  };
}

function parseSentTimestamp(message) {
  if (message.sentAt) {
    const ms = Date.parse(message.sentAt);
    if (Number.isFinite(ms)) return ms;
  }
  if (message.dateHeader) {
    const ms = Date.parse(message.dateHeader);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function getMessageTexts(message) {
  const parts = Array.isArray(message.parts) ? message.parts : [];
  const plainPart = parts.find((p) => p && p.type === 'text/plain' && typeof p.text === 'string');
  const htmlPart = parts.find((p) => p && p.type === 'text/html' && typeof p.text === 'string');
  const isForward = /^(?:fwd?|fw|转发)\s*[:：]/i.test(String(message.subject ?? '').trim());

  const anchors = htmlPart ? extractHtmlAnchors(htmlPart.text) : [];
  let primaryText = '';
  let fullText = '';

  if (plainPart) {
    fullText = plainPart.text.replace(/\r\n?/g, '\n').trim();
    primaryText = stripPlainQuotes(fullText, { isForward });
  }
  if (!primaryText && htmlPart) {
    primaryText = htmlToReadableText(htmlPart.text, { stripBlockquotes: !isForward });
    fullText = htmlToReadableText(htmlPart.text, { stripBlockquotes: false });
  } else if (htmlPart) {
    const htmlPrimary = htmlToReadableText(htmlPart.text, { stripBlockquotes: !isForward });
    if (htmlPrimary.length > primaryText.length * 1.5) {
      primaryText = htmlPrimary;
    }
  }

  if (!primaryText) primaryText = fullText;
  return { primaryText, fullText, anchors };
}

/**
 * Predict a single message (without cross-message duplicate context).
 * Returns { prediction, fingerprint } where fingerprint is used by batch deduplication.
 */
export function extractInterviewMail(message) {
  const id = String(message?.id ?? '');
  const subject = String(message?.subject ?? '');
  const direction = message?.direction === 'outgoing' ? 'outgoing' : 'incoming';
  const { primaryText, anchors } = getMessageTexts(message ?? {});

  // 1. Outgoing messages are never logged as incoming invitations.
  if (direction === 'outgoing') {
    let classification = 'other';
    if (FORWARD_TEST_RE.test(primaryText)) {
      classification = 'forward_test';
    } else if (TENTATIVE_RESCHEDULE_RE.test(primaryText) || /改期|改到|调整/.test(`${subject}\n${primaryText}`)) {
      classification = CLARIFICATION_RE.test(primaryText) ? 'clarification' : 'reschedule_request';
    } else if (CLARIFICATION_RE.test(primaryText) || /[?？]/.test(primaryText)) {
      classification = 'clarification';
    }
    return {
      prediction: { id, classification, decision: 'ignore', interview: null },
      fingerprint: null,
    };
  }

  // 2. Forward test (check subject and body; body takes priority even when subject copies a real title).
  if (FORWARD_TEST_RE.test(`${subject}\n${primaryText}`)) {
    return {
      prediction: { id, classification: 'forward_test', decision: 'ignore', interview: null },
      fingerprint: null,
    };
  }

  // 3. Post-interview survey / feedback.
  // Genuine invitations often include a footer link to a post-interview survey, so
  // classify as survey if the subject itself indicates a survey, OR if the body mentions
  // a survey without strong confirmed-invitation / meeting-entry signals.
  const subjectIsSurvey = SURVEY_RE.test(subject);
  const bodyIsSurvey = SURVEY_RE.test(primaryText);
  const hasStrongInviteBody =
    /邀请(?:您|你)参加|面试定于|面试时间[：:]|interview\s+invitation|invited\s+to\s+(?:an?\s+)?interview/i.test(primaryText)
    || selectEntryLink(anchors, null).entryLinkIndex !== null;
  if (subjectIsSurvey || (bodyIsSurvey && !hasStrongInviteBody)) {
    return {
      prediction: { id, classification: 'survey', decision: 'ignore', interview: null },
      fingerprint: null,
    };
  }

  // 3b. Non-interview recruiting emails (written assessment / application receipt / rejection).
  if (
    /笔试(?:邀请|通知|安排)|在线测评|测评通知|online\s+assessment|coding\s+test/i.test(subject)
    && !/面试邀请|视频面试|现场面试|线下面试/i.test(subject)
  ) {
    return {
      prediction: { id, classification: 'other', decision: 'ignore', interview: null },
      fingerprint: null,
    };
  }
  if (
    /很遗憾|暂不匹配|未能通过|感谢投递|已收到(?:您|你)的简历|not\s+moving\s+forward/i.test(primaryText)
    && !/邀请(?:您|你)参加.{0,30}面试|面试定于|面试时间[：:]/i.test(primaryText)
  ) {
    return {
      prediction: { id, classification: 'other', decision: 'ignore', interview: null },
      fingerprint: null,
    };
  }

  // 4. Tentative reschedule requests & clarifying questions.
  const isConfirmedReschedule = CONFIRMED_RESCHEDULE_RE.test(`${subject}\n${primaryText}`)
    && !TENTATIVE_RESCHEDULE_RE.test(primaryText);

  if (!isConfirmedReschedule && TENTATIVE_RESCHEDULE_RE.test(primaryText)) {
    return {
      prediction: { id, classification: 'reschedule_request', decision: 'review', interview: null },
      fingerprint: null,
    };
  }

  if (!isConfirmedReschedule && CLARIFICATION_RE.test(primaryText) && findDateTimeOccurrences(primaryText).length === 0) {
    return {
      prediction: { id, classification: 'clarification', decision: 'review', interview: null },
      fingerprint: null,
    };
  }

  // 5. Confirmed reschedule vs interview invitation.
  const isInvitation = INVITATION_RE.test(`${subject}\n${primaryText}`);
  if (!isConfirmedReschedule && !isInvitation) {
    const mentionsInterview = /面试|interview/i.test(`${subject}\n${primaryText}`);
    return {
      prediction: {
        id,
        classification: mentionsInterview ? 'clarification' : 'other',
        decision: mentionsInterview ? 'review' : 'ignore',
        interview: null,
      },
      fingerprint: null,
    };
  }

  const baseClassification = isConfirmedReschedule ? 'reschedule_confirmed' : 'invitation';
  const schedule = extractSchedule(primaryText, isConfirmedReschedule);
  const { company, position } = extractCompanyAndPosition(subject, primaryText);
  const round = extractRound(subject, primaryText);

  // Detect format and entry link.
  const prelimLink = selectEntryLink(anchors, null);
  const format = extractFormat(subject, primaryText, prelimLink.entryLinkIndex !== null);
  const linkChoice = selectEntryLink(anchors, format);

  // Ambiguous multiple meeting entry links require manual review.
  if (linkChoice.ambiguous) {
    return {
      prediction: { id, classification: baseClassification, decision: 'review', interview: null },
      fingerprint: null,
    };
  }

  // Must have at least company, position, date, and (if timed) a verified IANA timezone.
  if (!company || !position || !schedule.date || (schedule.time && !schedule.timeZone)) {
    return {
      prediction: { id, classification: baseClassification, decision: 'review', interview: null },
      fingerprint: null,
    };
  }

  // Late notification check: if message arrived strictly after scheduled interview start.
  if (schedule.time && schedule.timeZone) {
    const scheduledMs = zonedDateTimeToUtcMs(schedule.date, schedule.time, schedule.timeZone);
    const sentMs = parseSentTimestamp(message);
    if (scheduledMs === null) {
      // Nonexistent local wall-clock time (e.g. DST gap) -> review.
      return {
        prediction: { id, classification: baseClassification, decision: 'review', interview: null },
        fingerprint: null,
      };
    }
    if (sentMs !== null && sentMs > scheduledMs) {
      return {
        prediction: { id, classification: 'late_notification', decision: 'review', interview: null },
        fingerprint: null,
      };
    }
  }

  const interview = {
    company,
    position,
    date: schedule.date,
    time: schedule.time,
    timeZone: schedule.timeZone,
    round,
    format,
    entryLinkIndex: linkChoice.entryLinkIndex,
  };

  const fingerprint = JSON.stringify([
    company.toLowerCase(),
    position.toLowerCase(),
    schedule.date,
    schedule.time ?? '',
    schedule.timeZone ?? '',
    round ?? '',
    format ?? '',
    linkChoice.entryHref ?? '',
  ]);

  return {
    prediction: {
      id,
      classification: baseClassification,
      decision: 'propose',
      interview,
    },
    fingerprint,
  };
}

/**
 * Extract predictions for a batch of messages.
 * Evaluates in chronological order for duplicate delivery detection,
 * while returning predictions in the exact original input order.
 */
export function extractInterviewMails(messages) {
  if (!Array.isArray(messages)) {
    throw new TypeError('Input must be a JSON array of messages.');
  }

  const indexed = messages.map((message, idx) => ({
    idx,
    message,
    sentMs: parseSentTimestamp(message) ?? Number.MAX_SAFE_INTEGER,
  }));

  // Chronological order (tie-breaking by original input index) for duplicate detection.
  const chronological = [...indexed].sort((a, b) => (a.sentMs - b.sentMs) || (a.idx - b.idx));
  const seenFingerprints = new Set();
  const output = new Array(messages.length);

  for (const item of chronological) {
    const { prediction, fingerprint } = extractInterviewMail(item.message);
    if (fingerprint && seenFingerprints.has(fingerprint)) {
      output[item.idx] = {
        id: prediction.id,
        classification: 'duplicate_delivery',
        decision: 'ignore',
        interview: null,
      };
    } else {
      if (fingerprint) seenFingerprints.add(fingerprint);
      output[item.idx] = prediction;
    }
  }

  return output;
}

function readStdinUtf8() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', () => resolve(chunks.join('')));
    process.stdin.on('error', reject);
  });
}

async function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--input' && args[i + 1]) {
      inputPath = args[i + 1];
      i += 1;
    } else if (args[i] === '--help' || args[i] === '-h') {
      process.stderr.write(
        'Usage: node scripts/interview-mail-baseline-extractor.mjs [--input <messages.json>] < messages.json\n',
      );
      process.exit(0);
    } else {
      process.stderr.write('Extractor error: Unsupported CLI option.\n');
      process.exit(1);
    }
  }

  let raw;
  try {
    raw = (inputPath ? readFileSync(inputPath, 'utf8') : await readStdinUtf8()).replace(/^\uFEFF/, '');
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'IO_ERROR';
    process.stderr.write(`Extractor error: Failed to read input (${code}).\n`);
    process.exit(1);
  }

  let messages;
  try {
    messages = JSON.parse(raw);
  } catch {
    process.stderr.write('Extractor error: Invalid JSON input.\n');
    process.exit(1);
  }

  if (!Array.isArray(messages)) {
    process.stderr.write('Extractor error: Input must be a JSON array.\n');
    process.exit(1);
  }

  const predictions = extractInterviewMails(messages);
  process.stdout.write(`${JSON.stringify(predictions, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const name = error instanceof Error ? error.name : 'Error';
    process.stderr.write(`Extractor error: Unexpected failure (${name}).\n`);
    process.exit(1);
  });
}
