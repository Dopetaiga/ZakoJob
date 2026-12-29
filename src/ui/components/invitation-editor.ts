import type {
  InvitationFields, InvitationFieldsPatch, InvitationInput, InvitationState, JobBoardStore,
} from '../../data/contract.ts';
import { newId } from '../../domain/index.ts';
import { validateInvitationInput } from '../../domain/invitation-input.ts';
import { normalizeInvitationMessage } from '../../domain/invitation-message.ts';

export interface InvitationDraftSource {
  fields: InvitationFields;
  entryStatus: InvitationState['entryStatus'];
}

interface EditorOptions {
  mode: JobBoardStore['mode'];
  original: InvitationDraftSource;
  draft?: InvitationInput;
  onCancel: () => void;
  onAccept: (input?: InvitationInput) => void;
  submitLabel: string;
}

function field(parent: HTMLElement, name: string, label: string, value = '', multiline = false) {
  const row = document.createElement('label');
  row.className = 'zj-form-field';
  const input = document.createElement(multiline ? 'textarea' : 'input');
  input.className = multiline ? 'zj-form-textarea' : 'zj-form-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.name = name;
  input.value = value;
  row.append(label, input);
  parent.append(row);
  return input;
}

export function checkField(text: string, name: string) {
  const row = document.createElement('label');
  row.className = 'zj-invitation-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  row.append(input, text);
  return { row, input };
}

/** The same editor either returns a patch to the parent step or confirms a
 * standalone correction. Stored messages are never loaded into the fields. */
export function createInvitationEditor(options: EditorOptions) {
  const { original, draft, onAccept, onCancel } = options;
  const form = document.createElement('form');
  form.className = 'zj-invitation-editor';
  form.autocomplete = 'off';
  form.noValidate = true;
  const before = original.fields;
  const values = { ...before, ...draft?.fields };
  const formatRow = document.createElement('label');
  formatRow.className = 'zj-form-field';
  const format = document.createElement('select');
  format.name = 'format';
  format.className = 'zj-form-select';
  format.append(new Option('未指定', ''), new Option('线上', 'online'), new Option('线下', 'offline'));
  format.value = values.format ?? '';
  formatRow.append('形式', format);
  form.append(formatRow);
  const platform = field(form, 'platform', '平台', values.platform ?? '');
  const url = field(form, 'entryUrl', '会议入口', values.entryUrl ?? '');
  url.placeholder = '本场入会链接（HTTPS）';
  const review = checkField('已核对，启用这个入口', 'verifyEntry');
  review.input.checked = Boolean(draft?.fields?.entryUrl);
  form.append(review.row);
  const location = field(form, 'location', '地点', values.location ?? '');
  const prep = field(form, 'preparation', '准备事项', values.preparation ?? '', true);
  const syncFormat = () => {
    const offline = format.value === 'offline';
    url.parentElement!.hidden = offline;
    review.row.hidden = offline || original.entryStatus !== 'review' || url.value.trim() !== before.entryUrl;
  };
  format.addEventListener('change', syncFormat);
  url.addEventListener('input', syncFormat);
  syncFormat();

  const mail = document.createElement('details');
  mail.className = 'zj-invitation-message';
  mail.open = Boolean(draft?.message);
  const paste = document.createElement('summary');
  paste.textContent = '粘贴原文';
  mail.append(paste);
  const subject = field(mail, 'subject', '主题（可选）', draft?.message?.subject);
  const sender = field(mail, 'sender', '发件人（可选）', draft?.message?.sender);
  const sent = field(mail, 'sentAt', '发送时间（可选）', draft?.message?.sentAt);
  sent.placeholder = '2027-03-12T10:00+08:00';
  const text = field(mail, 'text', '完整正文', draft?.message?.text, true);
  const storage = options.mode === 'sites' ? '当前私有站点' : '当前浏览器';
  const consent = checkField(`已核对完整正文，同意将这封信保存在${storage}`, 'confirmMessage');
  consent.input.checked = Boolean(draft?.message);
  mail.append(consent.row);
  form.append(mail);
  const issue = document.createElement('div');
  issue.className = 'zj-form-error';
  issue.setAttribute('role', 'alert');
  issue.tabIndex = -1;
  const fail = (message: string) => {
    issue.textContent = message;
    issue.focus();
  };
  mail.addEventListener('input', event => {
    if (event.target !== consent.input) consent.input.checked = false;
  });
  // Convert rich clipboard data offline. Only the reviewed plain text and
  // any missing link targets survive paste, never the clipboard markup.
  text.addEventListener('paste', event => {
    if (!(event instanceof ClipboardEvent)) return;
    const html = event.clipboardData?.getData('text/html');
    if (!html) return;
    event.preventDefault();
    const result = normalizeInvitationMessage('paste', {
      complete: true, html, text: event.clipboardData?.getData('text/plain'),
    }, 'manual');
    if (!result.ok) return fail(result.message);
    const body = result.message.text;
    const links = result.message.links.filter(link => !body.includes(link.href));
    text.setRangeText([body, ...links.map(link => `${link.label}  ${link.href}`)].join('\n'),
      text.selectionStart ?? 0, text.selectionEnd ?? 0, 'end');
    consent.input.checked = false;
  });

  const actions = document.createElement('div');
  actions.className = 'zj-dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'zj-btn';
  cancel.textContent = '取消';
  cancel.addEventListener('click', onCancel);
  const accept = document.createElement('button');
  accept.type = 'submit';
  accept.className = 'zj-btn zj-btn-primary';
  accept.textContent = options.submitLabel;
  actions.append(cancel, accept);
  form.append(issue, actions);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields: InvitationFieldsPatch = {};
    if (format.value !== (before.format ?? '')) {
      fields.format = format.value === 'online' ? 'online' : format.value === 'offline' ? 'offline' : null;
    }
    for (const input of [platform, url, location, prep]) {
      const name = input.name as Exclude<keyof InvitationFields, 'format'>;
      const value = input === url && format.value === 'offline' ? '' : input.value.trim();
      if (value !== (before[name] ?? '') || (input === url && !review.row.hidden && review.input.checked)) {
        fields[name] = value || null;
      }
    }
    const input: InvitationInput = { eventId: draft?.eventId ?? newId('invitation') };
    if (Object.keys(fields).length) input.fields = fields;
    if (subject.value || sender.value || sent.value || text.value || consent.input.checked) {
      mail.open = true;
      if (!consent.input.checked) return fail('请核对完整正文并确认保存位置。');
      input.message = {
        complete: true, text: text.value,
        ...(subject.value.trim() && { subject: subject.value }),
        ...(sender.value.trim() && { sender: sender.value }),
        ...(sent.value.trim() && { sentAt: sent.value.trim() }),
      };
    }
    if (!input.fields && !input.message) return onAccept();
    const error = validateInvitationInput(input);
    if (error) return fail(error);
    onAccept(input);
  });
  return form;
}
