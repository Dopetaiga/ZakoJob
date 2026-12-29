import { deriveUpcomingAgenda } from '../format';
import type { AgendaItem, BoardHandle, InvitationCallbacks, JobCardData } from '../types';
import { createInvitationButton } from './invitation-button.ts';
import { setTimeText } from './time-text.ts';

export interface AgendaSectionOptions {
  jobs: readonly JobCardData[];
  onSelectJob?: (jobId: string, stepId: string) => void;
  invitations?: InvitationCallbacks;
}

export function createAgendaSection(
  initialOptions: AgendaSectionOptions,
): BoardHandle<AgendaSectionOptions> {
  const root = document.createElement('section');
  root.className = 'zj-ui-scope zj-agenda-section';
  root.setAttribute('aria-label', '近期安排');

  let current = initialOptions;

  const renderItem = (item: AgendaItem, position: string): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'zj-agenda-row';
    if (item.kind === 'interview') {
      row.classList.add('is-interview');
    } else {
      row.classList.add('is-deadline');
    }
    row.dataset.jobId = item.jobId;
    row.dataset.stepId = item.stepId;

    const entry = document.createElement(current.onSelectJob ? 'button' : 'div');
    entry.className = 'zj-agenda-entry';
    const label = [item.title, position, item.subtitle, item.timeText].filter(Boolean).join(' · ');
    if (entry instanceof HTMLButtonElement) {
      entry.type = 'button';
      entry.classList.add('zj-agenda-title-btn');
      entry.dataset.action = 'locate-schedule-event';
      entry.dataset.jobId = item.jobId;
      entry.dataset.stepId = item.stepId;
      entry.dataset.focusKey = `agenda:${item.jobId}:${item.stepId}`;
      entry.setAttribute('aria-label', `定位${label}`);
      entry.addEventListener('click', () => current.onSelectJob?.(item.jobId, item.stepId));
    }

    const dot = document.createElement('span');
    dot.className = 'zj-agenda-dot';
    dot.setAttribute('aria-hidden', 'true');

    const info = document.createElement('span');
    info.className = 'zj-agenda-info';

    const titleEl = document.createElement('span');
    titleEl.className = 'zj-agenda-title';
    titleEl.textContent = item.title;

    const sub = document.createElement('span');
    sub.className = 'zj-agenda-sub';
    sub.textContent = item.subtitle;

    info.append(titleEl);
    if (position) {
      const role = document.createElement('span');
      role.className = 'zj-agenda-position';
      role.textContent = position;
      info.append(role);
    }
    info.append(sub);

    const timeEl = document.createElement(
      item.kind === 'interview' ? 'strong' : 'span',
    );
    timeEl.className = 'zj-agenda-time';
    setTimeText(timeEl, item.timeText);

    entry.append(dot, info, timeEl);
    row.append(entry);
    if (item.kind === 'interview') {
      const invitation = createInvitationButton(item.jobId, item.stepId, label, current.invitations);
      if (invitation) {
        invitation.dataset.focusKey = `agenda-invitation:${item.jobId}:${item.stepId}`;
        row.append(invitation);
      }
    }
    return row;
  };

  const render = (): void => {
    root.innerHTML = '';
    const items = deriveUpcomingAgenda(current.jobs);

    const panel = document.createElement('div');
    panel.className = 'zj-agenda-panel';

    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'zj-agenda-empty';
      empty.textContent = '暂无安排';
      panel.append(empty);
    } else {
      const positions = new Map(current.jobs.map(job => [job.id, job.company.trim() && job.position.trim()]));
      for (const item of items) panel.append(renderItem(item, positions.get(item.jobId) ?? ''));
    }

    root.append(panel);
  };

  render();

  return {
    element: root,
    update(next) {
      current = next;
      render();
    },
    destroy() {
      root.remove();
    },
  };
}
