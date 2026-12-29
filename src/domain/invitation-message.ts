import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { validateDeadlineFormat } from './deadline.ts';
import type {
  InvitationLink, InvitationMessage, InvitationMessageInput, InvitationSource,
} from './invitations.ts';

/** 对单个来源表示及最终保存的 JSON 分别执行，包含头、正文与链接映射。 */
export const MAX_INVITATION_MESSAGE_BYTES = 256 * 1024;
const encoder = new TextEncoder();
const tooLarge = '单封邀请原文连同邮件头和链接不能超过 256 KiB。';
const undecodable = '无法完整解码邀请原文，请核对来源。';

export function invitationMessageBytes(message: InvitationMessage): number {
  return encoder.encode(JSON.stringify(message)).byteLength;
}

const ignored = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'title', 'head']);
const blocks = new Set([
  'p', 'div', 'address', 'article', 'aside', 'header', 'footer', 'section', 'main', 'blockquote',
  'pre', 'li', 'dt', 'dd', 'table', 'tr', 'caption', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

function attribute(element: Html.Element, name: string) {
  return element.attrs.find(attr => attr.name === name)?.value;
}

/** 仅构建内存语法树。保留硬换行、引用层级、表格行和图片替代文字，不接触 DOM。 */
function readHtml(html: string): { text: string; links: InvitationLink[] } {
  const tree = parseFragment(html, { scriptingEnabled: false });
  const links: InvitationLink[] = [];
  let text = '';
  let space = false;
  let quote = 0;
  let pre = false;

  function newLine(force = false) {
    space = false;
    if (force || (text && !text.endsWith('\n'))) text += '\n';
  }

  function write(value: string) {
    if (pre) {
      text += value;
      return;
    }
    const normalized = value.replace(/[ \n\r\t\f]+/g, ' ');
    const visible = normalized.replace(/^ | $/g, '');
    if (visible) {
      if (!text || text.endsWith('\n')) text += '> '.repeat(quote);
      else if ((space || normalized.startsWith(' ')) && !text.endsWith('\t')) text += ' ';
      text += visible;
    }
    if (normalized) space = normalized.endsWith(' ');
  }

  function visit(node: Html.ChildNode, depth: number) {
    if (depth > 256) throw new RangeError();
    if (node.nodeName === '#text' && 'value' in node) return write(node.value);
    if (!('tagName' in node)) return;
    const tag = node.tagName;
    if (ignored.has(tag)) return;
    if (tag === 'img') return write(attribute(node, 'alt') ?? '');
    if (tag === 'br') return newLine(true);
    // 表格单元格开头常带 <p> 或 <div>，不能把上一列的分隔符变成换行。
    if (blocks.has(tag) && !text.endsWith('\t')) newLine();
    if (tag === 'blockquote') quote++;
    const previousPre = pre;
    if (tag === 'pre') pre = true;
    const href = tag === 'a' ? attribute(node, 'href') : undefined;
    const start = text.length;
    for (const child of node.childNodes) visit(child, depth + 1);
    if (href !== undefined) {
      links.push({ index: links.length, label: text.slice(start).trim(), href });
    }
    pre = previousPre;
    if (tag === 'blockquote') quote--;
    if (tag === 'td' || tag === 'th') {
      if (text.endsWith('\n')) text = text.slice(0, -1);
      text += '\t';
      space = false;
    }
    if (tag === 'tr' && text.endsWith('\t')) text = text.slice(0, -1);
    if (blocks.has(tag)) newLine();
  }

  for (const node of tree.childNodes) visit(node, 0);
  return { text: text.replace(/\n$/, ''), links };
}

function textLinks(text: string): InvitationLink[] {
  const links: InvitationLink[] = [];
  const pattern = /https?:\/\/[^\s<>"'，。；！？、【】（）]+/giu;
  for (const match of text.matchAll(pattern)) {
    const href = match[0].replace(/[.,;!?)\]]+$/, '');
    const preceding = text.slice(Math.max(0, match.index - 48), match.index);
    const label = preceding.split(/[\n，。；,;]+/).at(-1)!.trim() || href;
    links.push({ index: links.length, label, href });
  }
  return links;
}

/** 拒绝缺失来源偏移量的时间，避免按设备或服务器时区猜测。 */
function validSentTime(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  return !!match && !validateDeadlineFormat({ precision: 'date', date: match[1] }) && Number.isFinite(Date.parse(value));
}

type MessageResult = { ok: true; message: InvitationMessage } | { ok: false; message: string };
const fail = (message: string): MessageResult => ({ ok: false, message });

export function normalizeInvitationMessage(
  eventId: string, input: InvitationMessageInput, source: InvitationSource,
): MessageResult {
  if (typeof input !== 'object' || !input || Array.isArray(input) ||
      Object.keys(input).some(key => !['text', 'html', 'subject', 'sender', 'sentAt', 'complete'].includes(key))) {
    return fail('请提交单封邀请原文和允许的邮件头。');
  }
  if (input.complete !== true) return fail('只有预览或截断内容，无法保存完整原文。');
  const { text, html, subject, sender, sentAt } = input;
  for (const part of [text, html, subject, sender, sentAt]) {
    if (part === undefined) continue;
    if (typeof part !== 'string') return fail('邮件头和正文须为文本。');
    if (part.length > MAX_INVITATION_MESSAGE_BYTES || encoder.encode(part).byteLength > MAX_INVITATION_MESSAGE_BYTES) {
      return fail(tooLarge);
    }
    if (/[\u0000\ufffd\ud800-\udfff]/u.test(part)) return fail(undecodable);
  }
  if (source === 'agent' && (!subject?.trim() || !sender?.trim() || !sentAt)) {
    return fail('缺少邀请主题、发件人或发送时间，请核对完整原文。');
  }
  if (sentAt !== undefined && !validSentTime(sentAt)) return fail('发送时间须含有效日期、时刻和时区偏移量。');

  try {
    const parsed = html?.trim() ? readHtml(html) : undefined;
    const body = text?.trim() ? text.replace(/\r\n?/g, '\n') : parsed?.text;
    if (!body?.trim()) return fail('没有可读的完整邀请正文。');
    const links = parsed?.links.length ? parsed.links : textLinks(body);
    if (body.includes('\ufffd') || links.some(link => link.href.includes('\ufffd'))) return fail(undecodable);
    const message: InvitationMessage = {
      eventId, source, ...(subject?.trim() && { subject }), ...(sender?.trim() && { sender }),
      ...(sentAt && { sentAt }), text: body, links,
    };
    if (invitationMessageBytes(message) > MAX_INVITATION_MESSAGE_BYTES) return fail(tooLarge);
    return { ok: true, message };
  } catch {
    return fail(undecodable);
  }
}
