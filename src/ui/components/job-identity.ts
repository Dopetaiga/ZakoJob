import {
  formatUrlDisplay,
  getJobDisplayName,
  getResultLabel,
  isLinkOnlyJob,
  sanitizeHttpUrl,
} from '../format.ts';
import { createIcon } from '../icons.ts';
import type { CompanyBoardEntry, JobBoardCallbacks, JobCardData } from '../types';

export function createCompanyMark(company: string): HTMLElement {
  const mark = document.createElement('span');
  mark.className = 'zj-company-mark';
  mark.setAttribute('aria-hidden', 'true');
  const initial = company.trim().match(/[\p{L}\p{N}]/u)?.[0];
  if (initial) {
    mark.textContent = initial;
    const tones = ['clay', 'sage', 'ochre', 'graphite'];
    mark.dataset.tone = tones[initial.codePointAt(0)! % tones.length];
  } else {
    mark.append(createIcon('link'));
  }
  return mark;
}

function createJobLink(url: string, className: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = className;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const label = document.createElement('span');
  const display = formatUrlDisplay(url);
  const separator = display.search(/[/?]/);
  if (separator > 0) {
    label.append(display.slice(0, separator), document.createElement('wbr'), display.slice(separator));
  } else {
    label.textContent = display;
  }
  link.append(label, createIcon('arrow-up-right'));
  return link;
}

export function getJobIdentityLabel(job: JobCardData): string {
  return [job.company.trim(), job.position.trim()].filter(Boolean).join(' · ') ||
    getJobDisplayName(job);
}

export function createJobIdentity(
  job: JobCardData,
  device: 'desktop' | 'mobile',
  callbacks?: JobBoardCallbacks,
): HTMLElement {
  const mobile = device === 'mobile';
  const displayName = getJobIdentityLabel(job);
  const linkOnly = isLinkOnlyJob(job);
  const safeUrl = sanitizeHttpUrl(job.url);
  const identity = document.createElement('div');
  identity.className = mobile ? 'zj-mobile-header' : 'zj-desktop-identity';
  const heading = document.createElement('div');
  heading.className = mobile ? 'zj-mobile-heading' : 'zj-desktop-heading';
  const title = document.createElement('h2');
  title.className = 'zj-job-title';
  const actions = document.createElement('div');
  actions.className = 'zj-identity-actions';

  const inspect = callbacks?.onInspectDetails ? document.createElement('button') : null;
  if (inspect) {
    inspect.type = 'button';
    inspect.dataset.action = 'inspect-details';
    inspect.setAttribute('aria-label', `岗位详情 · ${displayName}`);
    inspect.setAttribute('aria-haspopup', 'dialog');
    inspect.addEventListener('click', () => callbacks?.onInspectDetails?.(job));
  }

  if (linkOnly && job.url) {
    if (safeUrl) {
      title.append(createJobLink(safeUrl, 'zj-link-primary'));
    } else {
      const text = document.createElement('span');
      text.className = 'zj-link-primary';
      text.textContent = formatUrlDisplay(job.url);
      title.append(text);
    }
    if (inspect) {
      inspect.className = 'zj-title-edit-btn';
      inspect.textContent = '详情';
      actions.append(inspect);
    }
  } else {
    const label = inspect ?? document.createElement('span');
    label.className = 'zj-job-label';
    const company = document.createElement('span');
    company.className = mobile ? 'zj-mobile-company' : 'zj-company-name';
    company.textContent = getJobDisplayName(job);
    label.append(company);
    if (job.company.trim() && job.position.trim()) {
      const role = document.createElement('span');
      role.className = mobile ? 'zj-mobile-role' : 'zj-role-desktop';
      role.textContent = job.position.trim();
      label.append(role);
    }
    title.append(label);
  }

  const star = document.createElement('button');
  star.type = 'button';
  star.className = mobile ? 'zj-mobile-star' : 'zj-star-btn';
  if (job.starred) star.classList.add('is-starred');
  star.dataset.action = 'toggle-star';
  star.setAttribute('aria-pressed', String(job.starred));
  star.setAttribute('aria-label', `${job.starred ? '取消星标' : '星标'}${displayName}`);
  star.append(createIcon('star'));
  star.addEventListener('click', () => callbacks?.onToggleStar?.(job, !job.starred));

  if (job.result) {
    const badge = document.createElement('span');
    badge.className = `zj-result-badge${job.result === 'declined' ? ' is-declined' : ''}`;
    badge.textContent = getResultLabel(job.result);
    actions.append(badge);
  }
  if (callbacks?.onRequestEditDetails && (!job.company.trim() || !job.position.trim())) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'zj-title-edit-btn is-supplement-highlight';
    edit.dataset.action = 'edit-details';
    edit.setAttribute('aria-label', `补资料 · ${displayName}`);
    edit.textContent = '补资料';
    edit.addEventListener('click', () => callbacks.onRequestEditDetails?.(job));
    actions.append(edit);
  }
  // 桌面侧栏展开时，给域名留出完整的一行。
  const starBesideLinkActions = linkOnly && !mobile;
  if (starBesideLinkActions) actions.append(star);
  heading.append(title);
  if (actions.children.length) heading.append(actions);
  identity.append(createCompanyMark(job.company), heading);
  if (!starBesideLinkActions) identity.append(star);
  return identity;
}

export interface CompanyGroupElementOptions {
  entry: Extract<CompanyBoardEntry, { kind: 'group' }>;
  expanded: boolean;
  onToggle?: (companyKey: string) => void;
  renderCards: () => HTMLElement[];
}

export function createCompanyGroupElement(
  options: CompanyGroupElementOptions,
): HTMLElement {
  const { entry, expanded, onToggle, renderCards } = options;
  const group = document.createElement('section');
  group.className = 'zj-company-group';
  if (expanded) group.classList.add('is-expanded');
  if (entry.allEnded) group.classList.add('is-ended');
  group.dataset.companyKey = entry.key;
  group.setAttribute('aria-label', `${entry.company}（${entry.jobs.length} 个岗位）`);

  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'zj-company-group-header';
  header.dataset.action = 'toggle-company-group';
  header.dataset.companyKey = entry.key;
  header.dataset.focusKey = `company-group:${entry.key}`;
  header.setAttribute('aria-expanded', String(expanded));
  header.addEventListener('click', () => {
    onToggle?.(entry.key);
  });

  const mark = createCompanyMark(entry.company);

  const main = document.createElement('div');
  main.className = 'zj-company-group-main';

  const titleRow = document.createElement('div');
  titleRow.className = 'zj-company-group-title';

  const name = document.createElement('span');
  name.className = 'zj-company-group-name';
  name.textContent = entry.company;
  titleRow.append(name);

  if (entry.hasStarred) {
    const star = document.createElement('span');
    star.className = 'zj-company-group-star';
    star.title = '含星标岗位';
    const sr = document.createElement('span');
    sr.className = 'zj-sr-only';
    sr.textContent = '含星标岗位';
    star.append(createIcon('star'), sr);
    titleRow.append(star);
  }

  const count = document.createElement('span');
  count.className = 'zj-company-group-count';
  count.textContent = `${entry.jobs.length} 个岗位`;
  titleRow.append(count);

  const summaryParts: string[] = [];
  if (entry.activeCount > 0) summaryParts.push(`${entry.activeCount} 跟进中`);
  if (entry.endedCount > 0) summaryParts.push(`${entry.endedCount} 已结束`);
  const summary = document.createElement('div');
  summary.className = 'zj-company-group-summary';
  summary.textContent = summaryParts.join(' · ');

  main.append(titleRow, summary);

  const chevron = document.createElement('span');
  chevron.className = 'zj-company-group-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  chevron.append(createIcon(expanded ? 'chevron-up' : 'chevron-down'));

  header.append(mark, main, chevron);
  group.append(header);

  if (expanded) {
    const body = document.createElement('div');
    body.className = 'zj-company-group-body';
    body.append(...renderCards());
    group.append(body);
  }

  return group;
}
