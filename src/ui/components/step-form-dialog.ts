import { newId, projectDeadline } from '../../domain/index.ts';
import type { InvitationInput } from '../../data/contract.ts';
import {
  buildDeadlineFromInputs,
  deadlineToStepTime,
  formatStepInlineText,
  formatStepTitle,
  getJobDisplayName,
  getLatestStep,
  getLocalTimeZone,
  inferNextInterviewRound,
  isEditableStepKind,
  splitStepTimeForInput,
} from '../format.ts';
import { createIcon } from '../icons.ts';
import { handleFocusTrapTab } from '../focus.ts';
import type { PrefillStep } from '../prefill.ts';
import type { AddStepInput, JobCardData, JobStep } from '../types.ts';
import { createStepInvitation, type StepInvitationOptions } from './step-invitation.ts';
import { checkField } from './invitation-editor.ts';

export interface StepWithdrawPayload {
  jobId: string;
  expectedVersion: number;
  nodeId: string;
}

export interface CreateStepFormDialogOptions {
  invitations?: StepInvitationOptions;
  onRemoveLatestStep?: (
    payload: StepWithdrawPayload,
  ) => Promise<boolean> | boolean;
}

export interface StepFormSubmitPayload {
  mode: 'create' | 'edit';
  jobId: string;
  expectedVersion: number;
  /** 新增时生成，编辑时取自原节点，整次编辑保持不变。 */
  nodeId: string;
  step: AddStepInput;
  preserveStatus?: boolean;
  invitation?: InvitationInput;
  keepEntry?: boolean;
}

export interface StepFormDialogHandle {
  dialog: HTMLDialogElement;
  openCreate: (
    job: JobCardData,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  openCreatePrefilled: (
    job: JobCardData,
    prefill: PrefillStep,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  openEdit: (
    job: JobCardData,
    targetStep: JobStep,
    trigger?: HTMLElement | null,
    fallbackFocus?: (() => HTMLElement | null) | null,
  ) => void;
  setSubmitting: (submitting: boolean) => void;
  showError: (message: string) => void;
  close: () => void;
  destroy: () => void;
}

const PRESET_ROUNDS = ['一面', '二面', '三面', '四面', '五面', '终面'];

export function createStepFormDialog(
  onSubmit: (payload: StepFormSubmitPayload) => Promise<boolean> | boolean,
  dialogOptions?: CreateStepFormDialogOptions,
): StepFormDialogHandle {
  const dialog = document.createElement('dialog');
  dialog.className = 'zj-dialog zj-dialog-step';
  dialog.setAttribute('aria-label', '进展环节表单');

  const form = document.createElement('form');
  form.noValidate = true;

  const heading = document.createElement('div');
  heading.className = 'zj-dialog-heading';
  const titleEl = document.createElement('h2');
  titleEl.textContent = '登记下一步';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'zj-icon-btn';
  closeBtn.setAttribute('aria-label', '关闭弹窗');
  closeBtn.append(createIcon('x'));
  heading.append(titleEl, closeBtn);

  const contextBanner = document.createElement('div');
  contextBanner.className = 'zj-step-context-banner';
  contextBanner.hidden = true;

  const makeField = (
    labelText: string,
    control: HTMLElement,
    accessibleName = labelText,
  ): HTMLLabelElement => {
    const label = document.createElement('label');
    label.className = 'zj-form-field';
    const span = document.createElement('span');
    span.textContent = labelText;
    if (accessibleName !== labelText) control.setAttribute('aria-label', accessibleName);
    label.append(span, control);
    return label;
  };

  const kindSelect = document.createElement('select');
  kindSelect.className = 'zj-form-select';
  kindSelect.name = 'kind';
  for (const [val, label] of [
    ['interview', '面试'],
    ['applied', '已投递'],
    ['assessment', '笔试 / 测评'],
    ['oc', 'OC（口头录用）'],
    ['written_offer', '书面 Offer'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    kindSelect.append(opt);
  }
  kindSelect.required = true;
  const kindField = makeField('环节', kindSelect, '环节类型');

  const roundSelect = document.createElement('select');
  roundSelect.className = 'zj-form-select';
  roundSelect.name = 'roundPreset';
  for (const r of PRESET_ROUNDS) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = r;
    roundSelect.append(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = '自定义轮次名称…';
  roundSelect.append(customOpt);
  roundSelect.required = true;
  const roundField = makeField('轮次', roundSelect, '面试轮次');
  const { input: sameRound, row: sameRoundField } = checkField('同轮加试', 'sameRound');

  const customRoundInput = document.createElement('input');
  customRoundInput.className = 'zj-form-input';
  customRoundInput.type = 'text';
  customRoundInput.placeholder = '例如：HR 面 / 交叉面';
  customRoundInput.autocomplete = 'off';
  customRoundInput.required = true;
  const customRoundField = makeField('自定义轮次', customRoundInput);

  const interviewStatusSelect = document.createElement('select');
  interviewStatusSelect.className = 'zj-form-select';
  interviewStatusSelect.name = 'interviewStatus';
  for (const [val, label] of [
    ['pending', '待面试'],
    ['completed', '已面'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    interviewStatusSelect.append(opt);
  }
  const inferred = document.createElement('option');
  inferred.value = 'inferred';
  inferred.textContent = '已通过';
  inferred.disabled = true;
  interviewStatusSelect.append(inferred);
  const interviewStatusField = makeField('状态', interviewStatusSelect, '面试状态');

  const assessmentStatusSelect = document.createElement('select');
  assessmentStatusSelect.className = 'zj-form-select';
  for (const [val, label] of [
    ['false', '待完成'],
    ['true', '已完成'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    assessmentStatusSelect.append(opt);
  }
  const assessmentStatusField = makeField('状态', assessmentStatusSelect, '完成状态');

  const dateInput = document.createElement('input');
  dateInput.className = 'zj-form-input';
  dateInput.type = 'date';
  dateInput.name = 'date';

  const clockInput = document.createElement('input');
  clockInput.className = 'zj-form-input';
  clockInput.type = 'time';
  clockInput.name = 'clock';

  const timeGroup = document.createElement('div');
  timeGroup.className = 'zj-time-inputs';
  const dateField = makeField('日期', dateInput, '日期（可选）');
  const clockField = makeField('时间', clockInput, '时间（可选）');
  timeGroup.append(dateField, clockField);

  const zoneInput = document.createElement('input');
  zoneInput.className = 'zj-form-input';
  zoneInput.name = 'timeZone';
  zoneInput.placeholder = '例如 Asia/Shanghai';
  zoneInput.autocomplete = 'off';
  zoneInput.spellcheck = false;
  zoneInput.required = true;
  const zoneField = makeField('时区', zoneInput, '时区（IANA）');
  const timePreview = document.createElement('div');
  timePreview.className = 'zj-local-time-preview';
  timePreview.setAttribute('role', 'status');

  const timeClearRow = document.createElement('div');
  timeClearRow.className = 'zj-time-helper-row';
  const clearTimeBtn = document.createElement('button');
  clearTimeBtn.type = 'button';
  clearTimeBtn.className = 'zj-text-btn';
  clearTimeBtn.textContent = '清空时间';
  clearTimeBtn.addEventListener('click', () => {
    dateInput.value = '';
    clockInput.value = '';
    syncVisibility();
  });
  timeClearRow.append(clearTimeBtn);

  const errorEl = document.createElement('p');
  errorEl.className = 'zj-form-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'zj-dialog-actions';
  const withdrawBtn = document.createElement('button');
  withdrawBtn.type = 'button';
  withdrawBtn.className = 'zj-btn zj-btn-danger-ghost zj-dialog-withdraw-btn';
  withdrawBtn.dataset.action = 'withdraw-step';
  withdrawBtn.textContent = '撤回末步';
  withdrawBtn.hidden = true;
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'zj-btn';
  cancelBtn.textContent = '取消';
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'zj-btn zj-btn-primary';
  submitBtn.textContent = '登记';
  actions.append(withdrawBtn, cancelBtn, submitBtn);
  const invitation = dialogOptions?.invitations
    ? createStepInvitation(dialogOptions.invitations, dialog, form, msg => showError(msg))
    : null;

  form.append(
    heading,
    contextBanner,
    kindField,
    roundField,
    customRoundField,
    sameRoundField,
    interviewStatusField,
    assessmentStatusField,
    timeGroup,
    zoneField,
    timePreview,
    timeClearRow,
    ...(invitation ? [invitation.section] : []),
    errorEl,
    actions,
  );
  dialog.append(form);

  let mode: 'create' | 'edit' = 'create';
  let boundJobId = '';
  let boundExpectedVersion = 1;
  let boundNodeId = '';
  let boundIsLatest = false;
  let boundEditable = true;
  let boundStepPrimary = '';
  let lastTrigger: HTMLElement | null = null;
  let lastFallbackFocus: (() => HTMLElement | null) | null = null;
  let submitting = false;
  let hasTimeError = false;
  let originalStatus = '';

  const readTime = () => buildDeadlineFromInputs(dateInput.value, clockInput.value, zoneInput.value.trim());

  const updateTimePreview = (): void => {
    if (hasTimeError) showError('');
    timePreview.hidden = true;
    timePreview.textContent = '';
    if (zoneField.hidden || !dateInput.value) return;
    const parsed = readTime();
    if (!parsed.ok) {
      timePreview.textContent = parsed.error;
    } else if (parsed.value?.precision === 'datetime') {
      const zone = getLocalTimeZone();
      if (zone === parsed.value.timeZone) return;
      const local = zone && projectDeadline(parsed.value, zone);
      timePreview.textContent = local
        ? `本地时间 ${local.date} ${local.time}（${zone}）`
        : '无法识别浏览器时区，请按来源时间核对。';
    }
    timePreview.hidden = !timePreview.textContent;
  };

  const syncVisibility = (): void => {
    const kind = kindSelect.value;
    const isInterview = kind === 'interview';
    const isAssessment = kind === 'assessment';
    const editableForm = mode === 'create' || boundEditable;
    const hasTime =
      editableForm &&
      (kind === 'interview' || kind === 'assessment' || kind === 'written_offer');

    kindField.hidden = mode === 'edit';
    roundField.hidden = !editableForm || !isInterview;
    sameRoundField.hidden = roundField.hidden;
    customRoundField.hidden =
      !editableForm || !isInterview || roundSelect.value !== '__custom__';
    // Creation uses single atomic log-step (always starts pending / incomplete);
    // status correction is an explicit edit/update-step operation.
    interviewStatusField.hidden = mode !== 'edit' || !boundEditable || !isInterview;
    assessmentStatusField.hidden = mode !== 'edit' || !boundEditable || !isAssessment;
    timeGroup.hidden = !hasTime;
    zoneField.hidden = !hasTime || !clockInput.value;
    updateTimePreview();
    timeClearRow.hidden = !hasTime;
    if (invitation) {
      const parsed = readTime();
      invitation.sync(isInterview && editableForm, parsed.ok ? parsed.value : undefined);
    }
    submitBtn.hidden = !editableForm;
    withdrawBtn.hidden =
      mode !== 'edit' || !boundIsLatest || !dialogOptions?.onRemoveLatestStep;
    cancelBtn.textContent = editableForm ? '取消' : '关闭';
  };

  const setSubmitting = (
    busy: boolean,
    activeAction: 'submit' | 'withdraw' = 'submit',
  ): void => {
    submitting = busy;
    if (invitation) invitation.section.inert = busy;
    if (busy && (document.activeElement === submitBtn || document.activeElement === withdrawBtn)) {
      dialog.focus({ preventScroll: true });
    }
    submitBtn.disabled = busy;
    withdrawBtn.disabled = busy;
    cancelBtn.disabled = busy;
    closeBtn.disabled = busy;
    if (!busy && dialog.open && document.activeElement === dialog) {
      cancelBtn.focus({ preventScroll: true });
    }
    submitBtn.textContent =
      busy && activeAction === 'submit'
        ? '保存中…'
        : mode === 'create'
          ? '登记'
          : '保存修改';
    withdrawBtn.textContent =
      busy && activeAction === 'withdraw'
        ? '撤回中…'
        : boundStepPrimary
          ? `撤回末步（${boundStepPrimary}）`
          : '撤回末步';
  };

  const showError = (msg: string, timeError = false): void => {
    hasTimeError = timeError;
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  };

  const close = (): void => {
    invitation?.reset();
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

  kindSelect.addEventListener('change', syncVisibility);
  dialog.addEventListener('keydown', event => handleFocusTrapTab(dialog, event));
  roundSelect.addEventListener('change', syncVisibility);
  for (const input of [dateInput, clockInput, zoneInput]) {
    input.addEventListener('input', syncVisibility);
  }
  closeBtn.addEventListener('click', () => !submitting && close());
  cancelBtn.addEventListener('click', () => !submitting && close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && !submitting) close();
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!submitting && !invitation?.back()) close();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitting || !boundJobId) return;
    showError('');

    const kind = kindSelect.value as AddStepInput['kind'];
    let timeVal;
    if (kind === 'interview' || kind === 'assessment' || kind === 'written_offer') {
      const parsedTime = readTime();
      if (!parsedTime.ok) {
        timePreview.hidden = true;
        showError(parsedTime.error, true);
        if (dateInput.value && clockInput.value) zoneInput.focus();
        else dateInput.focus();
        return;
      }
      timeVal = deadlineToStepTime(parsedTime.value);
    }

    let step: AddStepInput;
    if (kind === 'applied') {
      step = { kind: 'applied' };
    } else if (kind === 'oc') {
      step = { kind: 'oc' };
    } else if (kind === 'written_offer') {
      step = { kind: 'written_offer', deadline: timeVal };
    } else if (kind === 'assessment') {
      step = {
        kind: 'assessment',
        completed: mode === 'edit' ? assessmentStatusSelect.value === 'true' : false,
        deadline: timeVal,
      };
    } else {
      const roundLabel =
        roundSelect.value === '__custom__'
          ? customRoundInput.value.trim()
          : roundSelect.value;
      if (!roundLabel) {
        showError('请填写面试轮次名称。');
        customRoundInput.focus();
        return;
      }
      step = {
        kind: 'interview',
        roundLabel,
        status: mode === 'edit' && interviewStatusSelect.value !== 'pending' ? 'completed' : 'pending',
        sameRound: sameRound.checked,
        scheduledAt: timeVal,
      };
    }

    if (invitation && !invitation.canSubmit()) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit({
        mode,
        jobId: boundJobId,
        expectedVersion: boundExpectedVersion,
        nodeId: boundNodeId,
        step,
        preserveStatus: mode === 'edit' && kind === 'interview' && interviewStatusSelect.value === originalStatus,
        ...invitation?.readDraft(),
      });
      if (ok) close();
      else setSubmitting(false);
    } catch {
      showError('未确认是否保存，请刷新查看。');
      setSubmitting(false);
    }
  });

  withdrawBtn.addEventListener('click', async () => {
    if (submitting || !boundJobId || !boundIsLatest || !dialogOptions?.onRemoveLatestStep) {
      return;
    }
    showError('');
    setSubmitting(true, 'withdraw');
    try {
      const ok = await dialogOptions.onRemoveLatestStep({
        jobId: boundJobId,
        expectedVersion: boundExpectedVersion,
        nodeId: boundNodeId,
      });
      if (ok) close();
      else setSubmitting(false);
    } catch {
      showError('未确认是否撤回，请刷新查看。');
      setSubmitting(false);
    }
  });

  const selectRound = (round: string) => {
    const preset = PRESET_ROUNDS.includes(round);
    roundSelect.value = preset ? round : '__custom__';
    customRoundInput.value = preset ? '' : round;
  };

  return {
    dialog,
    openCreate(job, trigger, fallbackFocus) {
      mode = 'create';
      boundJobId = job.id;
      boundExpectedVersion = job.version;
      boundNodeId = newId('node');
      boundIsLatest = false;
      boundEditable = true;
      boundStepPrimary = '';
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      kindSelect.value = 'interview';
      invitation?.reset(job.id);
      sameRound.checked = false;
      selectRound(inferNextInterviewRound(job.steps));
      zoneInput.value = getLocalTimeZone() ?? '';
      interviewStatusSelect.value = 'pending';
      titleEl.textContent = `其他进展 · ${getJobDisplayName(job)}`;
      contextBanner.hidden = true;
      showError('');
      syncVisibility();
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      kindSelect.focus({ preventScroll: true });
    },
    openCreatePrefilled(job, prefill, trigger, fallbackFocus) {
      mode = 'create';
      boundJobId = job.id;
      boundExpectedVersion = job.version;
      boundNodeId = newId('node');
      boundIsLatest = false;
      boundEditable = true;
      boundStepPrimary = '';
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      kindSelect.value = prefill.kind;
      invitation?.reset(job.id);
      sameRound.checked = prefill.sameRound === true;
      selectRound(prefill.roundLabel ?? inferNextInterviewRound(job.steps));
      zoneInput.value = prefill.timeZone ?? getLocalTimeZone() ?? '';
      if (prefill.date) dateInput.value = prefill.date;
      if (prefill.time) clockInput.value = prefill.time;
      interviewStatusSelect.value = 'pending';
      const target = [job.company, job.position].filter(Boolean).join(' · ') || getJobDisplayName(job);
      titleEl.textContent = `核对进展 · ${target}`;
      contextBanner.textContent = prefill.time && !prefill.timeZone
        ? '链接未注明时区。请核对下方默认的设备时区，必要时修改后再登记。'
        : '请核对进展与时间，再确认登记。';
      contextBanner.hidden = false;
      showError('');
      syncVisibility();
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      kindSelect.focus({ preventScroll: true });
    },
    openEdit(job, targetStep, trigger, fallbackFocus) {
      mode = 'edit';
      boundJobId = job.id;
      boundExpectedVersion = job.version;
      boundNodeId = targetStep.id;
      const latest = getLatestStep(job);
      boundIsLatest = Boolean(latest && latest.id === targetStep.id);
      boundEditable = isEditableStepKind(targetStep.kind);
      boundStepPrimary = formatStepTitle(targetStep).primary;
      lastTrigger = trigger ?? null;
      lastFallbackFocus = fallbackFocus ?? null;
      form.reset();
      kindSelect.value = targetStep.kind;
      invitation?.reset(job.id, targetStep);
      withdrawBtn.textContent = `撤回末步（${boundStepPrimary}）`;
      titleEl.textContent = boundEditable
        ? `更正环节 · ${getJobDisplayName(job)}`
        : `末节点操作 · ${getJobDisplayName(job)}`;
      contextBanner.textContent = boundEditable
        ? formatStepInlineText(targetStep)
        : `末节点 · ${formatStepInlineText(targetStep)}`;
      contextBanner.hidden = false;

      const time = targetStep.kind === 'interview' ? targetStep.scheduledAt
        : targetStep.kind === 'assessment' || targetStep.kind === 'written_offer' ? targetStep.deadline
        : undefined;
      const parts = splitStepTimeForInput(time);
      dateInput.value = parts.date;
      clockInput.value = parts.clock;
      zoneInput.value = parts.clock ? time?.timeZone ?? '' : getLocalTimeZone() ?? '';
      if (parts.clock && !time?.timeZone) {
        contextBanner.textContent += ' 原记录未注明时区，请核对后填写。';
      }
      if (targetStep.kind === 'interview') {
        selectRound(targetStep.roundLabel);
        sameRound.checked = Boolean(targetStep.sameRound);
        inferred.hidden = !targetStep.passedBy;
        interviewStatusSelect.value = targetStep.passedBy ? inferred.value : targetStep.status;
        originalStatus = interviewStatusSelect.value;
      } else if (targetStep.kind === 'assessment') {
        assessmentStatusSelect.value = String(targetStep.completed);
      }

      showError('');
      syncVisibility();
      setSubmitting(false);
      if (!dialog.open) dialog.showModal();
      closeBtn.focus({ preventScroll: true });
    },
    setSubmitting,
    showError,
    close,
    destroy() {
      invitation?.reset();
      dialog.remove();
    },
  };
}
