import type { TimelineShellElement } from '../components/job-timeline.ts';
import { getActiveFocusElement } from '../focus.ts';
import { createIcon } from '../icons.ts';

export type SchedulePageId = 'board' | 'schedule';
export type ScheduleViewId = 'agenda' | 'calendar' | 'timeline';

export interface ScheduleNavigationState {
  activePage: SchedulePageId;
  scheduleView: ScheduleViewId;
  savedBoardScrollY: number;
}

export function createScheduleNavigationState(): ScheduleNavigationState {
  return {
    activePage: 'board',
    scheduleView: 'agenda',
    savedBoardScrollY: 0,
  };
}

export function captureBoardScrollY(state: ScheduleNavigationState): void {
  if (typeof window !== 'undefined' && typeof window.scrollY === 'number') {
    state.savedBoardScrollY = Math.max(0, window.scrollY);
  }
}

export function restoreBoardScrollY(state: ScheduleNavigationState): void {
  if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') {
    return;
  }
  const top = state.savedBoardScrollY;
  const apply = () => {
    window.scrollTo({ top, behavior: 'auto' });
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => apply());
  } else {
    apply();
  }
}

export interface ScheduleNavBarOptions {
  activePage: SchedulePageId;
  onSelectPage: (page: SchedulePageId) => void;
}

export function createScheduleNavBar(
  initialOptions: ScheduleNavBarOptions,
): {
  element: HTMLElement;
  update: (next: ScheduleNavBarOptions) => void;
} {
  const nav = document.createElement('nav');
  nav.className = 'zj-view-nav';
  nav.setAttribute('aria-label', '视图切换');

  let current = initialOptions;

  const render = (): void => {
    const active = getActiveFocusElement();
    const focusedPage =
      active && typeof nav.contains === 'function' && nav.contains(active)
        ? active.dataset.page ?? null
        : null;
    nav.innerHTML = '';
    const pages = [
      { id: 'board', label: '岗位', icon: 'board' },
      { id: 'schedule', label: '日程', icon: 'calendar' },
    ] as const;

    for (const item of pages) {
      const active = current.activePage === item.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `zj-view-tab${active ? ' is-active' : ''}`;
      btn.dataset.action = 'switch-view';
      btn.dataset.page = item.id;
      btn.setAttribute('aria-current', active ? 'page' : 'false');
      btn.append(createIcon(item.icon), document.createTextNode(item.label));
      btn.addEventListener('click', () => {
        current.onSelectPage(item.id);
      });
      nav.append(btn);
    }

    if (focusedPage) {
      const target =
        nav.querySelector<HTMLButtonElement>(
          `[data-page="${CSS.escape(focusedPage)}"]`,
        ) ?? nav.querySelector<HTMLButtonElement>('.zj-view-tab.is-active');
      target?.focus({ preventScroll: true });
    }
  };

  render();

  return {
    element: nav,
    update(next) {
      current = next;
      render();
    },
  };
}

export function createScheduleViewSwitcher(
  active: ScheduleViewId,
  select: (view: ScheduleViewId) => void,
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'zj-schedule-switcher';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '日程视图');
  for (const [id, label] of [
    ['agenda', '近期安排'], ['calendar', '月历'], ['timeline', '日期轴'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.scheduleView = id;
    button.dataset.focusKey = `schedule:${id}`;
    button.setAttribute('aria-pressed', String(active === id));
    button.textContent = label;
    button.addEventListener('click', () => select(id));
    group.append(button);
  }
  return group;
}

export interface LocateTimerRef {
  timer: ReturnType<typeof setTimeout> | null;
}

export function clearLocatedHighlight(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('.is-located').forEach((el) => {
    el.classList.remove('is-located');
    delete el.dataset.located;
  });
}

/**
 * Scrolls to and transiently highlights the source job card and step node
 * when returning from Calendar or cross-job Timeline views.
 */
export function locateJobAndStep(
  container: HTMLElement,
  jobId: string,
  stepId: string,
  timerRef: LocateTimerRef,
): boolean {
  if (timerRef.timer !== null) {
    clearTimeout(timerRef.timer);
    timerRef.timer = null;
  }
  clearLocatedHighlight(container);

  const cardEl = container.querySelector<HTMLElement>(
    `[data-job-id="${CSS.escape(jobId)}"]`,
  );
  if (!cardEl) return false;

  cardEl.classList.add('is-located');
  cardEl.dataset.located = 'true';
  if (typeof cardEl.scrollIntoView === 'function') {
    cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  const stepEl = cardEl.querySelector<HTMLElement>(
    `[data-step-id="${CSS.escape(stepId)}"]`,
  );
  if (stepEl) {
    stepEl.classList.add('is-located');
    stepEl.dataset.located = 'true';
    const timelineShell = stepEl.closest<TimelineShellElement>('.zj-timeline-shell');
    const locatedByTimeline = timelineShell?.__zjLocateStep?.(stepId, false) ?? false;
    if (!locatedByTimeline && typeof stepEl.scrollIntoView === 'function') {
      stepEl.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    }
    const stepBtn = stepEl.querySelector<HTMLButtonElement>('[data-action="edit-step"]');
    stepBtn?.focus({ preventScroll: true });
  }

  timerRef.timer = setTimeout(() => {
    clearLocatedHighlight(container);
    timerRef.timer = null;
  }, 2000);

  return true;
}
