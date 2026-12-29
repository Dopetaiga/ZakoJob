import { captureFocusKey, restoreFocusKey } from '../focus.ts';
import { getDisplayTime, getJobDisplayName, getLatestStep, getLocalTimeZone, getResultLabel, sortJobsByStar } from '../format.ts';
import { createIcon } from '../icons.ts';
import { listScheduleEvents, type ScheduleEvent } from '../schedule-events.ts';
import type { InvitationCallbacks, JobCardData } from '../types.ts';
import { createInvitationButton } from './invitation-button.ts';

export interface ScheduleViewState {
  invitations?: InvitationCallbacks;
  today: string;
  calendarMonth: string;
  selectedDate: string;
  timelineWindowStart: string;
  timelineSpanDays: number;
  timelineScrollLeft: number | null;
  /** 跨岗位时间线是否隐藏已结束（已挂 / 已拒）岗位；默认 true。 */
  hideEndedInTimeline: boolean;
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const DEFAULT_TIMELINE_SPAN_DAYS = 21;
const DEFAULT_TIMELINE_PAST_OFFSET = 7;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateKey(dateKey: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function addDays(dateKey: string, deltaDays: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + deltaDays);
  return formatLocalDateKey(d);
}

function shiftMonth(monthKey: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  const year = match ? Number(match[1]) : new Date().getFullYear();
  const month = match ? Number(match[2]) - 1 : new Date().getMonth();
  const d = new Date(year, month + deltaMonths, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function formatMonthHeading(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  return `${Number(match[1])}年${Number(match[2])}月`;
}

function formatDayHeading(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const d = parseDateKey(dateKey);
  const weekday = WEEKDAY_NAMES[d.getDay()] ?? '';
  return `${Number(match[2])}月${Number(match[3])}日 ${weekday}`.trim();
}

function formatShortDate(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  return `${Number(match[2])}/${Number(match[3])}`;
}

type DisplayEvent = Omit<ScheduleEvent, 'timeZone'> & ReturnType<typeof getDisplayTime>;

function listDisplayEvents(jobs: readonly JobCardData[], activeOnly = false): DisplayEvent[] {
  const zone = getLocalTimeZone();
  return listScheduleEvents(jobs, { activeOnly }).map(({ date, time, timeZone, ...event }) => {
    const display = getDisplayTime({ precision: time ? 'datetime' : 'date', date, time, timeZone }, zone);
    return { ...event, ...display };
  });
}

function sortEventsForDay(events: readonly DisplayEvent[]): DisplayEvent[] {
  return [...events].sort((a, b) => a.sortKey - b.sortKey);
}

function appendTimeNote(parent: HTMLElement, event: DisplayEvent): void {
  if (!event.note) return;
  const note = document.createElement('span');
  note.className = 'zj-schedule-time-note';
  // 窄日期列优先在时区的分隔符处折行，保留原始文本供复制。
  for (const [index, part] of event.note.split('/').entries()) {
    if (index > 0) note.append(document.createTextNode('/'), document.createElement('wbr'));
    note.append(document.createTextNode(part));
  }
  parent.append(note);
}

function getEventKindTone(event: ScheduleEvent): 'interview' | 'deadline' {
  return event.kind === 'interview' ? 'interview' : 'deadline';
}

function formatCalendarEventSummary(event: ScheduleEvent): string {
  if (event.kind === 'assessment') return '笔试截止';
  if (event.kind === 'offer') return '书面 Offer · 答复截至';
  return event.label;
}

/** 按岗位和场次分别绑定两个平级按钮，读屏名称沿用列表信息。 */
function appendEventActions(
  entry: HTMLElement, locate: HTMLButtonElement, event: DisplayEvent, name: string,
  onSelect: (jobId: string, stepId: string) => void, invitations?: InvitationCallbacks, status = event.status,
): void {
  const label = [
    name, event.company && event.position, event.label, status, event.date, event.time, event.note,
  ].filter(Boolean).join(' · ');
  locate.dataset.action = 'locate-schedule-event';
  locate.dataset.jobId = event.jobId;
  locate.dataset.stepId = event.stepId;
  locate.setAttribute('aria-label', `定位${label}`);
  locate.addEventListener('click', () => onSelect(event.jobId, event.stepId));
  entry.append(locate);
  if (event.kind !== 'interview') return;
  const invitation = createInvitationButton(event.jobId, event.stepId, label, invitations);
  if (!invitation) return;
  invitation.dataset.focusKey = `${locate.dataset.focusKey}:invitation`;
  entry.append(invitation);
}

export function createScheduleViewState(today: Date = new Date()): ScheduleViewState {
  const todayKey = formatLocalDateKey(today);
  return {
    today: todayKey,
    calendarMonth: todayKey.slice(0, 7),
    selectedDate: todayKey,
    timelineWindowStart: addDays(todayKey, -DEFAULT_TIMELINE_PAST_OFFSET),
    timelineScrollLeft: null,
    timelineSpanDays: DEFAULT_TIMELINE_SPAN_DAYS,
    hideEndedInTimeline: true,
  };
}

/**
 * Renders interactive monthly Calendar view reading active scheduled/deadline events from jobs.
 * Supports previous/next month, jumping to today, inspecting full day agenda, and locating source cards/nodes.
 */
export function createCalendarView(
  jobs: readonly JobCardData[],
  state: ScheduleViewState,
  onSelect: (jobId: string, stepId: string) => void,
  placement: 'page' | 'sidebar' = 'page',
): HTMLElement {
  const root = document.createElement('section');
  root.className = 'zj-calendar-view';
  if (placement === 'sidebar') root.classList.add('is-sidebar');
  root.setAttribute('aria-label', '岗位月历');

  const activeEvents = listDisplayEvents(jobs, true);
  const eventsByDate = new Map<string, DisplayEvent[]>();
  for (const ev of activeEvents) {
    const list = eventsByDate.get(ev.date) ?? [];
    list.push(ev);
    eventsByDate.set(ev.date, list);
  }

  const jobNameById = new Map<string, string>();
  for (const job of jobs) {
    jobNameById.set(job.id, getJobDisplayName(job));
  }

  const render = (): void => {
    const activeFocusKey = captureFocusKey(root);
    root.innerHTML = '';

    // Header
    const head = document.createElement('div');
    head.className = 'zj-cal-head';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'zj-cal-title-group';
    const title = document.createElement('h2');
    title.className = 'zj-cal-title';
    title.textContent = formatMonthHeading(state.calendarMonth);
    const activeCount = document.createElement('span');
    activeCount.className = 'zj-cal-subtitle';
    activeCount.textContent = `${activeEvents.length} 项待跟进`;
    titleGroup.append(title, activeCount);

    const controls = document.createElement('div');
    controls.className = 'zj-cal-controls';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'zj-schedule-nav-btn';
    prevBtn.dataset.action = 'calendar-prev-month';
    prevBtn.dataset.focusKey = 'cal-prev';
    prevBtn.setAttribute('aria-label', '上个月');
    prevBtn.append(createIcon('chevron-left'));
    prevBtn.addEventListener('click', () => {
      state.calendarMonth = shiftMonth(state.calendarMonth, -1);
      if (!state.selectedDate.startsWith(state.calendarMonth)) {
        state.selectedDate = `${state.calendarMonth}-01`;
      }
      render();
    });

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'zj-schedule-nav-btn';
    todayBtn.dataset.action = 'calendar-today';
    todayBtn.dataset.focusKey = 'cal-today';
    todayBtn.textContent = '今天';
    todayBtn.addEventListener('click', () => {
      state.calendarMonth = state.today.slice(0, 7);
      state.selectedDate = state.today;
      render();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'zj-schedule-nav-btn';
    nextBtn.dataset.action = 'calendar-next-month';
    nextBtn.dataset.focusKey = 'cal-next';
    nextBtn.setAttribute('aria-label', '下个月');
    nextBtn.append(createIcon('chevron-right'));
    nextBtn.addEventListener('click', () => {
      state.calendarMonth = shiftMonth(state.calendarMonth, 1);
      if (!state.selectedDate.startsWith(state.calendarMonth)) {
        state.selectedDate = `${state.calendarMonth}-01`;
      }
      render();
    });

    controls.append(prevBtn, todayBtn, nextBtn);
    head.append(titleGroup, controls);

    // Calendar days grid (with ARIA grid -> row -> columnheader/gridcell structure)
    const match = /^(\d{4})-(\d{2})$/.exec(state.calendarMonth);
    const year = match ? Number(match[1]) : new Date().getFullYear();
    const monthIndex = match ? Number(match[2]) - 1 : new Date().getMonth();
    const firstOfMonth = new Date(year, monthIndex, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    const gridStart = addDays(`${state.calendarMonth}-01`, -startOffset);

    const grid = document.createElement('div');
    grid.className = 'zj-cal-grid';
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-label', `${formatMonthHeading(state.calendarMonth)}安排`);

    const weekdaysRow = document.createElement('div');
    weekdaysRow.className = 'zj-cal-weekdays';
    weekdaysRow.setAttribute('role', 'row');
    for (const label of WEEKDAY_HEADERS) {
      const span = document.createElement('span');
      span.setAttribute('role', 'columnheader');
      span.textContent = label;
      weekdaysRow.append(span);
    }
    grid.append(weekdaysRow);

    for (let weekStart = 0; weekStart < totalCells; weekStart += 7) {
      const weekRow = document.createElement('div');
      weekRow.className = 'zj-cal-row';
      weekRow.setAttribute('role', 'row');

      for (let col = 0; col < 7; col += 1) {
        const i = weekStart + col;
        const dateKey = addDays(gridStart, i);
        const dayEvents = sortEventsForDay(eventsByDate.get(dateKey) ?? []);
        const isOutside = !dateKey.startsWith(state.calendarMonth);
        const isToday = dateKey === state.today;
        const isSelected = dateKey === state.selectedDate;

        const cellWrap = document.createElement('div');
        cellWrap.className = 'zj-cal-gridcell';
        cellWrap.setAttribute('role', 'gridcell');
        cellWrap.setAttribute('aria-selected', String(isSelected));

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'zj-cal-cell';
        if (isOutside) cell.classList.add('is-outside');
        if (isToday) {
          cell.classList.add('is-today');
          cell.setAttribute('aria-current', 'date');
        }
        if (isSelected) cell.classList.add('is-selected');
        cell.dataset.date = dateKey;
        cell.dataset.focusKey = `cal-day:${dateKey}`;
        cell.setAttribute('aria-pressed', String(isSelected));
        cell.setAttribute(
          'aria-label',
          dayEvents.length > 0
            ? `${dateKey}，${dayEvents.length} 项安排`
            : `${dateKey}，无安排`,
        );
        cell.addEventListener('click', () => {
          state.selectedDate = dateKey;
          if (!dateKey.startsWith(state.calendarMonth)) {
            state.calendarMonth = dateKey.slice(0, 7);
          }
          render();
        });

        const top = document.createElement('div');
        top.className = 'zj-cal-cell-top';
        const dayNum = document.createElement('span');
        dayNum.className = 'zj-cal-day-num';
        dayNum.textContent = String(Number(dateKey.slice(8, 10)));
        top.append(dayNum);
        cell.append(top);

        if (dayEvents.length > 0) {
          const chipList = document.createElement('div');
          chipList.className = 'zj-cal-cell-events';
          const visibleLimit = 2;
          for (const ev of dayEvents.slice(0, visibleLimit)) {
            const chip = document.createElement('span');
            const tone = getEventKindTone(ev);
            chip.className = `zj-cal-chip is-${tone}`;
            const name = jobNameById.get(ev.jobId) || ev.company || ev.position || '岗位';
            chip.textContent = `${name} · ${ev.label}`;
            chipList.append(chip);
          }
          if (dayEvents.length > visibleLimit) {
            const more = document.createElement('span');
            more.className = 'zj-cal-more';
            more.textContent = `+${dayEvents.length - visibleLimit} 项`;
            chipList.append(more);
          }
          cell.append(chipList);

          const dots = document.createElement('div');
          dots.className = 'zj-cal-cell-dots';
          for (const ev of dayEvents.slice(0, 3)) {
            const dot = document.createElement('span');
            dot.className = `zj-cal-dot is-${getEventKindTone(ev)}`;
            dots.append(dot);
          }
          if (dayEvents.length > 3) {
            const cnt = document.createElement('span');
            cnt.className = 'zj-cal-dot-count';
            cnt.textContent = `+${dayEvents.length - 3}`;
            dots.append(cnt);
          }
          cell.append(dots);
        }

        cellWrap.append(cell);
        weekRow.append(cellWrap);
      }

      grid.append(weekRow);
    }

    // Selected-day full agenda list
    const agenda = document.createElement('section');
    agenda.className = 'zj-cal-agenda';
    agenda.setAttribute('aria-label', `${state.selectedDate} 安排清单`);

    const selectedEvents = sortEventsForDay(eventsByDate.get(state.selectedDate) ?? []);
    const agendaHead = document.createElement('div');
    agendaHead.className = 'zj-cal-agenda-head';
    const agendaTitle = document.createElement('h2');
    agendaTitle.className = 'zj-cal-agenda-title';
    const dayHeading = formatDayHeading(state.selectedDate);
    const selectedToday = state.selectedDate === state.today;
    agendaTitle.textContent = selectedToday ? '今天的安排' : dayHeading;
    const agendaCount = document.createElement('span');
    agendaCount.className = 'zj-cal-agenda-count';
    agendaCount.textContent = selectedToday
      ? `${dayHeading} · ${selectedEvents.length} 项`
      : `${selectedEvents.length} 项安排`;
    agendaHead.append(agendaTitle, agendaCount);
    agenda.append(agendaHead);

    if (selectedEvents.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'zj-cal-agenda-empty';
      empty.textContent = '当日暂无待跟进的面试或截止安排。';
      agenda.append(empty);
    } else {
      const list = document.createElement('div');
      list.className = 'zj-cal-agenda-list';
      for (const ev of selectedEvents) {
        const entry = document.createElement('div');
        entry.className = `zj-schedule-event is-${getEventKindTone(ev)}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `zj-schedule-event-btn is-${getEventKindTone(ev)}`;
        btn.dataset.focusKey = `cal-ev:${ev.jobId}:${ev.stepId}`;

        const main = document.createElement('span');
        main.className = 'zj-schedule-event-main';
        const companyEl = document.createElement('span');
        companyEl.className = 'zj-schedule-event-company';
        const displayName = jobNameById.get(ev.jobId) || ev.company || ev.position || '未命名岗位';
        companyEl.textContent = displayName;
        main.append(companyEl);
        if (ev.company.trim() && ev.position.trim()) {
          const position = document.createElement('span');
          position.className = 'zj-schedule-event-position';
          position.textContent = ev.position.trim();
          main.append(position);
        }
        appendTimeNote(main, ev);
        const kindEl = document.createElement('span');
        kindEl.className = 'zj-schedule-event-kind';
        kindEl.textContent = formatCalendarEventSummary(ev);

        const timeEl = document.createElement('span');
        timeEl.className = 'zj-schedule-event-time';
        timeEl.textContent = ev.time ? ev.time : '';

        const track = document.createElement('span');
        track.className = 'zj-schedule-event-track';
        track.setAttribute('aria-hidden', 'true');
        entry.append(track);
        btn.append(timeEl, main, kindEl);
        appendEventActions(entry, btn, ev, displayName, onSelect, state.invitations);
        list.append(entry);
      }
      agenda.append(list);
    }

    // Keep the month grid above the selected-day agenda in natural reading order.
    root.append(head, grid, agenda);
    restoreFocusKey(
      root,
      activeFocusKey,
      `.zj-cal-cell[data-date="${CSS.escape(state.selectedDate)}"]`,
    );
  };

  render();
  return root;
}

/**
 * Renders cross-job shared-date-axis timeline view:
 * - One row per job with dated steps (plus quick-jump chips for jobs without dates)
 * - Equidistant natural day columns with sticky job label column and "today" marker
 * - Shows both past/completed/ended and upcoming events with clear visual status differentiation
 */
export function createScheduleTimelineView(
  jobs: readonly JobCardData[],
  state: ScheduleViewState,
  onSelect: (jobId: string, stepId: string) => void,
): HTMLElement {
  const root = document.createElement('section');
  root.className = 'zj-schedule-timeline-view';
  root.setAttribute('aria-label', '跨岗位时间线');

  const allEvents = listDisplayEvents(jobs);
  const eventsByJobAndDate = new Map<string, Map<string, DisplayEvent[]>>();
  for (const ev of allEvents) {
    let byDate = eventsByJobAndDate.get(ev.jobId);
    if (!byDate) {
      byDate = new Map();
      eventsByJobAndDate.set(ev.jobId, byDate);
    }
    const list = byDate.get(ev.date) ?? [];
    list.push(ev);
    byDate.set(ev.date, list);
  }

  const orderedJobs = sortJobsByStar(jobs);
  const hasEndedJobs = orderedJobs.some((j) => j.result !== null);

  const render = (centerDate = false, anchorDate = state.today): void => {
    const activeFocusKey = captureFocusKey(root);
    root.innerHTML = '';

    const visibleJobs = state.hideEndedInTimeline
      ? orderedJobs.filter((j) => j.result === null)
      : orderedJobs;
    const datedJobs = visibleJobs.filter((j) => eventsByJobAndDate.has(j.id));
    const undatedJobs = visibleJobs.filter((j) => !eventsByJobAndDate.has(j.id));

    const spanDays = Math.max(7, state.timelineSpanDays || DEFAULT_TIMELINE_SPAN_DAYS);
    const days: string[] = [];
    for (let i = 0; i < spanDays; i += 1) {
      days.push(addDays(state.timelineWindowStart, i));
    }
    const rangeEnd = days[days.length - 1]!;

    // Header
    const head = document.createElement('div');
    head.className = 'zj-st-head';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'zj-st-title-group';
    const title = document.createElement('h2');
    title.className = 'zj-st-title';
    title.textContent = '跨岗位日程轴';
    const range = document.createElement('span');
    range.className = 'zj-st-range';
    range.textContent = `${state.timelineWindowStart} 至 ${rangeEnd}`;
    titleGroup.append(title, range);

    const controls = document.createElement('div');
    controls.className = 'zj-st-controls';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'zj-schedule-nav-btn';
    prevBtn.dataset.action = 'timeline-prev-range';
    prevBtn.dataset.focusKey = 'st-prev';
    prevBtn.append(createIcon('chevron-left'), document.createTextNode('较早'));
    prevBtn.addEventListener('click', () => {
      state.timelineWindowStart = addDays(state.timelineWindowStart, -7);
      render(false);
    });

    const todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'zj-schedule-nav-btn';
    todayBtn.dataset.action = 'timeline-today';
    todayBtn.dataset.focusKey = 'st-today';
    todayBtn.textContent = '今天';
    todayBtn.addEventListener('click', () => {
      state.timelineWindowStart = addDays(state.today, -DEFAULT_TIMELINE_PAST_OFFSET);
      render(true);
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'zj-schedule-nav-btn';
    nextBtn.dataset.action = 'timeline-next-range';
    nextBtn.dataset.focusKey = 'st-next';
    nextBtn.append(document.createTextNode('较晚'), createIcon('chevron-right'));
    nextBtn.addEventListener('click', () => {
      state.timelineWindowStart = addDays(state.timelineWindowStart, 7);
      render(false);
    });

    if (hasEndedJobs) {
      const toggleEndedBtn = document.createElement('button');
      toggleEndedBtn.type = 'button';
      toggleEndedBtn.className = 'zj-schedule-nav-btn zj-st-toggle-ended';
      toggleEndedBtn.dataset.action = 'timeline-toggle-ended';
      toggleEndedBtn.dataset.focusKey = 'st-toggle-ended';
      const showEnded = !state.hideEndedInTimeline;
      toggleEndedBtn.setAttribute('aria-pressed', showEnded ? 'true' : 'false');
      if (showEnded) toggleEndedBtn.classList.add('is-active');
      toggleEndedBtn.textContent = showEnded ? '隐藏已结束' : '显示已结束';
      toggleEndedBtn.addEventListener('click', () => {
        state.hideEndedInTimeline = !state.hideEndedInTimeline;
        render(false);
      });
      controls.append(toggleEndedBtn);
    }

    controls.append(prevBtn, todayBtn, nextBtn);
    head.append(titleGroup, controls);
    root.append(head);

    if (datedJobs.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'zj-st-empty';
      empty.textContent =
        state.hideEndedInTimeline && hasEndedJobs
          ? '当前跟进中的岗位还没有带具体日期的面试、笔试或 Offer 节点；可点击「显示已结束」查看历史，或在岗位卡中为节点补充日期。'
          : '当前还没有带具体日期的面试、笔试或 Offer 节点；可在岗位卡中为节点补充日期。';
      root.append(empty);
    } else {
      const scroller = document.createElement('div');
      scroller.className = 'zj-st-scroller';
      scroller.tabIndex = 0;
      scroller.setAttribute('role', 'region');
      scroller.setAttribute('aria-label', '跨岗位日期时间轴');

      const axis = document.createElement('div');
      axis.className = 'zj-st-axis';
      axis.style.setProperty('--zj-st-days', String(days.length));

      // Header row
      const headerRow = document.createElement('div');
      headerRow.className = 'zj-st-row zj-st-header-row';
      const labelHead = document.createElement('div');
      labelHead.className = 'zj-st-job-col';
      labelHead.textContent = '岗位';
      headerRow.append(labelHead);

      const dayHeadEls: HTMLElement[] = [];
      for (const day of days) {
        const dayHead = document.createElement('div');
        dayHead.className = 'zj-st-day-head';
        dayHead.dataset.date = day;
        if (day === state.today) {
          dayHead.classList.add('is-today');
        }
        dayHeadEls.push(dayHead);
        const dateLabel = document.createElement('span');
        dateLabel.textContent = formatShortDate(day);
        const weekdayLabel = document.createElement('span');
        weekdayLabel.textContent = WEEKDAY_NAMES[parseDateKey(day).getDay()] ?? '';
        dayHead.append(dateLabel, weekdayLabel);
        if (day === state.today) {
          const badge = document.createElement('span');
          badge.className = 'zj-st-today-badge';
          badge.textContent = '今天';
          dayHead.append(badge);
        }
        headerRow.append(dayHead);
      }
      axis.append(headerRow);

      // Job rows
      const windowStart = days[0]!;
      for (const job of datedJobs) {
        const jobDateMap = eventsByJobAndDate.get(job.id)!;
        const inWindowCount = days.reduce(
          (acc, d) => acc + (jobDateMap.has(d) ? 1 : 0),
          0,
        );

        const row = document.createElement('div');
        row.className = 'zj-st-row';
        if (inWindowCount === 0) {
          row.classList.add('is-out-of-window');
        }
        row.dataset.jobId = job.id;

        const jobCol = document.createElement('div');
        jobCol.className = 'zj-st-job-col';
        const jobBtn = document.createElement('button');
        jobBtn.type = 'button';
        jobBtn.className = 'zj-st-job-btn';
        jobBtn.dataset.focusKey = `st-job:${job.id}`;
        jobBtn.addEventListener('click', () => {
          const fallbackStepId = getLatestStep(job)?.id ?? '';
          onSelect(job.id, fallbackStepId);
        });
        const compEl = document.createElement('span');
        compEl.className = 'zj-st-job-company';
        compEl.textContent = getJobDisplayName(job);
        jobBtn.append(compEl);
        if (job.position.trim()) {
          const roleEl = document.createElement('span');
          roleEl.className = 'zj-st-job-role';
          roleEl.textContent = job.position.trim();
          jobBtn.append(roleEl);
        }
        if (job.result) {
          const resultTag = document.createElement('span');
          resultTag.className = `zj-st-job-result${job.result === 'declined' ? ' is-declined' : ''}`;
          resultTag.textContent = getResultLabel(job.result);
          jobBtn.append(resultTag);
        }
        jobCol.append(jobBtn);

        if (inWindowCount === 0) {
          const allJobEvents = [...jobDateMap.values()].flat();
          const candidateEvents = allJobEvents.some((ev) => ev.active)
            ? allJobEvents.filter((ev) => ev.active)
            : allJobEvents;
          const todayMs = parseDateKey(state.today).getTime();
          let nearestDate = candidateEvents[0]?.date ?? [...jobDateMap.keys()][0]!;
          let bestDist = Infinity;
          for (const ev of candidateEvents) {
            const dist = Math.abs(parseDateKey(ev.date).getTime() - todayMs);
            if (dist < bestDist) {
              bestDist = dist;
              nearestDate = ev.date;
            }
          }
          const isBefore = nearestDate < windowStart;
          const hintBtn = document.createElement('button');
          hintBtn.type = 'button';
          hintBtn.className = 'zj-st-offwindow-btn';
          hintBtn.dataset.action = 'jump-to-offwindow-date';
          hintBtn.dataset.jobId = job.id;
          hintBtn.dataset.targetDate = nearestDate;
          hintBtn.dataset.focusKey = `st-offwindow:${job.id}`;
          hintBtn.textContent = isBefore
            ? `← ${formatShortDate(nearestDate)} 有日程`
            : `${formatShortDate(nearestDate)} 有日程 →`;
          hintBtn.setAttribute(
            'aria-label',
            `${getJobDisplayName(job)}在当前窗口外有日程（${nearestDate}），点击跳转查看`,
          );
          hintBtn.addEventListener('click', () => {
            const halfSpan = Math.floor(spanDays / 2);
            state.timelineWindowStart = addDays(nearestDate, -halfSpan);
            render(true, nearestDate);
          });
          jobCol.append(hintBtn);
        }

        row.append(jobCol);

        for (const day of days) {
          const cell = document.createElement('div');
          cell.className = 'zj-st-day-cell';
          cell.dataset.date = day;
          if (day === state.today) cell.classList.add('is-today');

          const dayEvents = sortEventsForDay(jobDateMap.get(day) ?? []);
          if (dayEvents.length > 0) {
            const stack = document.createElement('div');
            stack.className = 'zj-st-cell-stack';
            for (const ev of dayEvents) {
              const entry = document.createElement('div');
              entry.className = 'zj-st-entry';
              const nodeBtn = document.createElement('button');
              nodeBtn.type = 'button';
              nodeBtn.className = 'zj-st-node';
              nodeBtn.dataset.focusKey = `st-node:${ev.jobId}:${ev.stepId}`;

              if (job.result !== null) {
                nodeBtn.classList.add('is-ended');
              } else if (!ev.active) {
                nodeBtn.classList.add('is-settled');
              } else {
                const tone = getEventKindTone(ev);
                if (tone === 'deadline') nodeBtn.classList.add('is-deadline');
                else nodeBtn.classList.add('is-pending');
              }

              const titleSpan = document.createElement('span');
              titleSpan.className = 'zj-st-node-title';
              titleSpan.textContent = ev.label;
              if (ev.time) {
                const time = document.createElement('span');
                time.className = 'zj-st-node-clock';
                time.textContent = ev.time;
                titleSpan.append(document.createTextNode(' '), time);
              }

              const metaSpan = document.createElement('span');
              metaSpan.className = 'zj-st-node-meta';
              metaSpan.textContent = job.result
                ? `${ev.status} · ${getResultLabel(job.result)}`
                : ev.status;

              nodeBtn.append(titleSpan, metaSpan);
              appendTimeNote(nodeBtn, ev);
              appendEventActions(entry, nodeBtn, ev, getJobDisplayName(job), onSelect, state.invitations, metaSpan.textContent);
              stack.append(entry);
            }
            cell.append(stack);
          }

          row.append(cell);
        }

        axis.append(row);
      }

      scroller.append(axis);
      root.append(scroller);

      scroller.addEventListener('scroll', () => {
        if (scroller.isConnected) state.timelineScrollLeft = scroller.scrollLeft;
      });
      if (centerDate) state.timelineScrollLeft = null;
      const anchor = dayHeadEls[days.indexOf(anchorDate)];
      if (state.timelineScrollLeft !== null) {
        const left = state.timelineScrollLeft;
        const restore = () => { scroller.scrollLeft = left; };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
        else restore();
      } else if (centerDate && anchor) {
        const alignAnchor = () => {
          if (
            scroller.clientWidth > 0 &&
            typeof scroller.getBoundingClientRect === 'function'
          ) {
            const scrollerRect = scroller.getBoundingClientRect();
            const stickyRect = labelHead.getBoundingClientRect();
            const colRect = anchor.getBoundingClientRect();
            if (colRect.width > 0) {
              const visibleAxisWidth = Math.max(0, scrollerRect.right - stickyRect.right);
              const colsBeforeAnchor = Math.max(
                0,
                Math.floor(Math.max(0, visibleAxisWidth - colRect.width) / 2 / colRect.width),
              );
              const anchorIndex = dayHeadEls.indexOf(anchor);
              const anchorHead =
                dayHeadEls[Math.max(0, anchorIndex - colsBeforeAnchor)] ?? anchor;
              const delta = anchorHead.getBoundingClientRect().left - stickyRect.right;
              scroller.scrollLeft = Math.max(0, Math.round(scroller.scrollLeft + delta));
              return;
            }
          }
          if (typeof anchor?.scrollIntoView === 'function') {
            anchor.scrollIntoView({
              behavior: 'auto',
              block: 'nearest',
              inline: 'center',
            });
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => alignAnchor());
        } else {
          alignAnchor();
        }
      }
    }

    if (undatedJobs.length > 0) {
      const undatedWrap = document.createElement('div');
      undatedWrap.className = 'zj-st-undated';
      const label = document.createElement('span');
      label.textContent = '暂无明确日期（回岗位卡查看）：';
      undatedWrap.append(label);
      for (const job of undatedJobs) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'zj-st-undated-chip';
        chip.dataset.action = 'locate-undated-job';
        chip.dataset.jobId = job.id;
        chip.dataset.focusKey = `st-undated:${job.id}`;
        chip.textContent = getJobDisplayName(job);
        chip.addEventListener('click', () => {
          const latestId = getLatestStep(job)?.id ?? '';
          onSelect(job.id, latestId);
        });
        undatedWrap.append(chip);
      }
      root.append(undatedWrap);
    }

    const fallbackSelector =
      activeFocusKey?.startsWith('st-offwindow:')
        ? `.zj-st-node[data-job-id="${CSS.escape(activeFocusKey.slice('st-offwindow:'.length))}"]`
        : undefined;
    restoreFocusKey(root, activeFocusKey, fallbackSelector);
  };

  render(state.timelineScrollLeft === null);
  return root;
}
