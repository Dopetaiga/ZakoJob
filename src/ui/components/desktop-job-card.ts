import {
  createJobTimeline,
  type TimelineScrollState,
} from './job-timeline.ts';
import {
  captureCardFocus,
  captureFocusKey,
  restoreCardFocus,
  restoreFocusKey,
} from '../focus.ts';
import {
  buildCompanyBoardEntries,
  getJobDisplayName,
  sortJobsByStar,
} from '../format.ts';
import type { BoardHandle, JobBoardCallbacks, JobCardData } from '../types';
import { createCompanyGroupElement, createJobIdentity } from './job-identity.ts';
import { createEmptyBoardState } from './empty-state';
import {
  createCardActionsGroup,
  createMoreMenu,
  createOutcomeMenu,
} from './progress-menu';

export interface DesktopJobCardOptions {
  job: JobCardData;
  callbacks?: JobBoardCallbacks;
  activeMenuJobId?: string | null;
  activeMenuKind?: 'more' | 'outcome' | null;
  onOpenMenu?: (job: JobCardData, trigger: HTMLButtonElement) => void;
  onOpenOutcomeMenu?: (job: JobCardData, trigger: HTMLButtonElement) => void;
  timelineScrollStates?: Map<string, TimelineScrollState>;
  registerTimelineCleanup?: (cleanup: () => void) => void;
  initialLocateStepId?: string | null;
}

export function createDesktopJobCard(options: DesktopJobCardOptions): HTMLElement {
  const {
    job,
    callbacks,
    activeMenuJobId = null,
    activeMenuKind = null,
    onOpenMenu,
    onOpenOutcomeMenu,
    timelineScrollStates,
    registerTimelineCleanup,
    initialLocateStepId = null,
  } = options;

  const displayName = getJobDisplayName(job);
  const card = document.createElement('article');
  card.className = 'zj-desktop-card';
  if (job.result !== null) {
    card.classList.add('is-ended');
  }
  card.dataset.jobId = job.id;
  card.setAttribute('aria-label', displayName);

  const identity = createJobIdentity(job, 'desktop', callbacks);

  // 横向进展列
  let middleEl: HTMLElement;
  if (job.steps.length === 0) {
    const emptySteps = document.createElement('div');
    emptySteps.className = 'zj-collection-empty';
    emptySteps.textContent = '尚未登记进展';
    middleEl = emptySteps;
  } else {
    middleEl = createJobTimeline(job, callbacks, {
      scrollStates: timelineScrollStates,
      registerCleanup: registerTimelineCleanup,
      initialLocateStepId,
    });
  }

  // 操作列
  const actions = createCardActionsGroup({
    job,
    callbacks,
    isMoreMenuOpen: activeMenuJobId === job.id && activeMenuKind === 'more',
    isOutcomeMenuOpen: activeMenuJobId === job.id && activeMenuKind === 'outcome',
    onOpenMoreMenu: onOpenMenu,
    onOpenOutcomeMenu: onOpenOutcomeMenu ?? onOpenMenu,
    className: 'zj-desktop-actions',
  });

  card.append(identity, middleEl, actions);
  return card;
}

export interface DesktopJobBoardOptions {
  jobs?: readonly JobCardData[];
  callbacks?: JobBoardCallbacks;
  locateTarget?: { jobId: string; stepId: string } | null;
  groupByCompany?: boolean;
  expandedCompanyKeys?: ReadonlySet<string>;
  onToggleCompanyGroup?: (companyKey: string) => void;
  emptyTitle?: string;
  emptyDescription?: string;
}

export interface DesktopJobBoardHandle extends BoardHandle<DesktopJobBoardOptions> {
  closeMenu: () => void;
  getOpenMenuJobId: () => string | null;
}

export function createDesktopJobBoard(
  initialOptions: DesktopJobBoardOptions = {},
): DesktopJobBoardHandle {
  const root = document.createElement('div');
  root.className = 'zj-ui-scope zj-desktop-board';

  let currentOptions: DesktopJobBoardOptions = { ...initialOptions };
  let openMenuJobId: string | null = null;
  let openMenuKind: 'more' | 'outcome' | null = null;
  let activeMenuEl: HTMLElement | null = null;
  let activeTriggerEl: HTMLButtonElement | null = null;
  const timelineScrollStates = new Map<string, TimelineScrollState>();
  const timelineCleanups: Array<() => void> = [];
  const localExpandedCompanyKeys = new Set<string>();

  const clearTimelineCleanups = (): void => {
    while (timelineCleanups.length > 0) {
      timelineCleanups.pop()?.();
    }
  };

  const closeMenu = (restoreFocus = false): void => {
    if (activeMenuEl) {
      activeMenuEl.remove();
      activeMenuEl = null;
    }
    const prevTrigger = activeTriggerEl;
    activeTriggerEl = null;
    if (prevTrigger) {
      prevTrigger.setAttribute('aria-expanded', 'false');
    }
    if (openMenuJobId !== null) {
      openMenuJobId = null;
      openMenuKind = null;
      root
        .querySelectorAll<HTMLButtonElement>(
          '[data-action="open-more-menu"][aria-expanded="true"], [data-action="open-outcome-menu"][aria-expanded="true"]',
        )
        .forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
    }
    if (restoreFocus && prevTrigger && prevTrigger.isConnected) {
      prevTrigger.focus({ preventScroll: true });
    }
  };

  const positionPopover = (menu: HTMLElement, trigger: HTMLElement): void => {
    const margin = 12;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 260;
    const menuHeight = menu.offsetHeight || 280;

    let left = rect.right - menuWidth;
    if (left < margin) {
      left = Math.min(rect.left, window.innerWidth - menuWidth - margin);
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - menuWidth - margin));

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    let top = rect.bottom + 8;
    if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
      top = Math.max(margin, rect.top - menuHeight - 8);
    } else if (top + menuHeight > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - menuHeight - margin);
    }

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  };

  const openMenuForJob = (
    job: JobCardData,
    trigger: HTMLButtonElement,
    kind: 'more' | 'outcome' = 'more',
  ): void => {
    if (openMenuJobId === job.id && openMenuKind === kind) {
      closeMenu(true);
      return;
    }
    closeMenu(false);
    openMenuJobId = job.id;
    openMenuKind = kind;
    activeTriggerEl = trigger;
    trigger.setAttribute('aria-expanded', 'true');

    const menu =
      kind === 'outcome'
        ? createOutcomeMenu({
            job,
            callbacks: currentOptions.callbacks,
            variant: 'popover',
            onClose: () => closeMenu(true),
          })
        : createMoreMenu({
            job,
            callbacks: currentOptions.callbacks,
            variant: 'popover',
            onClose: () => closeMenu(true),
          });
    activeMenuEl = menu;
    root.append(menu);
    positionPopover(menu, trigger);
    menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  };

  const isCompanyExpanded = (companyKey: string): boolean =>
    (currentOptions.expandedCompanyKeys ?? localExpandedCompanyKeys).has(companyKey);

  const toggleCompanyGroup = (companyKey: string): void => {
    if (currentOptions.onToggleCompanyGroup) {
      currentOptions.onToggleCompanyGroup(companyKey);
      return;
    }
    if (localExpandedCompanyKeys.has(companyKey)) {
      localExpandedCompanyKeys.delete(companyKey);
    } else {
      localExpandedCompanyKeys.add(companyKey);
    }
    render();
  };

  const render = (): void => {
    const focusSnap = captureCardFocus(root);
    const focusKey = captureFocusKey(root);
    closeMenu(false);
    clearTimelineCleanups();
    root.innerHTML = '';

    const jobs = currentOptions.jobs ?? [];
    if (jobs.length === 0) {
      root.append(
        createEmptyBoardState({
          title: currentOptions.emptyTitle,
          description: currentOptions.emptyDescription,
          onAddJob: currentOptions.callbacks?.onRequestAddJob,
        }),
      );
      return;
    }

    const columns = document.createElement('div');
    columns.className = 'zj-list-columns';
    columns.setAttribute('aria-hidden', 'true');
    for (const title of ['公司与岗位', '过往进展', '最新进展', '操作']) {
      const label = document.createElement('span');
      label.textContent = title;
      columns.append(label);
    }
    root.append(columns);

    const list = document.createElement('div');
    list.className = 'zj-desktop-list';

    const locateTarget = currentOptions.locateTarget;
    const renderCard = (job: JobCardData): HTMLElement =>
      createDesktopJobCard({
        job,
        callbacks: currentOptions.callbacks,
        activeMenuJobId: openMenuJobId,
        activeMenuKind: openMenuKind,
        onOpenMenu: (j, t) => openMenuForJob(j, t, 'more'),
        onOpenOutcomeMenu: (j, t) => openMenuForJob(j, t, 'outcome'),
        timelineScrollStates,
        registerTimelineCleanup: (fn) => timelineCleanups.push(fn),
        initialLocateStepId:
          locateTarget && locateTarget.jobId === job.id ? locateTarget.stepId : null,
      });

    if (currentOptions.groupByCompany) {
      for (const entry of buildCompanyBoardEntries(jobs)) {
        if (entry.kind === 'single') {
          list.append(renderCard(entry.job));
        } else {
          list.append(
            createCompanyGroupElement({
              entry,
              expanded: isCompanyExpanded(entry.key),
              onToggle: toggleCompanyGroup,
              renderCards: () => entry.jobs.map(renderCard),
            }),
          );
        }
      }
    } else {
      for (const job of sortJobsByStar(jobs)) {
        list.append(renderCard(job));
      }
    }

    root.append(list);
    restoreCardFocus(root, focusSnap);
    restoreFocusKey(root, focusKey);
  };

  const onDocumentClick = (event: MouseEvent): void => {
    if (!activeMenuEl) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (activeMenuEl.contains(target)) return;
    if (activeTriggerEl && activeTriggerEl.contains(target)) return;
    closeMenu(false);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && activeMenuEl) {
      event.stopPropagation();
      closeMenu(true);
    }
  };

  const onReposition = (): void => {
    if (activeMenuEl && activeTriggerEl && activeTriggerEl.isConnected) {
      positionPopover(activeMenuEl, activeTriggerEl);
    }
  };

  document.addEventListener('click', onDocumentClick);
  root.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onReposition);
  window.addEventListener('scroll', onReposition, true);

  render();

  return {
    element: root,
    update(nextOptions: DesktopJobBoardOptions) {
      currentOptions = { ...nextOptions };
      render();
    },
    closeMenu: () => closeMenu(false),
    getOpenMenuJobId: () => openMenuJobId,
    destroy() {
      closeMenu(false);
      clearTimelineCleanups();
      document.removeEventListener('click', onDocumentClick);
      root.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
      root.remove();
    },
  };
}
