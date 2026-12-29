import { newId, type CreateJobInput } from '../../domain/index.ts';
import {
  formatStepInlineText,
  getStepTimeDisplay,
  getResultLabel,
  isEditableStepKind,
  formatJdForDisplay,
  formatUrlDisplay,
  getJobDisplayName,
  sanitizeHttpUrl,
} from '../format.ts';
import { createIcon } from '../icons.ts';
import type { CreateJobPrefill } from '../prefill.ts';
import { handleFocusTrapTab } from '../focus.ts';
import { createStepInvitationButton } from './invitation-button.ts';
import type { JobBoardCallbacks, JobCardData, JobDetailsDraft } from '../types.ts';

export type JobFormSubmitPayload =
  | {
      mode: 'create';
      /** Stable client-generated jobId bound at openCreate so retries stay idempotent */
      jobId: string;
      input: CreateJobInput;
    }
  | {
      mode: 'edit';
      /** Bound from the job snapshot when openEdit was opened */
      jobId: string;
      expectedVersion: number;
      draft: JobDetailsDraft;
    };

export interface JobFormDialogHandle {
  dialog: HTMLDialogElement;
  openCreate: (
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  openCreatePrefilled: (
    prefill: CreateJobPrefill,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
    onCreated?: (jobId: string) => void,
  ) => void;
  openEdit: (
    job: JobCardData,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  setSubmitting: (submitting: boolean) => void;
  showError: (message: string) => void;
  close: () => void;
  destroy: () => void;
}

export function createJobFormDialog(
  onSubmit: (payload: JobFormSubmitPayload) => Promise<boolean> | boolean,
): JobFormDialogHandle {
  const dialog = document.createElement('dialog');
  dialog.className = 'zj-dialog zj-dialog-form';
  dialog.setAttribute('aria-label', '岗位资料表单');

  const form = document.createElement('form');
  form.noValidate = true;

  const heading = document.createElement('div');
  heading.className = 'zj-dialog-heading';
  const titleEl = document.createElement('h2');
  titleEl.textContent = '添加岗位';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'zj-icon-btn';
  closeBtn.setAttribute('aria-label', '关闭表单');
  closeBtn.append(createIcon('x'));
  heading.append(titleEl, closeBtn);

  const hint = document.createElement('p');
  hint.className = 'zj-dialog-hint';
  hint.textContent = '填写招聘链接，或公司和职位。';

  const makeField = (
    labelText: string,
    inputEl: HTMLInputElement | HTMLTextAreaElement,
  ): HTMLLabelElement => {
    const label = document.createElement('label');
    label.className = 'zj-form-field';
    const span = document.createElement('span');
    span.textContent = labelText.split('（')[0]!;
    if (span.textContent !== labelText) inputEl.setAttribute('aria-label', labelText);
    label.append(span, inputEl);
    return label;
  };

  const urlInput = document.createElement('input');
  urlInput.className = 'zj-form-input';
  urlInput.name = 'url';
  urlInput.type = 'url';
  urlInput.placeholder = 'https://...';
  urlInput.autocomplete = 'off';

  const companyInput = document.createElement('input');
  companyInput.className = 'zj-form-input';
  companyInput.name = 'company';
  companyInput.type = 'text';
  companyInput.autocomplete = 'off';

  const positionInput = document.createElement('input');
  positionInput.className = 'zj-form-input';
  positionInput.name = 'position';
  positionInput.type = 'text';
  positionInput.autocomplete = 'off';

  const locationInput = document.createElement('input');
  locationInput.className = 'zj-form-input';
  locationInput.name = 'location';
  locationInput.type = 'text';
  locationInput.autocomplete = 'off';

  const salaryInput = document.createElement('input');
  salaryInput.className = 'zj-form-input';
  salaryInput.name = 'salary';
  salaryInput.type = 'text';
  salaryInput.placeholder = '300 元/天或 25k×15';
  salaryInput.autocomplete = 'off';

  const jdInput = document.createElement('textarea');
  jdInput.className = 'zj-form-textarea';
  jdInput.name = 'jd';
  jdInput.rows = 5;
  jdInput.placeholder = '粘贴岗位要求';

  const locationField = makeField('地点（可选）', locationInput);
  const salaryField = makeField('薪资（可选）', salaryInput);
  const jdField = makeField('岗位描述 JD（可选）', jdInput);

  const errorEl = document.createElement('p');
  errorEl.className = 'zj-form-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'zj-dialog-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'zj-btn';
  cancelBtn.textContent = '取消';
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'zj-btn zj-btn-primary';
  submitBtn.textContent = '保存';
  actions.append(cancelBtn, submitBtn);

  form.append(
    heading,
    hint,
    makeField('招聘链接（http / https）', urlInput),
    makeField('公司', companyInput),
    makeField('职位', positionInput),
    locationField,
    salaryField,
    jdField,
    errorEl,
    actions,
  );
  dialog.append(form);

  let mode: 'create' | 'edit' = 'create';
  let boundJobId = '';
  let boundExpectedVersion = 1;
  let lastTrigger: HTMLElement | null = null;
  let lastFallbackFocus: (() => HTMLElement | null) | null = null;
  let submitting = false;
  let afterCreate: ((jobId: string) => void) | undefined;

  const syncModeFields = (): void => {
    const isEdit = mode === 'edit';
    hint.hidden = isEdit;
    locationField.hidden = false;
    salaryField.hidden = false;
    jdField.hidden = false;
  };

  const setSubmitting = (busy: boolean): void => {
    submitting = busy;
    if (busy && document.activeElement === submitBtn) dialog.focus({ preventScroll: true });
    submitBtn.disabled = busy;
    cancelBtn.disabled = busy;
    closeBtn.disabled = busy;
    if (!busy && dialog.open && document.activeElement === dialog) {
      cancelBtn.focus({ preventScroll: true });
    }
    submitBtn.textContent = busy ? '保存中…' : mode === 'create' ? '添加' : '保存';
  };

  const showError = (msg: string): void => {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  };

  const close = (): void => {
    afterCreate = undefined;
    if (dialog.open) dialog.close();
    setSubmitting(false);
    const target =
      lastTrigger && lastTrigger.isConnected
        ? lastTrigger
        : lastFallbackFocus?.() ?? null;
    target?.focus({ preventScroll: true });
    lastTrigger = null;
    lastFallbackFocus = null;
  };

  const onBackdrop = (e: MouseEvent): void => {
    if (e.target === dialog && !submitting) close();
  };

  const onCancel = (e: Event): void => {
    e.preventDefault();
    if (!submitting) close();
  };

  const handleSubmit = async (e: SubmitEvent): Promise<void> => {
    e.preventDefault();
    if (submitting) return;
    showError('');

    const rawUrl = urlInput.value.trim();
    let normalizedUrl: string | undefined;
    if (rawUrl) {
      const safe = sanitizeHttpUrl(rawUrl);
      if (!safe) {
        showError('招聘链接仅允许 http:// 或 https:// 开头的有效网址。');
        urlInput.focus();
        return;
      }
      normalizedUrl = safe;
    }

    const company = companyInput.value.trim();
    const position = positionInput.value.trim();
    const location = locationInput.value.trim();
    const salary = salaryInput.value.trim();
    const jobDescription = jdInput.value.trim() ? jdInput.value : '';

    if (!normalizedUrl && !(company && position)) {
      showError('请填写有效的招聘链接，或同时填写公司和职位名。');
      if (!company) {
        companyInput.focus();
      } else if (!position) {
        positionInput.focus();
      } else {
        urlInput.focus();
      }
      return;
    }

    setSubmitting(true);
    try {
      const payload: JobFormSubmitPayload =
        mode === 'create'
          ? {
              mode: 'create',
              jobId: boundJobId,
              input: {
                ...(normalizedUrl ? { postingUrl: normalizedUrl } : {}),
                ...(company ? { company } : {}),
                ...(position ? { position } : {}),
                ...(location ? { location } : {}),
                ...(salary ? { salary } : {}),
                ...(jobDescription ? { jobDescription } : {}),
              },
            }
          : {
              mode: 'edit',
              jobId: boundJobId,
              expectedVersion: boundExpectedVersion,
              draft: {
                url: normalizedUrl ?? '',
                company,
                position,
                location,
                salary,
                jd: jobDescription,
              },
            };
      const ok = await onSubmit(payload);
      if (ok) {
        const continueWithStep = afterCreate;
        close();
        continueWithStep?.(payload.jobId);
      } else {
        setSubmitting(false);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : '保存时出现异常，请重试。');
      setSubmitting(false);
    }
  };

  closeBtn.addEventListener('click', () => !submitting && close());
  cancelBtn.addEventListener('click', () => !submitting && close());
  dialog.addEventListener('click', onBackdrop);
  dialog.addEventListener('cancel', onCancel);
  form.addEventListener('submit', (e) => {
    void handleSubmit(e);
  });

  return {
    dialog,
    openCreate(trigger, fallbackFocus) {
      mode = 'create';
      boundJobId = newId('job');
      boundExpectedVersion = 1;
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      hint.hidden = false;
      titleEl.textContent = '添加岗位';
      syncModeFields();
      showError('');
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      urlInput.focus({ preventScroll: true });
    },
    openCreatePrefilled(prefill, trigger, fallbackFocus, onCreated) {
      afterCreate = onCreated;
      mode = 'create';
      boundJobId = newId('job');
      boundExpectedVersion = 1;
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      hint.hidden = false;
      titleEl.textContent = '核对岗位资料';
      syncModeFields();
      urlInput.value = prefill.url ?? '';
      companyInput.value = prefill.company ?? '';
      positionInput.value = prefill.position ?? '';
      locationInput.value = prefill.location ?? '';
      salaryInput.value = prefill.salary ?? '';
      jdInput.value = prefill.jd ?? '';
      showError('');
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      (prefill.url ? urlInput : companyInput).focus({ preventScroll: true });
    },
    openEdit(job, trigger, fallbackFocus) {
      mode = 'edit';
      boundJobId = job.id;
      boundExpectedVersion = job.version;
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      hint.hidden = true;
      titleEl.textContent = `编辑资料 · ${getJobDisplayName(job)}`;
      syncModeFields();
      urlInput.value = job.url ?? '';
      companyInput.value = job.company;
      positionInput.value = job.position;
      locationInput.value = job.location ?? '';
      salaryInput.value = job.salary ?? '';
      jdInput.value = job.jd ?? '';
      showError('');
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      companyInput.focus({ preventScroll: true });
    },
    setSubmitting,
    showError,
    close,
    destroy() {
      dialog.removeEventListener('click', onBackdrop);
      dialog.removeEventListener('cancel', onCancel);
      dialog.remove();
    },
  };
}

export interface JobDetailDialogHandle {
  update: (job: JobCardData, message?: string, undo?: () => void) => void;
  findAction: (action: string) => HTMLElement | null;
  dialog: HTMLDialogElement;
  open: (
    job: JobCardData,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  close: () => void;
  destroy: () => void;
}

export function createJobDetailDialog(callbacks?: JobBoardCallbacks): JobDetailDialogHandle {
  const dialog = document.createElement('dialog');
  dialog.className = 'zj-dialog zj-dialog-detail';
  dialog.setAttribute('aria-label', '岗位详情');

  const heading = document.createElement('div');
  heading.className = 'zj-dialog-heading';
  const titleEl = document.createElement('h2');
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'zj-icon-btn';
  closeBtn.setAttribute('aria-label', '关闭详情');
  closeBtn.append(createIcon('x'));
  heading.append(titleEl, closeBtn);

  const body = document.createElement('div');
  body.className = 'zj-detail-body';

  const actions = document.createElement('div');
  actions.className = 'zj-dialog-actions';
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = 'zj-btn zj-btn-primary';
  doneBtn.textContent = '关闭';
  actions.append(doneBtn);

  dialog.append(heading, body, actions);

  let lastTrigger: HTMLElement | null = null;
  let lastFallbackFocus: (() => HTMLElement | null) | null = null;
  const close = (): void => {
    if (dialog.open) dialog.close();
    const target =
      lastTrigger && lastTrigger.isConnected
        ? lastTrigger
        : lastFallbackFocus?.() ?? null;
    target?.focus({ preventScroll: true });
    lastTrigger = null;
    lastFallbackFocus = null;
  };

  const makeDetailRow = (label: string, valueEl: HTMLElement): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'zj-detail-row';
    const dt = document.createElement('div');
    dt.className = 'zj-detail-label';
    dt.textContent = label;
    row.append(dt, valueEl);
    return row;
  };

  closeBtn.addEventListener('click', close);
  doneBtn.addEventListener('click', close);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  dialog.addEventListener('keydown', (event) => handleFocusTrapTab(dialog, event));
  const findAction = (action: string): HTMLElement | null =>
    dialog.open ? dialog.querySelector(`[data-detail-action="${CSS.escape(action)}"]`) : null;

  const button = (action: string, label: string, run: () => void) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'zj-btn';
    btn.dataset.detailAction = action;
    btn.textContent = label;
    btn.addEventListener('click', run);
    return btn;
  };

  const render = (job: JobCardData, message?: string, undo?: () => void): void => {
    dialog.dataset.jobId = job.id;
    titleEl.textContent = getJobDisplayName(job);
    body.replaceChildren();

    const metaGrid = document.createElement('div');
    metaGrid.className = 'zj-detail-meta-grid';

    if (job.company.trim()) {
      const p = document.createElement('div');
      p.className = 'zj-detail-value';
      p.textContent = job.company.trim();
      metaGrid.append(makeDetailRow('公司', p));
    }
    if (job.position.trim()) {
      const p = document.createElement('div');
      p.className = 'zj-detail-value';
      p.textContent = job.position.trim();
      metaGrid.append(makeDetailRow('职位', p));
    }
    const safeUrl = sanitizeHttpUrl(job.url);
    if (safeUrl) {
      const a = document.createElement('a');
      a.className = 'zj-inline-link';
      a.href = safeUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.append(
        document.createTextNode(formatUrlDisplay(safeUrl)),
        createIcon('arrow-up-right'),
      );
      metaGrid.append(makeDetailRow('招聘链接', a));
    }
    if (job.location?.trim()) {
      const p = document.createElement('div');
      p.className = 'zj-detail-value';
      p.textContent = job.location.trim();
      metaGrid.append(makeDetailRow('地点', p));
    }
    if (job.salary?.trim()) {
      const p = document.createElement('div');
      p.className = 'zj-detail-value';
      p.textContent = job.salary.trim();
      metaGrid.append(makeDetailRow('薪资', p));
    }
    if (metaGrid.children.length > 0) {
      body.append(metaGrid);
    }

    const history = document.createElement('div');
    history.className = 'zj-detail-history';
    for (const step of job.steps) {
      const label = [formatStepInlineText(step), getStepTimeDisplay(step)?.text].filter(Boolean).join(' · ');
      const editable = isEditableStepKind(step.kind);
      const canWithdraw = step === job.steps.at(-1) && callbacks?.onRemoveLatestStep;
      if ((editable || canWithdraw) && callbacks?.onRequestEditStep) {
        const edit = button(
          `edit-${step.id}`,
          `${label} · ${editable ? '编辑' : '操作'}`,
          () => callbacks.onRequestEditStep?.(job, step),
        );
        const invitation = createStepInvitationButton(job, step, callbacks);
        if (invitation) {
          const row = document.createElement('div');
          row.className = 'zj-history-invitation';
          row.append(edit, invitation);
          history.append(row);
        } else {
          history.append(edit);
        }
      } else {
        const row = document.createElement('span');
        row.textContent = label;
        history.append(row);
      }
    }
    if (!job.steps.length) history.textContent = '尚未登记进展';
    body.append(makeDetailRow('进展历史', history));
    const controls = document.createElement('div');
    controls.className = 'zj-detail-controls';
    if (callbacks?.onRequestEditDetails) {
      controls.append(button('profile', '编辑资料', () => callbacks.onRequestEditDetails?.(job)));
    }
    if (!job.result && callbacks?.onRequestAddStep) {
      controls.append(button('add', '登记进展', () => callbacks.onRequestAddStep?.(job)));
    }
    if (callbacks?.onSetResult) {
      for (const result of ['rejected', 'declined', null] as const) {
        if (result === job.result) continue;
        controls.append(button(result ?? 'restore', result ? getResultLabel(result) : '恢复跟进',
          () => callbacks.onSetResult?.(job, result)));
      }
    }
    body.append(makeDetailRow(job.result ? getResultLabel(job.result) : '跟进中', controls));
    if (job.jd?.trim()) {
      const pre = document.createElement('div');
      pre.className = 'zj-detail-jd';
      pre.textContent = formatJdForDisplay(job.jd.trim());
      const jdRow = makeDetailRow('岗位描述 JD', pre);
      jdRow.classList.add('is-jd');
      body.append(jdRow);
    }

    actions.replaceChildren();
    if (message) {
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      status.textContent = message;
      actions.append(status);
    }
    if (undo) actions.append(button('undo', '撤销', undo));
    actions.append(doneBtn);
  };

  return {
    dialog,
    findAction,
    update(job, message, undo) {
      if (!dialog.open || dialog.dataset.jobId !== job.id) return;
      const active = document.activeElement as HTMLElement | null;
      const action = active?.dataset.detailAction;
      render(job, message, undo);
      if (action) (findAction(action) ?? findAction('undo') ?? doneBtn).focus({ preventScroll: true });
    },
    open(job, trigger, fallbackFocus) {
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      render(job);
      body.scrollTop = 0;
      if (!dialog.open) dialog.showModal();
      closeBtn.focus({ preventScroll: true });
    },
    close,
    destroy() {
      dialog.remove();
    },
  };
}
