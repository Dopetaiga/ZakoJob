import { matchJob, newId, type Job } from '../../domain/index.ts';
import {
  type CommandOutcome,
  type InvitationCommand,
  type JobBoardStore,
  type JobCommand,
} from '../../data/contract.ts';
import { createAgendaSection } from '../components/agenda-section.ts';
import { createAgentConnectionPanel } from '../components/agent-connection-guide.ts';
import { createDesktopJobBoard } from '../components/desktop-job-card.ts';
import { createFeedbackBanner } from '../components/feedback-banner.ts';
import { createInvitationDialog } from '../components/invitation-dialog.ts';
import { createInvitationIndex, invitationFocusReturn } from './invitations.ts';
import {
  createJobDetailDialog,
  createJobFormDialog,
} from '../components/job-form-dialog.ts';
import { createMobileJobBoard } from '../components/mobile-job-card.ts';
import {
  createBackupPanel,
  createSettingsDialog,
} from '../components/settings-about.ts';
import {
  createCalendarView,
  createScheduleTimelineView,
  createScheduleViewState,
  type ScheduleViewState,
} from '../components/schedule-views.ts';
import { createStepFormDialog } from '../components/step-form-dialog.ts';
import {
  JOB_CATEGORY_OPTIONS,
  countJobsByCategory,
  filterJobsByCategory,
  formatStepInlineText,
  matchesJobCategory,
  getJobDisplayName,
  getResultLabel,
  normalizeCompanyGroupKey,
} from '../format.ts';
import {
  captureCardFocus,
  captureFocusKey,
  getActiveFocusElement,
  handleFocusTrapTab,
  restoreCardFocus,
  restoreFocusKey,
} from '../focus.ts';
import { createIcon } from '../icons.ts';
import {
  consumePrefillFromLocation,
  parsePrefillHash,
  type CreateJobPrefill,
  type PrefillPayload,
} from '../prefill.ts';
import {
  addStepInputToLogPayload,
  addStepInputToUpdatePayload,
  classifyCommandOutcome,
  domainJobToCardData,
  formatActionFailureMessage,
  formatCommandSaveSuccess,
  formatImportOutcomeMessage,
  formatReadFailureMessage,
} from '../store-bridge.ts';
import type {
  JobBoardCallbacks,
  JobCardData,
  JobCategoryFilter,
  MobileHistoryMode,
} from '../types.ts';
import {
  captureBoardScrollY,
  createScheduleNavBar,
  createScheduleNavigationState,
  createScheduleViewSwitcher,
  type ScheduleViewId,
  locateJobAndStep,
  restoreBoardScrollY,
  type LocateTimerRef,
  type SchedulePageId,
} from './schedule-navigation.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface JobBoardAppOptions {
  container: HTMLElement;
  store: JobBoardStore;
  initialMobileHistoryMode?: MobileHistoryMode;
  /** Optional override for responsive device detection (useful in tests) */
  forceDevice?: 'mobile' | 'desktop';
  /** Optional fixed "today" date for calendar & timeline (used in isolated demos/tests) */
  scheduleToday?: Date;
  /** Demos keep local grouping separate from the personal board. */
  groupPreferenceKey?: string;
}

export interface JobBoardAppHandle {
  refresh: () => Promise<void>;
  getJobs: () => readonly JobCardData[];
  getMobileHistoryMode: () => MobileHistoryMode;
  setMobileHistoryMode: (mode: MobileHistoryMode) => void;
  getActivePage: () => SchedulePageId;
  getScheduleView: () => ScheduleViewId;
  setActivePage: (page: SchedulePageId, view?: ScheduleViewId) => void;
  destroy: () => void;
}

const GROUP_BY_COMPANY_STORAGE_KEY = 'zakojob.ui.groupByCompany';

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
    return null;
  } catch {
    return null;
  }
}

function readGroupByCompanyPreference(key: string): boolean {
  try {
    return getSafeLocalStorage()?.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeGroupByCompanyPreference(key: string, enabled: boolean): void {
  try {
    getSafeLocalStorage()?.setItem(key, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota/security errors in restricted environments.
  }
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createJobBoardApp(
  options: JobBoardAppOptions,
): JobBoardAppHandle {
  const { container, store } = options;
  const invitations = createInvitationIndex(store);
  const initialHash = typeof window === 'undefined' ? '' : window.location?.hash ?? '';
  let pendingPrefill = parsePrefillHash(initialHash);
  if (!pendingPrefill) consumePrefillFromLocation();
  let prefillDeferred = false;
  let jobs: JobCardData[] = [];
  let mobileHistoryMode: MobileHistoryMode =
    options.initialMobileHistoryMode ?? 'timeline';
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  let loading = true;
  let activeRefresh: Promise<boolean> | null = null;
  const pendingJobIds = new Set<string>();
  const scheduleState: ScheduleViewState = createScheduleViewState(
    options.scheduleToday,
  );
  const navState = createScheduleNavigationState();
  const locateTimerRef: LocateTimerRef = { timer: null };
  let pendingLocateTarget: { jobId: string; stepId: string } | null = null;
  let activeCategoryFilter: JobCategoryFilter = 'active';
  let returnFilter: JobCategoryFilter | null = null;
  const groupPreferenceKey = options.groupPreferenceKey ?? GROUP_BY_COMPANY_STORAGE_KEY;
  let groupByCompany = readGroupByCompanyPreference(groupPreferenceKey);
  const expandedCompanyKeys = new Set<string>();

  const ensureCompanyGroupExpandedForJob = (
    job: JobCardData | undefined,
  ): boolean => {
    if (!groupByCompany || !job) return false;
    const key = normalizeCompanyGroupKey(job.company);
    if (!key || expandedCompanyKeys.has(key)) return false;
    expandedCompanyKeys.add(key);
    return true;
  };

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)')
      : null;

  const wideMediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1200px)')
      : null;

  const getActiveDevice = (): 'mobile' | 'desktop' => {
    if (options.forceDevice) return options.forceDevice;
    return mediaQuery?.matches ? 'mobile' : 'desktop';
  };

  const hasInlineCalendar = (activeDevice: 'mobile' | 'desktop'): boolean => {
    if (activeDevice !== 'desktop') return false;
    return wideMediaQuery ? wideMediaQuery.matches : true;
  };

  const shell = document.createElement('div');
  shell.className = 'zj-ui-scope zj-app-shell';

  // Topbar
  const topbar = document.createElement('header');
  topbar.className = 'zj-app-topbar';

  const brandWrap = document.createElement('div');
  brandWrap.className = 'zj-app-brand-wrap';
  const avatar = document.createElement('img');
  avatar.className = 'zj-app-avatar';
  avatar.src = './icons/job-192.png';
  avatar.alt = '';
  const brand = document.createElement('span');
  brand.className = 'zj-app-brand';
  brand.textContent = '扎口Job';
  brandWrap.append(avatar, brand);

  const topActions = document.createElement('div');
  topActions.className = 'zj-app-top-actions';

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'zj-icon-btn';
  refreshBtn.dataset.action = 'refresh-board';
  refreshBtn.setAttribute('aria-label', '刷新看板');
  refreshBtn.append(createIcon('rotate-ccw'));

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'zj-icon-btn';
  settingsBtn.dataset.action = 'open-settings';
  settingsBtn.setAttribute('aria-label', '设置');
  settingsBtn.append(createIcon('settings-2'));

  topActions.append(refreshBtn, settingsBtn);
  let boardAddJobBtn: HTMLButtonElement | null = null;
  const findAddJobButton = () => boardAddJobBtn?.isConnected ? boardAddJobBtn : settingsBtn;

  const main = document.createElement('main');
  main.className = 'zj-app-main';

  const feedbackBanner = createFeedbackBanner({
    onRefresh: () => {
      void refresh();
    },
  });

  const modulesContainer = document.createElement('div');
  modulesContainer.className = 'zj-app-modules';

  const workspaceHost = document.createElement('div');
  workspaceHost.className = 'zj-app-workspace';

  const navBar = createScheduleNavBar({
    activePage: navState.activePage,
    onSelectPage: (page) => switchPage(page),
  });

  topbar.append(brandWrap, navBar.element, topActions);
  main.append(feedbackBanner.element, workspaceHost);

  const saveResult = (job: JobCardData, result: JobCardData['result'], undoing = false) =>
    runJobCommand(
      result === null
        ? { kind: 'clear-outcome', jobId: job.id, expectedVersion: job.version }
        : {
            kind: 'record-outcome', jobId: job.id, expectedVersion: job.version,
            status: result === 'rejected' ? 'closedByEmployer' : 'declinedByUser',
          },
      undoing ? '已撤销结果变更' : `${getJobDisplayName(job)} · ${result === null ? '已恢复跟进' : getResultLabel(result)}`,
      undoing ? undefined : job,
    );

  const handleCommandOutcome = (
    outcome: CommandOutcome,
    successActionLabel: string,
    previousResultJob?: JobCardData,
  ): { ok: boolean; errorMessage?: string } => {
    const kind = classifyCommandOutcome(outcome);
    if (kind === 'confirmed' && outcome.status === 'confirmed') {
      const updatedCard = domainJobToCardData(outcome.job);
      const exists = jobs.some((j) => j.id === updatedCard.id);
      jobs = exists
        ? jobs.map((j) => (j.id === updatedCard.id ? updatedCard : j))
        : [updatedCard, ...jobs];
      if (!exists) {
        if (!matchesJobCategory(updatedCard, activeCategoryFilter)) {
          activeCategoryFilter = 'all';
        }
        ensureCompanyGroupExpandedForJob(updatedCard);
      }
      const undo = previousResultJob && previousResultJob.result !== updatedCard.result
        ? () => { void saveResult(updatedCard, previousResultJob.result, true); }
        : undefined;
      feedbackBanner.setState({
        tone: 'saved',
        message: formatCommandSaveSuccess(store.mode, successActionLabel),
        undo,
      });
      detailDialog.update(updatedCard, successActionLabel, undo);
      renderModules();
      if (undo && !detailDialog.dialog.open && !modulesContainer.querySelector(`article[data-job-id="${CSS.escape(updatedCard.id)}"]`)) {
        feedbackBanner.element.querySelector<HTMLButtonElement>('[data-action="undo-result"]')?.focus({ preventScroll: true });
      }
      return { ok: true };
    }
    if (kind === 'unconfirmed') {
      const msg = '未确认是否保存，请刷新查看';
      feedbackBanner.setState({
        tone: 'unknown',
        message: msg,
        allowRefresh: true,
        sticky: true,
      });
      return { ok: false, errorMessage: msg };
    }
    if (outcome.status === 'rejected' || outcome.status === 'failed') {
      const msg = outcome.status === 'failed' ? outcome.message : formatActionFailureMessage(outcome.failure);
      if (kind === 'conflict') {
        feedbackBanner.setState({
          tone: 'conflict',
          message: msg,
          allowRefresh: true,
          sticky: true,
        });
      } else {
        feedbackBanner.setState({
          tone: 'failed',
          message: msg,
          allowRefresh: false,
          sticky: true,
        });
      }
      return { ok: false, errorMessage: msg };
    }
    return { ok: false, errorMessage: '保存失败，请重试。' };
  };

  const setJobBusyAttributes = (jobId: string, busy: boolean): void => {
    modulesContainer
      .querySelectorAll<HTMLElement>(
        `[data-job-id="${CSS.escape(jobId)}"] .zj-card-action-btn, [data-job-id="${CSS.escape(jobId)}"] [data-action="toggle-star"]`,
      )
      .forEach((btn) => {
        if (busy) {
          btn.setAttribute('aria-busy', 'true');
        } else {
          btn.removeAttribute('aria-busy');
        }
      });
  };

  const runJobCommand = async (
    command: JobCommand | InvitationCommand,
    successLabel: string,
    previousResultJob?: JobCardData,
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const targetJobId = command.kind !== 'create-job' ? command.jobId : null;
    if (targetJobId) {
      if (pendingJobIds.has(targetJobId)) {
        return { ok: false, errorMessage: '该岗位正在保存中，请稍候。' };
      }
      pendingJobIds.add(targetJobId);
      setJobBusyAttributes(targetJobId, true);
    }
    feedbackBanner.setState({ tone: 'saving', message: '正在保存…' });
    try {
      const privateWrite = command.kind === 'save-invitation' || command.kind === 'clear-invitation' ||
        command.kind === 'delete-message';
      const outcome = privateWrite
        ? await store.submitInvitation?.(command)
        : await store.submitJobCommand(command);
      if (!outcome) return { ok: false, errorMessage: '当前版本不支持修改邀请。' };
      let indexRead = true;
      if (outcome.status === 'confirmed') {
        if (activeRefresh) await activeRefresh;
        if (command.kind === 'clear-invitation') invitations.forget(command.jobId, command.nodeId);
        if (command.kind === 'remove-latest-step') invitations.forget(command.jobId, command.expectedLastNodeId);
        if (privateWrite || (command.kind === 'log-step' && command.invitation) ||
          (command.kind === 'update-step' && command.payload.targetKind === 'interview')) {
          indexRead = await invitations.read();
        }
      }
      const result = handleCommandOutcome(outcome, successLabel, previousResultJob);
      if (!indexRead) reportInvitationReadFailure();
      if (classifyCommandOutcome(outcome) === 'conflict') await refresh();
      if (!result.ok && targetJobId) {
        const job = jobs.find((item) => item.id === targetJobId);
        if (job) detailDialog.update(job, result.errorMessage);
      }
      return result;
    } catch {
      const msg = '未确认是否保存，请刷新查看';
      feedbackBanner.setState({
        tone: 'unknown',
        message: msg,
        allowRefresh: true,
        sticky: true,
      });
      const job = jobs.find((item) => item.id === targetJobId);
      if (job) detailDialog.update(job, msg);
      return { ok: false, errorMessage: msg };
    } finally {
      if (targetJobId) {
        pendingJobIds.delete(targetJobId);
        setJobBusyAttributes(targetJobId, false);
      }
    }
  };

  const jobFormDialog = createJobFormDialog(async (payload) => {
    const command: JobCommand =
      payload.mode === 'create'
        ? {
            kind: 'create-job',
            jobId: payload.jobId,
            input: payload.input,
          }
        : {
            kind: 'update-profile',
            jobId: payload.jobId,
            expectedVersion: payload.expectedVersion,
            patch: {
              postingUrl: payload.draft.url ?? '',
              company: payload.draft.company,
              position: payload.draft.position,
              location: payload.draft.location ?? '',
              salary: payload.draft.salary ?? '',
              jobDescription: payload.draft.jd ?? '',
            },
          };

    const result = await runJobCommand(
      command,
      payload.mode === 'create' ? '已添加岗位' : '已更新岗位资料',
    );
    if (!result.ok && result.errorMessage) {
      jobFormDialog.showError(result.errorMessage);
    }
    return result.ok;
  });

  const withdrawStep = async (jobId: string, nodeId: string, expectedVersion: number) => {
    const status = invitations.getStatus(jobId, nodeId);
    if (status === 'unknown' && !(await invitations.read())) {
      reportInvitationReadFailure();
      return { ok: false, errorMessage: '无法核对关联邀请，请重试。' };
    }
    const linked = invitations.hasInvitation(jobId, nodeId);
    if (linked && !window.confirm('撤回末步会同时删除该场邀请资料和全部原文副本，邮箱原件保留。确认撤回？')) {
      return { ok: false, errorMessage: '' };
    }
    return runJobCommand({
      kind: 'remove-latest-step', jobId, expectedVersion, expectedLastNodeId: nodeId,
      ...(linked ? { confirmInvitationDeletion: true } : {}),
    }, '已撤回末步');
  };

  const stepFormDialog = createStepFormDialog(async (payload) => {
    if (payload.mode === 'create') {
      const result = await runJobCommand(
        {
          kind: 'log-step',
          jobId: payload.jobId,
          expectedVersion: payload.expectedVersion,
          nodeId: payload.nodeId,
          step: addStepInputToLogPayload(payload.step),
          ...(payload.invitation && { invitation: payload.invitation }),
        },
        '已登记新进展',
      );
      if (!result.ok && result.errorMessage) {
        stepFormDialog.showError(result.errorMessage);
      }
      return result.ok;
    }

    const updatePayload = addStepInputToUpdatePayload(payload.step, payload.preserveStatus);
    if (!updatePayload) {
      stepFormDialog.showError('该环节类型不支持编辑。');
      return false;
    }

    const result = await runJobCommand(
      {
        kind: 'update-step',
        jobId: payload.jobId,
        expectedVersion: payload.expectedVersion,
        nodeId: payload.nodeId,
        payload: updatePayload,
        ...(payload.invitation && { invitation: payload.invitation }),
        ...(payload.keepEntry && { keepEntry: true }),
      },
      '已更正历史环节',
    );
    if (!result.ok && result.errorMessage) {
      stepFormDialog.showError(result.errorMessage);
    }
    return result.ok;
  },
  {
    invitations: store.getInvitation && store.listInvitationStates && store.submitInvitation
      ? { store, index: invitations } : undefined,
    async onRemoveLatestStep(payload) {
      const result = await withdrawStep(payload.jobId, payload.nodeId, payload.expectedVersion);
      if (!result.ok && result.errorMessage) {
        stepFormDialog.showError(result.errorMessage);
      }
      return result.ok;
    },
  });

  const findCardFocusFallback = (
    jobId: string,
    preferredAction: string,
    stepId?: string,
  ): HTMLElement | null => {
    const card = modulesContainer.querySelector<HTMLElement>(
      `[data-job-id="${CSS.escape(jobId)}"]`,
    );
    if (!card) {
      return boardAddJobBtn?.isConnected ? boardAddJobBtn : settingsBtn;
    }
    if (stepId) {
      const stepBtn = card.querySelector<HTMLElement>(
        `[data-step-id="${CSS.escape(stepId)}"] [data-action="edit-step"]`,
      );
      if (stepBtn) return stepBtn;
    }
    const preferred = card.querySelector<HTMLElement>(
      `[data-action="${CSS.escape(preferredAction)}"]`,
    );
    if (preferred) return preferred;
    return (
      card.querySelector<HTMLElement>('[data-action="open-more-menu"]') ??
      card.querySelector<HTMLElement>('.zj-card-action-btn') ??
      card.querySelector<HTMLElement>('button')
    );
  };

  const chooser = document.createElement('dialog');
  chooser.className = 'zj-dialog zj-prefill-chooser';
  chooser.setAttribute('aria-label', '选择登记进展的岗位');
  chooser.addEventListener('keydown', (event) => handleFocusTrapTab(chooser, event));
  chooser.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (chooser.getAttribute('aria-busy') !== 'true') {
      chooser.close();
      findAddJobButton()?.focus();
    }
  });

  const openPrefilledForm = (prefill: PrefillPayload, records: readonly Job[]): void => {
    const trigger = findAddJobButton();
    if (prefill.mode === 'create-job') {
      jobFormDialog.openCreatePrefilled(prefill, trigger, findAddJobButton);
      return;
    }

    const match = matchJob(records, {
      jobId: prefill.jobId, postingUrl: prefill.url,
      company: prefill.company, position: prefill.position,
    });
    const showStep = (target: JobCardData) => {
      const fallback = () => findCardFocusFallback(target.id, 'open-more-menu');
      stepFormDialog.openCreatePrefilled(target, prefill.step, fallback(), fallback);
    };
    if (match.kind === 'matched') return showStep(domainJobToCardData(match.candidates[0]!));

    const previous = match.kind === 'ended' && match.candidates.length === 1
      ? match.candidates[0]?.profile : undefined;
    const createFallback: CreateJobPrefill = {
      mode: 'create-job',
      url: prefill.url ?? previous?.postingUrl,
      company: prefill.company ?? previous?.company,
      position: prefill.position ?? previous?.position,
    };
    const createJob = () => jobFormDialog.openCreatePrefilled(createFallback, trigger, findAddJobButton, (id) => {
      const created = jobs.find((job) => job.id === id);
      if (created) showStep(created);
    });
    if (!jobs.length && !prefill.jobId) return createJob();

    const heading = document.createElement('h2');
    const titles = {
      ended: '匹配的申请已结束',
      ambiguous: match.candidates.length > 1 ? '匹配到多个岗位，请选择' : '岗位信息不完整，请核对',
      conflict: prefill.jobId && !match.candidates.length ? '未找到指定岗位，请选择' : '岗位信息不一致，请核对',
      none: '未找到匹配岗位，请选择',
    };
    heading.textContent = titles[match.kind];
    chooser.replaceChildren(heading);
    if (match.kind === 'conflict') {
      const hint = document.createElement('div');
      hint.className = 'zj-step-context-banner';
      hint.textContent = ['链接中的岗位', prefill.company, prefill.position, prefill.url, prefill.jobId]
        .filter(Boolean).join(' · ');
      chooser.append(hint);
    }
    const addChoice = (label: string, run: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zj-btn';
      btn.textContent = label;
      btn.addEventListener('click', run);
      chooser.append(btn);
      return btn;
    };
    const restoreAndReview = async (job: JobCardData) => {
      chooser.setAttribute('aria-busy', 'true');
      chooser.querySelectorAll('button').forEach(button => { button.disabled = true; });
      const saved = await saveResult(job, null);
      // 已发出的读取可能早于恢复提交，等它结束后再发起新读取。
      if (activeRefresh) await activeRefresh;
      chooser.removeAttribute('aria-busy');
      if (!chooser.open || !chooser.isConnected) return;
      chooser.close();
      // 恢复未获确认时只保留待核对的进展，由用户刷新查看，不能重发恢复操作。
      pendingPrefill = { ...prefill, jobId: job.id };
      if (!saved.ok) return;
      await refresh();
    };
    const choices = match.candidates.length ? match.candidates.map(domainJobToCardData) : jobs;
    for (const job of choices) {
      const label = [job.company, job.position, job.location, job.url, job.id].filter(Boolean).join(' · ');
      const button = job.result
        ? addChoice(`恢复跟进 · ${label} · ${getResultLabel(job.result)}`, () => void restoreAndReview(job))
        : addChoice(label, () => {
          chooser.close();
          showStep(job);
        });
      button.dataset.targetJobId = job.id;
    }
    addChoice('新建岗位并继续登记', () => {
      chooser.close();
      createJob();
    });
    const onlyEnded = choices.length > 0 && choices.every(job => job.result !== null);
    const dismiss = addChoice(onlyEnded ? '忽略' : '取消', () => {
      chooser.close();
      findAddJobButton()?.focus();
    });
    // 打开时按回车不应直接恢复第一份申请。
    if (choices[0]?.result) dismiss.autofocus = true;
    chooser.showModal();
  };

  const callbacks: JobBoardCallbacks = {
    hasInvitation: invitations.hasInvitation,
    onOpenInvitation(jobId, stepId, trigger) {
      const job = jobs.find(item => item.id === jobId);
      const step = job?.steps.find(item => item.id === stepId);
      if (!job || step?.kind !== 'interview' || pendingJobIds.has(jobId)) return;
      const back = invitationFocusReturn(trigger, workspaceHost, () =>
        detailDialog.findAction(`edit-${stepId}`) ?? detailDialog.findAction('profile') ??
        (navState.activePage === 'board' ? findCardFocusFallback(jobId, 'edit-step', stepId) : null));
      invitationDialog.open(job, step, back);
    },
    onRequestEditDetails(job) {
      const trigger =
        getActiveFocusElement() ??
        findCardFocusFallback(job.id, 'edit-details');
      jobFormDialog.openEdit(job, trigger, () =>
        detailDialog.findAction('profile') ?? findCardFocusFallback(job.id, 'edit-details'),
      );
    },
    onInspectDetails(job) {
      const trigger =
        getActiveFocusElement() ??
        findCardFocusFallback(job.id, 'inspect-details');
      const action = trigger?.dataset.action ?? 'inspect-details';
      detailDialog.open(job, trigger, () =>
        findCardFocusFallback(job.id, action),
      );
    },
    onToggleStar(job, nextStarred) {
      if (pendingJobIds.has(job.id)) return;
      void runJobCommand(
        {
          kind: 'set-star',
          jobId: job.id,
          expectedVersion: job.version,
          starred: nextStarred,
        },
        `${getJobDisplayName(job)}${nextStarred ? '已加星' : '已取消星标'}`,
      );
    },
    onCompleteCurrentStep(job, currentStep) {
      if (pendingJobIds.has(job.id)) return;
      const payload =
        currentStep.kind === 'interview'
          ? ({ targetKind: 'interview', patch: { status: 'done' } } as const)
          : currentStep.kind === 'assessment'
            ? ({ targetKind: 'assessment', patch: { completed: true } } as const)
            : null;
      if (!payload) return;

      void runJobCommand(
        {
          kind: 'update-step',
          jobId: job.id,
          expectedVersion: job.version,
          nodeId: currentStep.id,
          payload,
        },
        `${getJobDisplayName(job)} · ${formatStepInlineText(currentStep)} 已完成`,
      );
    },
    onRequestAddStep(job) {
      const trigger =
        getActiveFocusElement() ??
        findCardFocusFallback(job.id, 'open-more-menu');
      stepFormDialog.openCreate(job, trigger, () =>
        detailDialog.findAction('add') ?? findCardFocusFallback(job.id, 'open-more-menu'),
      );
    },
    onSubmitNewStep(job, input) {
      if (pendingJobIds.has(job.id)) return;
      void runJobCommand(
        {
          kind: 'log-step',
          jobId: job.id,
          expectedVersion: job.version,
          nodeId: newId('node'),
          step: addStepInputToLogPayload(input),
        },
        `${getJobDisplayName(job)} · 已登记进展`,
      );
    },
    onRequestEditStep(job, targetStep) {
      const trigger =
        getActiveFocusElement() ??
        findCardFocusFallback(job.id, 'edit-step', targetStep.id);
      stepFormDialog.openEdit(job, targetStep, trigger, () =>
        detailDialog.findAction(`edit-${targetStep.id}`) ??
        detailDialog.findAction('profile') ??
        findCardFocusFallback(job.id, 'edit-step', targetStep.id),
      );
    },
    async onRemoveLatestStep(job, latestStep) {
      if (pendingJobIds.has(job.id)) return false;
      const result = await withdrawStep(job.id, latestStep.id, job.version);
      return result.ok;
    },
    onSetResult(job, result) {
      if (pendingJobIds.has(job.id)) return;
      void saveResult(job, result);
    },
  };
  const detailDialog = createJobDetailDialog(callbacks);
  const invitationDialog = createInvitationDialog({ store, submit: runJobCommand, refresh: () => refresh() });
  scheduleState.invitations = callbacks;

  const handleExportBackup = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const outcome = await store.exportSnapshot();
      if (!outcome.ok) {
        return {
          ok: false,
          message: formatReadFailureMessage(outcome.failure),
        };
      }
      const json = JSON.stringify(outcome.backup, null, 2);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`zakoujob-backup-${stamp}.json`, json);
      return {
        ok: true,
        message: `已导出 ${outcome.backup.applications.length} 份岗位。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : '导出备份失败。',
      };
    }
  };

  const handleImportBackup = async (
    rawJson: string,
  ): Promise<{ ok: boolean; message: string }> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { ok: false, message: '备份文件不是有效的 JSON 格式。' };
    }

    try {
      const outcome = await store.importBackup(parsed);
      const message = formatImportOutcomeMessage(outcome);
      if (outcome.status === 'confirmed') {
        // A read started before the import may still carry the empty board.
        if (activeRefresh) await activeRefresh;
        const refreshed = await refresh();
        if (refreshed) {
          feedbackBanner.setState({
            tone: 'saved',
            message: formatCommandSaveSuccess(store.mode, '备份已恢复'),
          });
        }
        return {
          ok: true,
          message: refreshed
            ? message
            : `${message} 但重读看板失败，请点击「刷新查看」。`,
        };
      }
      if (outcome.status === 'unconfirmed') {
        feedbackBanner.setState({
          tone: 'unknown',
          message,
          allowRefresh: true,
          sticky: true,
        });
      }
      return { ok: false, message };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : '导入备份失败。',
      };
    }
  };

  const backupPanel = createBackupPanel({
    jobCount: jobs.length,
    onExport: handleExportBackup,
    onImport: handleImportBackup,
  });

  const agentConnectionPanel = createAgentConnectionPanel({
    mode: store.mode,
  });

  const settingsDialog = createSettingsDialog({
    sections: [backupPanel.element, agentConnectionPanel.element],
    installGuide: {
      canPromptInstall: () => deferredInstallPrompt !== null,
      async onPromptInstall() {
        if (!deferredInstallPrompt) return;
        await deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
      },
    },
    aboutOpenByDefault: false,
    onClose: () => agentConnectionPanel.resetFeedback(),
  });

  const switchPage = (target: SchedulePageId): void => {
    if (navState.activePage === target) return;
    if (navState.activePage === 'board') {
      if (returnFilter) {
        activeCategoryFilter = returnFilter;
        returnFilter = null;
      } else {
        captureBoardScrollY(navState);
      }
    }
    navState.activePage = target;
    renderModules();
    if (target === 'board') {
      restoreBoardScrollY(navState);
    } else if (typeof window !== 'undefined') {
      // 底栏可从长清单的任意位置切换，日程页从日期和导航开始读。
      window.scrollTo?.({ top: 0 });
    }
  };

  const handleScheduleSelect = (jobId: string, stepId: string): void => {
    const device = getActiveDevice();
    const targetJob = jobs.find((job) => job.id === jobId);
    if (!targetJob) return;
    if (!matchesJobCategory(targetJob, activeCategoryFilter)) {
      if (navState.activePage === 'board') captureBoardScrollY(navState);
      returnFilter = activeCategoryFilter;
      activeCategoryFilter = 'all';
    }
    ensureCompanyGroupExpandedForJob(targetJob);
    pendingLocateTarget = { jobId, stepId };
    navState.activePage = 'board';
    renderModules();
    pendingLocateTarget = null;

    const focusNow = () => {
      if (device === 'mobile' && mobileHistoryMode === 'swipe') {
        const job = jobs.find((j) => j.id === jobId);
        const stepIndex = job?.steps.findIndex((s) => s.id === stepId) ?? -1;
        if (stepIndex >= 0) {
          mobileBoard.setViewingStepIndex(jobId, stepIndex);
        }
      }
      locateJobAndStep(modulesContainer, jobId, stepId, locateTimerRef);
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => focusNow());
    } else {
      focusNow();
    }
  };

  const agendaSection = createAgendaSection({
    jobs,
    invitations: callbacks,
    onSelectJob: handleScheduleSelect,
  });

  const desktopBoard = createDesktopJobBoard({ jobs, callbacks });
  const mobileBoard = createMobileJobBoard({
    mode: mobileHistoryMode,
    menuContainer: 'sheet',
    jobs,
    callbacks,
  });

  const renderBoardModules = (activeDevice: 'mobile' | 'desktop'): void => {
    modulesContainer.innerHTML = '';
    boardAddJobBtn = null;

    const jobsSection = document.createElement('section');
    jobsSection.className = 'zj-jobs-section';
    jobsSection.setAttribute('aria-label', '岗位进展');

    const head = document.createElement('div');
    head.className = 'zj-section-heading';
    const h1 = document.createElement('h1');
    h1.className = jobs.length ? 'zj-sr-only' : 'zj-section-main-title';
    h1.textContent = '岗位进展';
    head.append(h1);

    const sectionAddBtn = document.createElement('button');
    sectionAddBtn.type = 'button';
    sectionAddBtn.className = 'zj-btn zj-btn-primary zj-section-add-btn';
    sectionAddBtn.dataset.action = 'add-job';
    sectionAddBtn.append(createIcon('plus'), document.createTextNode('添加岗位'));
    sectionAddBtn.addEventListener('click', () =>
      jobFormDialog.openCreate(sectionAddBtn, findAddJobButton),
    );
    boardAddJobBtn = sectionAddBtn;

    if (!jobs.length) {
      head.append(sectionAddBtn);
    } else {
      head.classList.add('zj-board-controls');

      const categoryBar = document.createElement('div');
      categoryBar.className = 'zj-category-bar';
      categoryBar.setAttribute('role', 'group');
      categoryBar.setAttribute('aria-label', '按状态筛选岗位');
      const counts = countJobsByCategory(jobs);

      for (const option of JOB_CATEGORY_OPTIONS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive = activeCategoryFilter === option.id;
        btn.className = `zj-category-chip${isActive ? ' is-active' : ''}`;
        btn.dataset.action = 'filter-category';
        btn.dataset.category = option.id;
        btn.dataset.focusKey = `category:${option.id}`;
        btn.setAttribute('aria-pressed', String(isActive));

        const labelSpan = document.createElement('span');
        labelSpan.className = 'zj-category-label';
        labelSpan.textContent = option.label;

        const countSpan = document.createElement('span');
        countSpan.className = 'zj-category-count';
        countSpan.textContent = String(counts[option.id]);

        btn.append(labelSpan, countSpan);
        btn.addEventListener('click', () => {
          if (activeCategoryFilter === option.id && !returnFilter) return;
          returnFilter = null;
          activeCategoryFilter = option.id;
          renderModules();
        });
        categoryBar.append(btn);
      }

      const groupToggleBtn = document.createElement('button');
      groupToggleBtn.type = 'button';
      groupToggleBtn.className = `zj-group-toggle-btn${groupByCompany ? ' is-active' : ''}`;
      groupToggleBtn.dataset.action = 'toggle-group-by-company';
      groupToggleBtn.dataset.focusKey = 'toggle-group-by-company';
      groupToggleBtn.setAttribute('aria-pressed', String(groupByCompany));
      groupToggleBtn.setAttribute('aria-label', '按公司分组');
      groupToggleBtn.textContent = '分组';
      groupToggleBtn.addEventListener('click', () => {
        groupByCompany = !groupByCompany;
        writeGroupByCompanyPreference(groupPreferenceKey, groupByCompany);
        renderModules();
      });

      const actions = document.createElement('div');
      actions.className = 'zj-board-actions';
      actions.append(groupToggleBtn, sectionAddBtn);
      head.append(categoryBar, actions);
      if (returnFilter) {
        const previous = returnFilter;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'zj-btn zj-restore-filter';
        back.dataset.action = 'restore-filter';
        back.textContent = `返回「${JOB_CATEGORY_OPTIONS.find(option => option.id === previous)?.label}」`;
        back.addEventListener('click', () => {
          activeCategoryFilter = previous;
          returnFilter = null;
          renderModules();
          modulesContainer.querySelector<HTMLElement>(`[data-category="${previous}"]`)?.focus({ preventScroll: true });
          restoreBoardScrollY(navState);
        });
        head.append(back);
      }
    }
    jobsSection.append(head);

    const filteredJobs = filterJobsByCategory(jobs, activeCategoryFilter);
    const onToggleCompanyGroup = (companyKey: string): void => {
      if (expandedCompanyKeys.has(companyKey)) {
        expandedCompanyKeys.delete(companyKey);
      } else {
        expandedCompanyKeys.add(companyKey);
      }
      renderModules();
    };

    if (jobs.length > 0 && filteredJobs.length === 0) {
      const emptyCategory = document.createElement('div');
      emptyCategory.className = 'zj-empty-board zj-category-empty';
      const p = document.createElement('p');
      p.className = 'zj-empty-board-desc';
      p.textContent = '当前分类暂无岗位';
      const showAllBtn = document.createElement('button');
      showAllBtn.type = 'button';
      showAllBtn.className = 'zj-btn';
      showAllBtn.dataset.action = 'reset-category-filter';
      showAllBtn.dataset.focusKey = 'reset-category';
      showAllBtn.textContent = '查看全部';
      showAllBtn.addEventListener('click', () => {
        activeCategoryFilter = 'all';
        renderModules();
      });
      emptyCategory.append(p, showAllBtn);
      jobsSection.append(emptyCategory);
    } else if (activeDevice === 'mobile') {
      mobileBoard.update({
        mode: mobileHistoryMode,
        menuContainer: 'sheet',
        jobs: filteredJobs,
        callbacks,
        locateTarget: pendingLocateTarget,
        groupByCompany,
        expandedCompanyKeys,
        onToggleCompanyGroup,
      });
      jobsSection.append(mobileBoard.element);
    } else {
      desktopBoard.update({
        jobs: filteredJobs,
        callbacks,
        locateTarget: pendingLocateTarget,
        groupByCompany,
        expandedCompanyKeys,
        onToggleCompanyGroup,
      });
      jobsSection.append(desktopBoard.element);
    }

    modulesContainer.append(jobsSection);
  };

  const renderModules = (): void => {
    const activeDevice = getActiveDevice();
    const inlineCalendar = hasInlineCalendar(activeDevice);
    shell.dataset.device = activeDevice;
    shell.dataset.view = navState.activePage;
    shell.dataset.inlineCalendar = inlineCalendar ? 'true' : 'false';

    navBar.update({
      activePage: navState.activePage,
      onSelectPage: (page) => switchPage(page),
    });

    backupPanel.update({
      jobCount: jobs.length,
      onExport: handleExportBackup,
      onImport: handleImportBackup,
    });

    const cardFocus = captureCardFocus(modulesContainer);
    const focusKey = captureFocusKey(workspaceHost);
    const sidebarTop = workspaceHost.querySelector('.zj-workspace-calendar')?.scrollTop;
    const scroller = workspaceHost.querySelector('.zj-st-scroller');
    if (scroller) scheduleState.timelineScrollLeft = scroller.scrollLeft;
    workspaceHost.innerHTML = '';

    if (loading) {
      const loadingEl = document.createElement('div');
      loadingEl.className = 'zj-empty-board';
      loadingEl.textContent = '正在读取看板…';
      workspaceHost.append(loadingEl);
      return;
    }

    if (navState.activePage === 'schedule') {
      const view = navState.scheduleView;
      const page = document.createElement('section');
      page.className = `zj-schedule-page is-${view}`;
      page.setAttribute('aria-label', '日程');
      page.append(createScheduleViewSwitcher(view, (next) => {
        if (next === view) return;
        navState.scheduleView = next;
        renderModules();
      }));
      const body = document.createElement('div');
      body.className = 'zj-schedule-page-body';
      if (view === 'agenda') {
        agendaSection.update({ jobs, onSelectJob: handleScheduleSelect, invitations: callbacks });
        body.append(agendaSection.element);
      } else if (view === 'calendar') {
        body.append(createCalendarView(jobs, scheduleState, handleScheduleSelect));
      } else {
        body.append(createScheduleTimelineView(jobs, scheduleState, handleScheduleSelect));
      }
      page.append(body);
      workspaceHost.append(page);
      restoreFocusKey(page, focusKey);
      return;
    }

    renderBoardModules(activeDevice);
    if (inlineCalendar) {
      const grid = document.createElement('div');
      grid.className = 'zj-workspace-grid is-desktop-board';
      const primaryCol = document.createElement('div');
      primaryCol.className = 'zj-workspace-primary';
      primaryCol.append(modulesContainer);

      const calendarAside = document.createElement('aside');
      calendarAside.className = 'zj-workspace-calendar';
      calendarAside.setAttribute('aria-label', '岗位月历');
      calendarAside.append(createCalendarView(jobs, scheduleState, handleScheduleSelect, 'sidebar'));

      grid.append(primaryCol, calendarAside);
      workspaceHost.append(grid);
      if (sidebarTop) calendarAside.scrollTop = sidebarTop;
    } else {
      workspaceHost.append(modulesContainer);
    }
    if (activeDevice === 'mobile') {
      const chip = modulesContainer.querySelector<HTMLElement>('.zj-category-chip.is-active');
      const bar = chip?.parentElement;
      if (chip && bar && bar.scrollWidth > bar.clientWidth) {
        const offset = chip.getBoundingClientRect().left - bar.getBoundingClientRect().left;
        bar.scrollLeft = Math.max(0, offset + (chip.offsetWidth - bar.clientWidth) / 2);
      }
    }
    restoreCardFocus(modulesContainer, cardFocus);
    restoreFocusKey(
      modulesContainer,
      focusKey,
      focusKey === 'reset-category' ? '[data-focus-key="category:all"]' : undefined,
    );
  };

  const dialogs = [jobFormDialog, stepFormDialog, detailDialog, invitationDialog, settingsDialog];
  const tryOpenPrefill = (records: readonly Job[]): void => {
    if (!pendingPrefill) return;
    prefillDeferred = dialogs.some(({ dialog }) => dialog.open);
    if (prefillDeferred) return;
    openPrefilledForm(pendingPrefill, records);
    pendingPrefill = null;
    if (window.location?.hash === initialHash) consumePrefillFromLocation();
  };
  for (const { dialog } of dialogs) {
    dialog.addEventListener('close', () => {
      if (prefillDeferred) {
        prefillDeferred = false;
        void refresh();
      }
    });
  }

  const reportInvitationReadFailure = () => feedbackBanner.setState({
    tone: 'failed', message: '未能读取邀请状态，请刷新查看。', allowRefresh: true,
  });

  const readBoard = async (): Promise<boolean> => {
    refreshBtn.disabled = true;
    feedbackBanner.setRefreshing(true);
    let records: readonly Job[] | undefined;
    try {
      const jobsRes = await store.listJobs();
      loading = false;

      if (!jobsRes.ok) {
        feedbackBanner.setState({
          tone: 'failed',
          message: formatReadFailureMessage(jobsRes.failure),
          allowRefresh: true,
          sticky: true,
        });
      } else {
        const indexRead = await invitations.read();
        jobs = jobsRes.value.map(domainJobToCardData).reverse();
        if (detailDialog.dialog.open) {
          const current = jobs.find((job) => job.id === detailDialog.dialog.dataset.jobId);
          if (current) detailDialog.update(current);
          else detailDialog.close();
        }
        feedbackBanner.onRefreshAcknowledge('（已重读最新记录，请核对当前状态）');
        if (!indexRead) reportInvitationReadFailure();
        records = jobsRes.value;
      }
      return jobsRes.ok;
    } catch (err) {
      loading = false;
      feedbackBanner.setState({
        tone: 'failed',
        message: err instanceof Error ? err.message : '读取看板失败，请重试。',
        allowRefresh: true,
        sticky: true,
      });
      return false;
    } finally {
      refreshBtn.disabled = false;
      feedbackBanner.setRefreshing(false);
      renderModules();
      if (records) tryOpenPrefill(records);
    }
  };

  const refresh = (): Promise<boolean> => {
    activeRefresh ??= readBoard().finally(() => {
      activeRefresh = null;
    });
    return activeRefresh;
  };

  refreshBtn.addEventListener('click', () => {
    void refresh();
  });
  settingsBtn.addEventListener('click', () => settingsDialog.open(settingsBtn));

  const onMediaChange = (): void => renderModules();
  mediaQuery?.addEventListener('change', onMediaChange);
  wideMediaQuery?.addEventListener('change', onMediaChange);

  const onBeforeInstallPrompt = (e: Event): void => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  }

  shell.append(
    topbar,
    main,
    jobFormDialog.dialog,
    stepFormDialog.dialog,
    detailDialog.dialog,
    invitationDialog.dialog,
    settingsDialog.dialog,
    chooser,
  );
  container.replaceChildren(shell);

  renderModules();
  void refresh();

  return {
    refresh: async () => {
      await refresh();
    },
    getJobs: () => jobs,
    getMobileHistoryMode: () => mobileHistoryMode,
    setMobileHistoryMode(mode) {
      mobileHistoryMode = mode;
      renderModules();
    },
    getActivePage: () => navState.activePage,
    getScheduleView: () => navState.scheduleView,
    setActivePage(page, view) {
      if (page === 'schedule' && view) {
        navState.scheduleView = view;
        if (navState.activePage === page) renderModules();
      }
      switchPage(page);
    },
    destroy() {
      if (locateTimerRef.timer !== null) {
        clearTimeout(locateTimerRef.timer);
        locateTimerRef.timer = null;
      }
      mediaQuery?.removeEventListener('change', onMediaChange);
      wideMediaQuery?.removeEventListener('change', onMediaChange);
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      }
      desktopBoard.destroy();
      mobileBoard.destroy();
      agendaSection.destroy();
      feedbackBanner.destroy();
      jobFormDialog.destroy();
      stepFormDialog.destroy();
      pendingPrefill = null;
      prefillDeferred = false;
      chooser.remove();
      detailDialog.destroy();
      invitationDialog.destroy();
      settingsDialog.destroy();
      shell.remove();
    },
  };
}
