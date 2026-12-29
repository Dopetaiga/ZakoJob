import type { InvitationInput, JobBoardStore } from '../../data/contract.ts';
import { sameInterviewTime } from '../../domain/invitation-entry.ts';
import { stepTimeToDeadline } from '../format.ts';
import type { JobStep } from '../types.ts';
import type { createInvitationIndex } from '../workspace/invitations.ts';
import { checkField, createInvitationEditor, type InvitationDraftSource } from './invitation-editor.ts';

export interface StepInvitationOptions {
  store: JobBoardStore;
  index: ReturnType<typeof createInvitationIndex>;
}

/** The editor is a sibling view in the same dialog. Only the parent form
 * submits, using its original job version and node ID. */
export function createStepInvitation(
  options: StepInvitationOptions,
  dialog: HTMLDialogElement,
  form: HTMLFormElement,
  showError: (message: string) => void,
) {
  const { store, index } = options;
  const section = document.createElement('div');
  section.className = 'zj-step-invitation';
  const keep = checkField('保留当前会议入口', 'keepEntry');
  const supplement = document.createElement('button');
  supplement.type = 'button';
  supplement.className = 'zj-btn';
  supplement.dataset.action = 'supplement-invitation';
  supplement.textContent = '补充邀请';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'zj-btn';
  retry.textContent = '重试读取入口状态';
  section.append(keep.row, supplement, retry);

  let draft: InvitationInput | undefined;
  let original: InvitationDraftSource | undefined;
  let target: Extract<JobStep, { kind: 'interview' }> | undefined;
  let jobId = '';
  let editor: HTMLElement | undefined;
  let changedTime = false;
  let request = 0;

  const status = () => target ? index.getStatus(jobId, target.id) : null;
  const update = () => {
    const state = status();
    const entryChanged = draft?.fields?.entryUrl !== undefined || draft?.fields?.format === 'offline';
    keep.row.hidden = !changedTime || state !== 'active' || entryChanged;
    if (keep.row.hidden) keep.input.checked = false;
    retry.hidden = state !== 'unknown';
    supplement.hidden = !retry.hidden;
    supplement.textContent = draft ? '补充邀请 · 有草稿' : '补充邀请';
  };
  const exit = () => {
    request++;
    editor?.remove();
    editor = undefined;
    form.hidden = false;
    supplement.disabled = false;
    retry.disabled = false;
  };
  const back = () => {
    exit();
    update();
    supplement.focus();
  };

  retry.addEventListener('click', async () => {
    const id = ++request;
    retry.disabled = true;
    const ok = await index.read();
    if (request !== id) return;
    retry.disabled = false;
    showError(ok ? '' : '无法核对会议入口，请重试。');
    update();
    (ok ? supplement : retry).focus();
  });

  supplement.addEventListener('click', async () => {
    const id = ++request;
    showError('');
    if (!original && target && status() !== null) {
      supplement.disabled = true;
      const result = await store.getInvitation?.(jobId, target.id).catch(() => null);
      if (request !== id) return;
      supplement.disabled = false;
      if (!result?.ok || !result.value || result.value.jobId !== jobId || result.value.nodeId !== target.id) {
        showError('无法读取这场邀请，请重新打开「补充邀请」或刷新核对。');
        supplement.focus();
        return;
      }
      const { fields, entryStatus } = result.value;
      original = { fields, entryStatus };
    }
    const title = document.createElement('h2');
    title.textContent = '补充邀请';
    editor = document.createElement('div');
    editor.className = 'zj-invitation-draft';
    const fields = createInvitationEditor({
      mode: store.mode, original: original ?? { fields: {}, entryStatus: 'none' }, draft,
      submitLabel: '返回进展', onCancel: back,
      onAccept: input => {
        draft = input;
        back();
      },
    });
    editor.append(title, fields);
    form.hidden = true;
    dialog.append(editor);
    dialog.scrollTop = 0;
    fields.querySelector('select')?.focus({ preventScroll: true });
  });

  return {
    section,
    reset(id = '', step?: JobStep) {
      exit();
      draft = original = undefined;
      jobId = id;
      target = step?.kind === 'interview' ? step : undefined;
      keep.input.checked = false;
      changedTime = false;
    },
    back() {
      if (!editor) return false;
      back();
      return true;
    },
    sync(interview: boolean, time: ReturnType<typeof stepTimeToDeadline>) {
      section.hidden = !interview;
      if (!interview && (supplement.disabled || retry.disabled)) exit();
      changedTime = !!target && !sameInterviewTime(stepTimeToDeadline(target.scheduledAt), time);
      update();
    },
    canSubmit() {
      if (section.hidden) return true;
      if (changedTime && status() === 'unknown') {
        showError('无法核对会议入口，请重试后再改期。');
        update();
        retry.focus();
        return false;
      }
      return !editor && !supplement.disabled;
    },
    readDraft() {
      return section.hidden ? {} : {
        ...(draft && { invitation: draft }),
        ...(!keep.row.hidden && keep.input.checked && { keepEntry: true }),
      };
    },
  };
}
