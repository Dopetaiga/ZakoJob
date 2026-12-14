import {
  formatUrlDisplay,
  getJobDisplayName,
  getResultLabel,
  isLinkOnlyJob,
  sanitizeHttpUrl,
} from '../format.ts';
import { createIcon } from '../icons.ts';
import type { JobBoardCallbacks, JobCardData } from '../types';

function createCompanyMark(company: string): HTMLElement {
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
  link.append(document.createTextNode(formatUrlDisplay(url)), createIcon('arrow-up-right'));
  return link;
}

export function createJobIdentity(
  job: JobCardData,
  device: 'desktop' | 'mobile',
  callbacks?: JobBoardCallbacks,
): HTMLElement {
  const mobile = device === 'mobile';
  const displayName = getJobDisplayName(job);
  const linkOnly = isLinkOnlyJob(job);
  const safeUrl = sanitizeHttpUrl(job.url);
  const identity = document.createElement('div');
  identity.className = mobile ? 'zj-mobile-header' : 'zj-desktop-identity';
  const heading = document.createElement('div');
  heading.className = mobile ? 'zj-mobile-heading' : 'zj-desktop-heading';
  const line = document.createElement('div');
  line.className = 'zj-company-line';

  if (linkOnly && job.url) {
    if (safeUrl) {
      line.append(createJobLink(safeUrl, 'zj-link-primary'));
    } else {
      const text = document.createElement('span');
      text.className = 'zj-link-primary';
      text.textContent = formatUrlDisplay(job.url);
      line.append(text);
    }
  } else {
    const company = document.createElement('h2');
    company.className = mobile ? 'zj-mobile-company' : 'zj-company-name';
    company.textContent = job.company.trim() || '公司待补充';
    line.append(company);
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
  if (!mobile) line.append(star);

  if (job.result) {
    const badge = document.createElement('span');
    badge.className = `zj-result-badge${job.result === 'declined' ? ' is-declined' : ''}`;
    badge.textContent = getResultLabel(job.result);
    line.append(badge);
  }
  if (callbacks?.onRequestEditDetails && (!job.company.trim() || !job.position.trim())) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'zj-title-edit-btn is-supplement-highlight';
    edit.dataset.action = 'edit-details';
    edit.setAttribute('aria-label', `补资料 · ${displayName}`);
    edit.textContent = '补资料';
    edit.addEventListener('click', () => callbacks.onRequestEditDetails?.(job));
    line.append(edit);
  }
  heading.append(line);

  if (!linkOnly) {
    const role = document.createElement('p');
    role.className = mobile ? 'zj-mobile-role' : 'zj-role-desktop';
    role.textContent = job.position.trim() || '职位待补充';
    heading.append(role);
  }
  const meta = document.createElement('div');
  meta.className = 'zj-meta-line';
  const details = [job.location?.trim(), job.salary?.trim()].filter(Boolean);
  if (details.length) {
    const text = document.createElement('span');
    text.textContent = details.join(' · ');
    meta.append(text);
  }
  if (!linkOnly && safeUrl) meta.append(createJobLink(safeUrl, 'zj-inline-link'));
  if (job.jd?.trim() && callbacks?.onInspectDetails) {
    const inspect = document.createElement('button');
    inspect.type = 'button';
    inspect.className = 'zj-text-btn';
    inspect.dataset.action = 'inspect-details';
    inspect.textContent = '查看 JD';
    inspect.addEventListener('click', () => callbacks.onInspectDetails?.(job));
    meta.append(inspect);
  }
  if (meta.childNodes.length) heading.append(meta);
  identity.append(createCompanyMark(job.company), heading);
  if (mobile) identity.append(star);
  return identity;
}
