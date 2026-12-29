import type {
  InvitationCommand, InvitationDetail, InvitationMessage, JobBoardStore,
} from '../../data/contract.ts';
import { handleFocusTrapTab } from '../focus.ts';
import { getInvitationEntry } from '../../domain/invitation-entry.ts';
import { formatStepInlineText, getDisplayTime, getJobDisplayName } from '../format.ts';
import { createIcon } from '../icons.ts';
import type { JobCardData, JobStep } from '../types.ts';
import { createInvitationEditor } from './invitation-editor.ts';

type Interview = Extract<JobStep, { kind: 'interview' }>;
type SaveResult = { ok: boolean; errorMessage?: string };

interface InvitationDialogOptions {
  store: JobBoardStore;
  submit: (command: InvitationCommand, label: string) => Promise<SaveResult>;
  refresh: () => Promise<boolean>;
}

function button(text: string, action: string, run: () => void) {
  const el = document.createElement('button');
  el.className = 'zj-btn';
  el.type = 'button';
  el.dataset.action = action;
  el.textContent = text;
  el.addEventListener('click', run);
  return el;
}

function line(text: string, className = '') {
  const row = document.createElement('div');
  row.className = className;
  row.textContent = text;
  return row;
}

function createSummary(job: JobCardData, step: Interview) {
  const summary = line('', 'zj-invitation-summary');
  const name = [job.company, job.position].filter(Boolean).join(' · ') || getJobDisplayName(job);
  summary.append(
    line(name, 'zj-invitation-job'),
    line([formatStepInlineText(step), step.sameRound && '同轮加试', job.result && '已结束'].filter(Boolean).join(' · ')),
  );
  if (step.scheduledAt) {
    const { date, time, note } = getDisplayTime(step.scheduledAt);
    const pending = !job.result && step.status === 'pending';
    summary.append(line([date, time].filter(Boolean).join(' '), pending ? 'zj-invitation-time' : ''));
    if (note) summary.append(line(note, 'zj-time-note'));
  }
  return summary;
}

function createMessage(message: InvitationMessage, latest: boolean, remove?: () => void) {
  const section = document.createElement('details');
  section.className = 'zj-invitation-message';
  section.open = latest;
  const title = document.createElement('summary');
  const manual = message.source === 'manual';
  title.textContent = message.subject || (manual ? '手工补充' : '邀请原文');
  section.append(title);
  const headers = [message.subject, message.sender, message.sentAt].filter(Boolean);
  const meta = [manual && '手工补充', message.sender, message.sentAt].filter(Boolean);
  if (meta.length) section.append(line(meta.join(' · '), 'zj-time-note'));

  // Render all supplied text literally. The original link map is read-only too.
  const links = message.links.filter(link => !message.text.includes(link.href))
    .map(link => `${link.label}  ${link.href}`);
  const text = [message.text, ...links].join('\n');
  const body = line(text, 'zj-invitation-text');
  const status = line('', 'zj-time-note');
  status.setAttribute('role', 'status');
  const copy = button('复制原文', 'copy-message', async () => {
    try {
      await navigator.clipboard.writeText([...headers, text].join('\n'));
      status.textContent = '已复制';
    } catch {
      status.textContent = '复制失败，请选中文字手动复制。';
    }
  });
  const actions = line('', 'zj-invitation-actions');
  actions.append(copy);
  if (remove) actions.append(button('删除这封', 'delete-message', remove));
  section.append(body, actions, status);
  return section;
}

export function createInvitationDialog({ store, submit, refresh }: InvitationDialogOptions) {
  const dialog = document.createElement('dialog');
  dialog.className = 'zj-dialog zj-invitation-dialog';
  dialog.setAttribute('aria-label', '面试邀请');
  const head = line('', 'zj-dialog-heading');
  const title = document.createElement('h2');
  title.textContent = '面试邀请';
  const body = line('', 'zj-invitation-body');
  let request = 0;
  let busy = false;
  let restore: (() => void) | undefined;
  let cancelEdit: (() => void) | undefined;

  const close = () => {
    if (busy) return;
    request++;
    cancelEdit = undefined;
    body.replaceChildren();
    if (dialog.open) dialog.close();
    restore?.();
    restore = undefined;
  };
  const dismiss = button('', 'close-invitation', close);
  dismiss.className = 'zj-icon-btn';
  dismiss.setAttribute('aria-label', '关闭邀请');
  dismiss.append(createIcon('x'));
  head.append(title, dismiss);
  dialog.append(head, body);
  dialog.addEventListener('keydown', event => handleFocusTrapTab(dialog, event));
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (cancelEdit) cancelEdit();
    else close();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) close();
  });

  function notice(message: string, retry?: () => void) {
    const status = line(message);
    status.setAttribute('role', 'status');
    body.replaceChildren(status);
    if (retry) body.append(button('重试', 'retry-invitation', retry));
    dismiss.focus({ preventScroll: true });
  }

  async function load(job: JobCardData, step: Interview) {
    const id = ++request;
    notice('正在读取邀请…');
    const retry = () => void load(job, step);
    try {
      const result = await store.getInvitation?.(job.id, step.id);
      if (id !== request) return;
      if (!result?.ok) return notice('读取邀请失败，请重试。', retry);
      const detail = result.value;
      if (detail && (detail.jobId !== job.id || detail.nodeId !== step.id)) {
        return notice('场次不符，请重试。', retry);
      }
      // The list may have gone stale on another device. Recheck the version
      // after the private read before offering the current meeting link.
      const current = await store.getJob(job.id);
      if (id !== request) return;
      if (!current.ok) return notice('无法核对面试状态，请重试。', retry);
      if (!detail || current.value?.id !== job.id || current.value.version !== job.version) {
        notice('邀请或面试已变更，请关闭后重新核对。');
        void refresh();
        return;
      }
      showDetail(job, step, detail, getInvitationEntry(current.value, detail));
    } catch {
      if (id === request) notice('读取邀请失败，请重试。', retry);
    }
  }

  function showDetail(job: JobCardData, step: Interview, detail: InvitationDetail, meeting: ReturnType<typeof getInvitationEntry>) {
    const { fields, messages } = detail;
    const summary = createSummary(job, step);
    if (fields.format || fields.platform) {
      const format = fields.format === 'offline' ? '线下' : fields.format === 'online' ? '线上' : '';
      summary.append(line([format, fields.platform].filter(Boolean).join(' · ')));
    }
    if (fields.location) summary.append(line(fields.location, 'zj-invitation-location'));
    if (!job.result && step.status === 'pending' && fields.format !== 'offline') {
      if (detail.entryStatus === 'review') {
        summary.append(line('会议入口待核对', 'zj-invitation-review'));
      } else if (meeting) {
        const entry = line('', 'zj-invitation-actions');
        const join = button('进入面试', 'join-interview', () => {
          window.open(meeting.url, '_blank', 'noopener,noreferrer');
        });
        join.classList.add('zj-btn-primary');
        join.append(createIcon('arrow-up-right'));
        entry.append(join, line(meeting.host, 'zj-time-note'));
        summary.append(entry);
      }
    }
    body.replaceChildren(summary);
    if (fields.preparation) body.append(line(fields.preparation, 'zj-invitation-prep'));

    const target = { jobId: job.id, nodeId: step.id, expectedVersion: job.version };
    const save = async (command: InvitationCommand, label: string) => {
      if (busy) return;
      busy = true;
      cancelEdit = undefined;
      notice('正在保存…');
      const result = await submit(command, label);
      busy = false;
      if (result.ok) close();
      else notice(result.errorMessage || '保存失败，请关闭后核对。');
    };
    if (!job.result && step.status === 'pending' && store.submitInvitation) {
      const edit = button('更正邀请', 'edit-invitation', () => {
        cancelEdit = () => {
          cancelEdit = undefined;
          showDetail(job, step, detail, meeting);
          body.querySelector<HTMLElement>('[data-action="edit-invitation"]')?.focus();
        };
        const editor = createInvitationEditor({
          mode: store.mode, original: detail, onCancel: cancelEdit, submitLabel: '保存邀请',
          onAccept: input => input
            ? void save({ kind: 'save-invitation', ...target, invitation: input }, '已更新邀请')
            : cancelEdit?.(),
        });
        body.replaceChildren(createSummary(job, step), editor);
        body.scrollTop = 0;
        editor.querySelector('select')?.focus({ preventScroll: true });
      });
      body.append(edit);
    }
    const remove = (message?: InvitationMessage) => {
      if (busy || !window.confirm(message
        ? '只删除这封原文的看板副本？已确认的资料、面试和邮箱原件均保留。'
        : '删除整场邀请的会议入口、地点、准备事项和全部原文副本？面试和邮箱原件均保留。')) return;
      void save(message
        ? { ...target, kind: 'delete-message', eventId: message.eventId }
        : { ...target, kind: 'clear-invitation' }, message ? '已删除这封原文' : '已删除整场邀请');
    };
    for (const [index, message] of messages.entries()) {
      body.append(createMessage(message, index === 0, store.submitInvitation ? () => remove(message) : undefined));
    }
    if (store.submitInvitation) {
      const clear = button('删除整场邀请', 'clear-invitation', () => void remove());
      clear.classList.add('zj-btn-danger-ghost');
      body.append(clear);
    }
    body.scrollTop = 0;
  }

  return {
    dialog,
    open(job: JobCardData, step: Interview, restoreFocus: () => void) {
      restore = restoreFocus;
      if (!dialog.open) dialog.showModal();
      void load(job, step);
    },
    destroy() {
      request++;
      cancelEdit = undefined;
      restore = undefined;
      body.replaceChildren();
      dialog.remove();
    },
  };
}
