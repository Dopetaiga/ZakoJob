import { newId } from '../../domain/index.ts';
import {
  defaultBoardPreferences,
  type BoardPreferences,
  type CommandOutcome,
  type JobBoardStore,
  type JobCommand,
  type PreferencesPatch,
} from '../../data/contract.ts';
import { createAgendaSection } from '../components/agenda-section.ts';
import { createDesktopJobBoard } from '../components/desktop-job-card.ts';
import { createFeedbackBanner } from '../components/feedback-banner.ts';
import {
  createJobDetailDialog,
  createJobFormDialog,
} from '../components/job-form-dialog.ts';
import { createMobileJobBoard } from '../components/mobile-job-card.ts';
import {
  createBackupPanel,
  createLayoutPreferencesPanel,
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
  getJobCategory,
  getJobDisplayName,
  getResultLabel,
  normalizeCompanyGroupKey,
  resolveEffectiveLayout,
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
  normalizePrefillMatch,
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
  createSchedulePageHeader,
  locateJobAndStep,
  normalizePageForDevice,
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
}

export interface JobBoardAppHandle {
  refresh: () => Promise<void>;
  getJobs: () => readonly JobCardData[];
  getPreferences: () => BoardPreferences;
  getMobileHistoryMode: () => MobileHistoryMode;
  setMobileHistoryMode: (mode: MobileHistoryMode) => void;
  getActivePage: () => SchedulePageId;
  setActivePage: (page: SchedulePageId) => void;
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

function readGroupByCompanyPreference(): boolean {
  try {
    return getSafeLocalStorage()?.getItem(GROUP_BY_COMPANY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGroupByCompanyPreference(enabled: boolean): void {
  try {
    getSafeLocalStorage()?.setItem(GROUP_BY_COMPANY_STORAGE_KEY, enabled ? '1' : '0');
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
  const initialHash = typeof window === 'undefined' ? '' : window.location?.hash ?? '';
  const initialPrefill = parsePrefillHash(initialHash);
  if (!initialPrefill) consumePrefillFromLocation();
  let initialPrefillHandled = false;
  let initialJobsReadSucceeded = false;
  let jobs: JobCardData[] = [];
  let preferences: BoardPreferences = defaultBoardPreferences();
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
  let activeCategoryFilter: JobCategoryFilter = 'all';
  let groupByCompany = readGroupByCompanyPreference();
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

  const initialDevice = getActiveDevice();
  const navBar = createScheduleNavBar({
    device: initialDevice,
    inlineCalendar: hasInlineCalendar(initialDevice),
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
        if (
          activeCategoryFilter !== 'all' &&
          getJobCategory(updatedCard) !== activeCategoryFilter
        ) {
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
    command: JobCommand,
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
      const outcome = await store.submitJobCommand(command);
      const result = handleCommandOutcome(outcome, successLabel, previousResultJob);
      if (classifyCommandOutcome(outcome) === 'conflict') await refresh();
      if (!result.ok && targetJobId) {
        const job = jobs.find((item) => item.id === targetJobId);
        if (job) detailDialog.update(job, result.errorMessage);
      }
      return result;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '提交保存请求失败，请重试。';
      feedbackBanner.setState({
        tone: 'failed',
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

  const stepFormDialog = createStepFormDialog(async (payload) => {
    if (payload.mode === 'create') {
      const result = await runJobCommand(
        {
          kind: 'log-step',
          jobId: payload.jobId,
          expectedVersion: payload.expectedVersion,
          nodeId: payload.nodeId,
          step: addStepInputToLogPayload(payload.step),
        },
        '已登记新进展',
      );
      if (!result.ok && result.errorMessage) {
        stepFormDialog.showError(result.errorMessage);
      }
      return result.ok;
    }

    const updatePayload = addStepInputToUpdatePayload(payload.step);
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
      },
      '已更正历史环节',
    );
    if (!result.ok && result.errorMessage) {
      stepFormDialog.showError(result.errorMessage);
    }
    return result.ok;
  },
  {
    async onRemoveLatestStep(payload) {
      const result = await runJobCommand(
        {
          kind: 'remove-latest-step',
          jobId: payload.jobId,
          expectedVersion: payload.expectedVersion,
          expectedLastNodeId: payload.nodeId,
        },
        '已撤回末步',
      );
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

  const openPrefilledForm = (prefill: PrefillPayload): void => {
    const trigger = findAddJobButton();
    if (prefill.mode === 'create-job') {
      jobFormDialog.openCreatePrefilled(prefill, trigger, findAddJobButton);
      return;
    }

    const exactMatch = prefill.jobId
      ? jobs.find((job) => job.id === prefill.jobId)
      : undefined;
    const companyKey = normalizePrefillMatch(prefill.company);
    const positionKey = normalizePrefillMatch(prefill.position);
    const matches = companyKey && positionKey
      ? jobs.filter(
          (job) =>
            normalizePrefillMatch(job.company) === companyKey &&
            normalizePrefillMatch(job.position) === positionKey,
        )
      : [];
    const showStep = (target: JobCardData) => {
      const fallback = () => findCardFocusFallback(target.id, 'open-more-menu');
      stepFormDialog.openCreatePrefilled(target, prefill.step, fallback(), fallback);
    };
    const target = prefill.jobId ? exactMatch : matches.length === 1 ? matches[0] : undefined;
    if (target) return showStep(target);

    const createFallback: CreateJobPrefill = {
      mode: 'create-job',
      company: prefill.company,
      position: prefill.position,
    };
    const createJob = () => jobFormDialog.openCreatePrefilled(createFallback, trigger, findAddJobButton, (id) => {
      const created = jobs.find((job) => job.id === id);
      if (created) showStep(created);
    });
    if (!jobs.length) return createJob();

    const heading = document.createElement('h2');
    heading.textContent = matches.length > 1 ? '匹配到多个岗位，请选择' : '未找到指定岗位，请选择';
    chooser.replaceChildren(heading);
    const addChoice = (label: string, run: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zj-btn';
      btn.textContent = label;
      btn.addEventListener('click', () => {
        chooser.close();
        run();
      });
      chooser.append(btn);
      return btn;
    };
    for (const job of matches.length ? matches : jobs) {
      const label = [getJobDisplayName(job), job.position, job.location, job.url, job.id].filter(Boolean).join(' · ');
      addChoice(label, () => showStep(job)).dataset.targetJobId = job.id;
    }
    addChoice('新建岗位并继续登记', createJob);
    addChoice('取消', () => findAddJobButton()?.focus());
    chooser.showModal();
  };

  const callbacks: JobBoardCallbacks = {
    onRequestAddJob() {
      jobFormDialog.openCreate(getActiveFocusElement() ?? findAddJobButton(), findAddJobButton);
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
      const result = await runJobCommand(
        {
          kind: 'remove-latest-step',
          jobId: job.id,
          expectedVersion: job.version,
          expectedLastNodeId: latestStep.id,
        },
        `${getJobDisplayName(job)} 已撤回末步`,
      );
      return result.ok;
    },
    onSetResult(job, result) {
      if (pendingJobIds.has(job.id)) return;
      void saveResult(job, result);
    },
  };
  const detailDialog = createJobDetailDialog(callbacks);

  const handleSavePreferencesPatch = async (
    patch: PreferencesPatch,
  ): Promise<boolean> => {
    feedbackBanner.setState({ tone: 'saving', message: '正在保存布局偏好…' });
    try {
      const outcome = await store.savePreferences(patch);
      if (outcome.status === 'confirmed') {
        preferences = outcome.preferences;
        feedbackBanner.setState({
          tone: 'saved',
          message: formatCommandSaveSuccess(store.mode, '开始页布局已更新'),
        });
        renderModules();
        return true;
      }
      if (outcome.status === 'unconfirmed') {
        feedbackBanner.setState({
          tone: 'unknown',
          message: '未确认是否保存，请刷新查看',
          allowRefresh: true,
          sticky: true,
        });
      } else if (outcome.status === 'rejected') {
        feedbackBanner.setState({
          tone: 'failed',
          message: outcome.failure.message,
          sticky: true,
        });
      } else {
        feedbackBanner.setState({
          tone: 'failed',
          message: outcome.message,
          sticky: true,
        });
      }
      return false;
    } catch (err) {
      feedbackBanner.setState({
        tone: 'failed',
        message: err instanceof Error ? err.message : '保存布局偏好失败。',
        sticky: true,
      });
      return false;
    }
  };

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
        message: `已导出 ${outcome.backup.applications.length} 份岗位与开始页布局。`,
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

  const layoutPrefsPanel = createLayoutPreferencesPanel({
    preferences,
    activeDevice: getActiveDevice(),
    onSavePreferencesPatch: handleSavePreferencesPatch,
  });

  const backupPanel = createBackupPanel({
    jobCount: jobs.length,
    onExport: handleExportBackup,
    onImport: handleImportBackup,
  });

  const settingsDialog = createSettingsDialog({
    sections: [layoutPrefsPanel.element, backupPanel.element],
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
  });

  const switchPage = (nextPage: SchedulePageId): void => {
    const device = getActiveDevice();
    const target = normalizePageForDevice(
      nextPage,
      device,
      hasInlineCalendar(device),
    );
    if (navState.activePage === target) return;
    if (navState.activePage === 'board') {
      captureBoardScrollY(navState);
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

  const selectAgendaJob = (jobId: string): void => {
    const targetJob = jobs.find((j) => j.id === jobId);
    const filteredOut =
      activeCategoryFilter !== 'all' &&
      (!targetJob || getJobCategory(targetJob) !== activeCategoryFilter);
    const expandedGroup = ensureCompanyGroupExpandedForJob(targetJob);
    if (filteredOut || expandedGroup) {
      if (filteredOut) {
        activeCategoryFilter = 'all';
      }
      renderModules();
    }
    const card = modulesContainer.querySelector<HTMLElement>(
      `[data-job-id="${CSS.escape(jobId)}"]`,
    );
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleScheduleSelect = (jobId: string, stepId: string): void => {
    const device = getActiveDevice();
    const targetJob = jobs.find((j) => j.id === jobId);
    const filteredOut =
      activeCategoryFilter !== 'all' &&
      (!targetJob || getJobCategory(targetJob) !== activeCategoryFilter);
    const expandedGroup = ensureCompanyGroupExpandedForJob(targetJob);
    const needsSwitch = navState.activePage !== 'board';
    if (needsSwitch || filteredOut || expandedGroup) {
      if (filteredOut) {
        activeCategoryFilter = 'all';
      }
      pendingLocateTarget = { jobId, stepId };
      navState.activePage = normalizePageForDevice(
        'board',
        device,
        hasInlineCalendar(device),
      );
      renderModules();
      pendingLocateTarget = null;
    }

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
    onSelectJob: selectAgendaJob,
  });

  const desktopBoard = createDesktopJobBoard({ jobs, callbacks });
  const mobileBoard = createMobileJobBoard({
    mode: mobileHistoryMode,
    menuContainer: 'sheet',
    jobs,
    callbacks,
  });

  const renderBoardModules = (activeDevice: 'mobile' | 'desktop'): boolean => {
    modulesContainer.innerHTML = '';
    boardAddJobBtn = null;

    const { layout } = resolveEffectiveLayout(preferences, activeDevice);
    const visibleModules = layout.modules
      .filter((m) => m.visible)
      .map((m) => m.id);

    if (visibleModules.length === 0) {
      const hiddenNotice = document.createElement('div');
      hiddenNotice.className = 'zj-empty-board';
      const p = document.createElement('p');
      p.className = 'zj-empty-board-desc';
      p.textContent = '开始页模块当前已全部隐藏，可在设置中重新启用。';
      const openSettingsBtn = document.createElement('button');
      openSettingsBtn.type = 'button';
      openSettingsBtn.className = 'zj-btn zj-btn-primary';
      openSettingsBtn.textContent = '打开设置调整布局';
      openSettingsBtn.addEventListener('click', () =>
        settingsDialog.open(openSettingsBtn),
      );
      hiddenNotice.append(p, openSettingsBtn);
      modulesContainer.append(hiddenNotice);
      return false;
    }

    for (const moduleId of visibleModules) {
      if (moduleId === 'schedule') {
        agendaSection.update({
          jobs,
          onSelectJob: selectAgendaJob,
        });
        modulesContainer.append(agendaSection.element);
      } else if (moduleId === 'jobs') {
        const jobsSection = document.createElement('section');
        jobsSection.className = 'zj-jobs-section';
        jobsSection.setAttribute('aria-label', '岗位进展');

        const head = document.createElement('div');
        head.className = 'zj-section-heading';
        const titleGroup = document.createElement('div');
        titleGroup.className = 'zj-section-title-group';
        const h1 = document.createElement('h1');
        h1.className = 'zj-section-main-title';
        h1.textContent = '岗位进展';
        const count = document.createElement('span');
        count.className = 'zj-section-count';
        count.textContent = `${jobs.length} 份申请`;
        titleGroup.append(h1, count);

        const sectionAddBtn = document.createElement('button');
        sectionAddBtn.type = 'button';
        sectionAddBtn.className = 'zj-btn zj-btn-primary zj-section-add-btn';
        sectionAddBtn.dataset.action = 'add-job';
        sectionAddBtn.append(createIcon('plus'), document.createTextNode('添加岗位'));
        sectionAddBtn.addEventListener('click', () =>
          jobFormDialog.openCreate(sectionAddBtn, findAddJobButton),
        );
        boardAddJobBtn = sectionAddBtn;

        head.append(titleGroup, sectionAddBtn);

        jobsSection.append(head);

        if (jobs.length > 0) {
          const boardControls = document.createElement('div');
          boardControls.className = 'zj-board-controls';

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
              if (activeCategoryFilter === option.id) return;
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
          groupToggleBtn.textContent = '按公司分组';
          groupToggleBtn.addEventListener('click', () => {
            groupByCompany = !groupByCompany;
            writeGroupByCompanyPreference(groupByCompany);
            renderModules();
          });

          boardControls.append(categoryBar, groupToggleBtn);
          jobsSection.append(boardControls);
        }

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
      }
    }
    return true;
  };

  const renderModules = (): void => {
    const activeDevice = getActiveDevice();
    const inlineCalendar = hasInlineCalendar(activeDevice);
    navState.activePage = normalizePageForDevice(
      navState.activePage,
      activeDevice,
      inlineCalendar,
    );
    shell.dataset.device = activeDevice;
    shell.dataset.view = navState.activePage;
    shell.dataset.inlineCalendar = inlineCalendar ? 'true' : 'false';

    navBar.update({
      device: activeDevice,
      inlineCalendar,
      activePage: navState.activePage,
      onSelectPage: (page) => switchPage(page),
    });

    layoutPrefsPanel.update({
      preferences,
      activeDevice,
      onSavePreferencesPatch: handleSavePreferencesPatch,
    });

    backupPanel.update({
      jobCount: jobs.length,
      onExport: handleExportBackup,
      onImport: handleImportBackup,
    });

    const cardFocus = captureCardFocus(modulesContainer);
    const focusKey = captureFocusKey(modulesContainer);
    workspaceHost.innerHTML = '';

    if (loading) {
      const loadingEl = document.createElement('div');
      loadingEl.className = 'zj-empty-board';
      loadingEl.textContent = '正在读取看板…';
      workspaceHost.append(loadingEl);
      return;
    }

    if (navState.activePage === 'timeline') {
      const page = document.createElement('section');
      page.className = 'zj-schedule-page is-timeline';
      page.setAttribute('aria-label', '跨岗位时间线');
      if (activeDevice === 'mobile') {
        page.append(createSchedulePageHeader(() => switchPage('board')));
      }
      const body = document.createElement('div');
      body.className = 'zj-schedule-page-body';
      body.append(createScheduleTimelineView(jobs, scheduleState, handleScheduleSelect));
      page.append(body);
      workspaceHost.append(page);
      return;
    }

    if (!inlineCalendar && navState.activePage === 'calendar') {
      const page = document.createElement('section');
      page.className = 'zj-schedule-page is-calendar';
      page.setAttribute('aria-label', '岗位月历');
      if (activeDevice === 'mobile') {
        page.append(createSchedulePageHeader(() => switchPage('board')));
      }
      const body = document.createElement('div');
      body.className = 'zj-schedule-page-body';
      body.append(createCalendarView(jobs, scheduleState, handleScheduleSelect));
      page.append(body);
      workspaceHost.append(page);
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
    } else {
      workspaceHost.append(modulesContainer);
    }
    restoreCardFocus(modulesContainer, cardFocus);
    restoreFocusKey(
      modulesContainer,
      focusKey,
      focusKey === 'reset-category' ? '[data-focus-key="category:all"]' : undefined,
    );
  };

  const tryOpenPrefill = (): void => {
    if (initialPrefillHandled || !initialPrefill || !initialJobsReadSucceeded) return;
    if ([jobFormDialog, stepFormDialog, detailDialog, settingsDialog].some(({ dialog }) => dialog.open)) return;
    openPrefilledForm(initialPrefill);
    initialPrefillHandled = true;
    if (window.location?.hash === initialHash) consumePrefillFromLocation();
  };
  for (const { dialog } of [jobFormDialog, stepFormDialog, detailDialog, settingsDialog]) {
    dialog.addEventListener('close', tryOpenPrefill);
  }

  const readBoard = async (): Promise<boolean> => {
    refreshBtn.disabled = true;
    feedbackBanner.setRefreshing(true);
    let allReadsOk = false;
    try {
      const [jobsRes, prefsRes] = await Promise.all([
        store.listJobs(),
        store.getPreferences(),
      ]);
      initialJobsReadSucceeded ||= jobsRes.ok;
      loading = false;

      if (!jobsRes.ok && !prefsRes.ok) {
        feedbackBanner.setState({
          tone: 'failed',
          message: `${formatReadFailureMessage(jobsRes.failure)}；布局偏好读取失败：${formatReadFailureMessage(prefsRes.failure)}`,
          allowRefresh: true,
          sticky: true,
        });
      } else if (!jobsRes.ok) {
        if (prefsRes.ok) {
          preferences = prefsRes.value;
        }
        feedbackBanner.setState({
          tone: 'failed',
          message: formatReadFailureMessage(jobsRes.failure),
          allowRefresh: true,
          sticky: true,
        });
      } else {
        jobs = jobsRes.value.map(domainJobToCardData).reverse();
        if (detailDialog.dialog.open) {
          const current = jobs.find((job) => job.id === detailDialog.dialog.dataset.jobId);
          if (current) detailDialog.update(current);
          else detailDialog.close();
        }
        if (prefsRes.ok) {
          preferences = prefsRes.value;
          allReadsOk = true;
          // Preserve unresolved failed/unknown/conflict alert across active refresh!
          feedbackBanner.onRefreshAcknowledge('（已重读最新记录，请核对当前状态）');
        } else {
          feedbackBanner.setState({
            tone: 'failed',
            message: `布局偏好读取失败：${formatReadFailureMessage(prefsRes.failure)}`,
            allowRefresh: true,
            sticky: true,
          });
        }
      }
      return allReadsOk;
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
      tryOpenPrefill();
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
    getPreferences: () => preferences,
    getMobileHistoryMode: () => mobileHistoryMode,
    setMobileHistoryMode(mode) {
      mobileHistoryMode = mode;
      renderModules();
    },
    getActivePage: () => navState.activePage,
    setActivePage(page) {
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
      initialPrefillHandled = true;
      chooser.remove();
      detailDialog.destroy();
      settingsDialog.destroy();
      shell.remove();
    },
  };
}
