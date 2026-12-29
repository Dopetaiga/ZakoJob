import { isFollowingUp } from './derive.ts';
import type { Job, JobProfile } from './types.ts';

export interface JobMatchHint extends Pick<JobProfile, 'postingUrl' | 'company' | 'position'> {
  jobId?: string;
}

export interface JobMatch {
  kind: 'matched' | 'none' | 'ambiguous' | 'ended' | 'conflict';
  candidates: Job[];
}

function normalizeName(value?: string): string {
  return value?.trim().toLowerCase() ?? '';
}

function parsePostingUrl(value?: string): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url;
  } catch {
    return;
  }
}

/** 招聘首页本身不能标识岗位。完整地址保留大小写敏感的路径、查询参数和片段。 */
function identifiesPosting(url: URL): boolean {
  if (!/^\/(?:(?:jobs?|careers?|positions?|recruitment|index\.html?)\/?)?$/i.test(url.pathname)) {
    return true;
  }
  const identifier = /^(?:(?:job|position|post|posting|requisition|req)[_-]?)?(?:id|code|no|number)$|^(?:job|position|posting)$/i;
  return [...url.searchParams].some(([key, value]) => identifier.test(key) && value.trim())
    || /^#\/.+/.test(url.hash);
}

function selectFollowingJobs(candidates: Job[]): JobMatch {
  const active = candidates.filter(isFollowingUp);
  if (!active.length) return { kind: 'ended', candidates };
  return { kind: active.length === 1 ? 'matched' : 'ambiguous', candidates: active };
}

/** 只读核对完整看板。指定 ID 失效或证据矛盾时，调用方不得按零匹配自动新建。 */
export function matchJob(jobs: readonly Job[], hint: JobMatchHint): JobMatch {
  const company = normalizeName(hint.company);
  const position = normalizeName(hint.position);
  const url = parsePostingUrl(hint.postingUrl);
  const specificUrl = url && identifiesPosting(url);
  const byId = hint.jobId === undefined ? undefined : jobs.find(job => job.id === hint.jobId);
  if (hint.jobId !== undefined && !byId) return { kind: 'conflict', candidates: [] };
  if (hint.postingUrl !== undefined && !url) {
    return { kind: 'conflict', candidates: byId ? [byId] : [] };
  }

  const linked: Job[] = [];
  const named = new Set<Job>();
  const partial: Job[] = [];
  const conflicts = new Set<Job>();
  for (const job of jobs) {
    const savedCompany = normalizeName(job.profile.company);
    const savedPosition = normalizeName(job.profile.position);
    const sameUrl = url && url.href === parsePostingUrl(job.profile.postingUrl)?.href;
    const sameCompany = company && company === savedCompany;
    const samePosition = position && position === savedPosition;
    if (sameUrl && specificUrl) linked.push(job);
    if (sameCompany && samePosition) named.add(job);
    if ((sameCompany && !position) || (samePosition && !company) || sameUrl) partial.push(job);
    if ((company && savedCompany && !sameCompany) ||
        (position && savedPosition && !samePosition) ||
        (url && job.profile.postingUrl && !sameUrl)) {
      conflicts.add(job);
    }
  }

  // ID 可以区分同名申请，但不能用另一份申请的链接或资料填入本份空缺。
  if (byId) {
    if (conflicts.has(byId) || (linked.length && !linked.includes(byId)) ||
        (named.size && !named.has(byId))) {
      return { kind: 'conflict', candidates: [byId] };
    }
    return selectFollowingJobs([byId]);
  }

  // 两组证据都有命中时，须共同指向同一份申请。
  const candidates = linked.length ? linked : [...named];
  if (!candidates.length) {
    return { kind: partial.length ? 'ambiguous' : 'none', candidates: partial };
  }
  const supported = named.size ? candidates.filter(job => named.has(job)) : candidates;
  const consistent = supported.filter(job => !conflicts.has(job));
  if (!consistent.length) {
    return { kind: 'conflict', candidates: [...new Set([...linked, ...named])] };
  }
  // 多份申请有相同的正向证据时，不能仅凭其中一份缺资料就选中它。
  const active = supported.filter(isFollowingUp);
  if (active.length > 1) return { kind: 'ambiguous', candidates: active };
  return selectFollowingJobs(consistent);
}
