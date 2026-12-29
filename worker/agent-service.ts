/** 身份由连接入口核验。所有 Agent 共用这七项操作，网页命令不经此入口。 */
import {
  createJob, isFollowingUp, listJobSchedule, logInterviewStep, matchJob,
  updateAssessmentStep, updateInterviewStep, updateJobProfile, updateOfferStep,
  type Deadline, type FlowNode, type Job, type JobActionFailure, type JobProfile,
} from '../src/domain/index.ts';
import { dispatchJobCommand } from '../src/data/commands.ts';
import { getJob, listJobs, saveAgentJob } from './board.ts';
import {
  AgentInputError, parseCreate, parseJobId, parseLegacyReschedule, parseProgress, parseReschedule,
  parseSchedule, parseSearch, parseUpdate, type AgentStep, type Progress,
} from './agent-input.ts';

type Result = { status: number; body: unknown };

function confirmed(data: object): Result {
  return { status: 200, body: { status: 'confirmed', ...data } };
}

function recorded(job: Job, nodeId?: string): Result {
  return { status: 200, body: { status: 'alreadyRecorded', job, nodeId } };
}

function rejected(status: number, reason: string, message: string): Result {
  return { status, body: { status: 'rejected', failure: { reason, message } } };
}

function conflict(): Result {
  return rejected(409, 'versionConflict', '岗位或候选集合已变化，请重新读取并核对。');
}

function failed(failure: JobActionFailure): Result {
  if (failure.reason === 'versionConflict') return conflict();
  return { status: 400, body: { status: 'rejected', failure } };
}

function review(reason: string, candidates: Job[], details: object = {}): Result {
  const choices = reason === 'ended' ? ['create', 'restoreOnBoard', 'ignore'] : undefined;
  return { status: 409, body: { status: 'needsConfirmation', reason, candidates, choices, ...details } };
}

async function commit(
  db: D1Database, job: Job, previous: Job | null, nodeId?: string, snapshot?: Job[],
): Promise<Result> {
  if (!await saveAgentJob(db, job, previous, snapshot)) return conflict();
  return confirmed({ job, nodeId });
}

function normalize(text?: string) {
  return text?.trim().toLowerCase();
}

function sameUrl(saved: string | undefined, url: string) {
  return Boolean(saved && URL.canParse(saved) && new URL(saved).href === new URL(url).href);
}

async function searchJobs(db: D1Database, args: ReturnType<typeof parseSearch>) {
  const query = normalize(args.query);
  const jobs = (await listJobs(db)).filter(job => {
    const profile = job.profile;
    if (args.includeEnded === false && !isFollowingUp(job)) return false;
    if (args.company && normalize(profile.company) !== normalize(args.company)) return false;
    if (args.position && normalize(profile.position) !== normalize(args.position)) return false;
    if (args.url && !sameUrl(profile.postingUrl, args.url)) return false;
    return !query || Object.values(profile).some(value => normalize(value)?.includes(query));
  });
  return confirmed({ jobs });
}

async function createApplication(db: D1Database, { jobId, input }: ReturnType<typeof parseCreate>) {
  const created = createJob(input, { generateId: () => jobId });
  if (!created.ok) return failed(created.failure);
  const jobs = await listJobs(db);
  const existing = jobs.find(job => job.id === jobId);
  if (existing) {
    const entries = Object.entries(created.job.profile) as [keyof JobProfile, string][];
    if (entries.every(([key, value]) => existing.profile[key] === value)) return recorded(existing);
    return review('idConflict', [existing]);
  }
  const match = matchJob(jobs, created.job.profile);
  if (match.kind !== 'none') return review(match.kind, match.candidates);
  return commit(db, created.job, null, undefined, jobs);
}

async function fillProfile(db: D1Database, { jobId, expectedVersion, patch }: ReturnType<typeof parseUpdate>) {
  const snapshot = patch.company || patch.position || patch.postingUrl ? await listJobs(db) : undefined;
  const job = snapshot ? snapshot.find(candidate => candidate.id === jobId) : await getJob(db, jobId);
  if (!job) return review('notFound', []);
  if (!isFollowingUp(job)) return review('ended', [job]);
  if (job.version !== expectedVersion) return conflict();
  const result = updateJobProfile(job, expectedVersion, patch);
  if (!result.ok) return failed(result.failure);
  const changed = (Object.keys(patch) as (keyof JobProfile)[])
    .filter(key => result.job.profile[key] !== job.profile[key]);
  const differences = changed.filter(key => job.profile[key]?.trim())
    .map(field => ({ field, current: job.profile[field], proposed: result.job.profile[field] }));
  if (differences.length) return review('profileConflict', [job], { differences });
  if (!changed.length) return recorded(job);
  if (snapshot) {
    // 不能把另一份申请的链接或公司与职位组合填入当前空缺。
    const match = matchJob(snapshot, { jobId, ...result.job.profile });
    if (match.kind !== 'matched') return review(match.kind, match.candidates);
  }
  return commit(db, result.job, job, undefined, snapshot);
}

function getTime(step: AgentStep | FlowNode): Deadline | null {
  switch (step.kind) {
    case 'assessment': return step.deadline ?? null;
    case 'interview': return step.scheduledAt ?? null;
    case 'offer': return step.replyDeadline ?? null;
    default: return null;
  }
}

function sameTime(a: Deadline | null, b: Deadline | null): boolean {
  if (!a || !b) return a === b;
  if (a.date !== b.date || a.precision !== b.precision) return false;
  return a.precision === 'date' ||
    (b.precision === 'datetime' && a.time === b.time && a.timeZone === b.timeZone);
}

/** 稳定 ID 相同也须核对岗位和事实。原来未指定轮次时，重试不能按当前历史重新推算。 */
function checkEvent(jobs: Job[], target: Job | undefined, { nodeId, step }: Progress): Result | null {
  const owners = jobs.filter(job => job.flow.some(node => node.id === nodeId));
  if (!owners.length) return null;
  const node = target?.flow.find(node => node.id === nodeId);
  if (owners.length === 1 && target && node && node.kind === step.kind &&
      (step.kind !== 'interview' || (node.kind === 'interview' && Boolean(node.sameRound) === Boolean(step.sameRound) &&
        (!step.round || node.round === step.round.trim()))) &&
      sameTime(getTime(node), getTime(step))) {
    return recorded(target, nodeId);
  }
  return review('eventConflict', owners, { nodeId });
}

/** 转发可能更换来源 ID。只有完整安排和明确轮次足以核实，单独同日、同名或待定交人核对。 */
function checkForward(job: Job, step: AgentStep): Result | null {
  const when = getTime(step);
  const possible = job.flow.filter(node => {
    if (node.kind !== step.kind) return false;
    const saved = getTime(node);
    if (!when || !saved) {
      return !(node.kind === 'interview' && step.kind === 'interview' && step.round && node.round !== step.round.trim());
    }
    if (saved.date !== when.date) return false;
    return saved.precision === 'date' || when.precision === 'date' || saved.time === when.time;
  });
  if (!possible.length) return null;
  const [node] = possible;
  if (possible.length === 1 && when?.precision === 'datetime' && sameTime(getTime(node), when) &&
      (step.kind !== 'interview' || (node.kind === 'interview' && step.round?.trim() === node.round &&
        Boolean(node.sameRound) === Boolean(step.sameRound)))) {
    return recorded(job, node.id);
  }
  return review('possibleDuplicate', [job], { nodeIds: possible.map(node => node.id) });
}

async function recordProgress(db: D1Database, args: Progress): Promise<Result> {
  const jobs = await listJobs(db);
  const match = matchJob(jobs, args);
  const { company, position, postingUrl, newJobId, expectedVersion, nodeId, step } = args;
  const previous = match.kind === 'matched' ? match.candidates[0] : null;
  const replay = checkEvent(jobs, previous ?? (match.kind === 'ended' && match.candidates.length === 1
    ? match.candidates[0] : undefined), args);
  if (replay) return replay;
  let job: Job;
  if (previous) {
    if (expectedVersion === undefined) return review('versionRequired', [previous]);
    if (previous.version !== expectedVersion) return conflict();
    const duplicate = checkForward(previous, step);
    if (duplicate) return duplicate;
    const patch: JobProfile = {};
    if (company && !previous.profile.company?.trim()) patch.company = company;
    if (position && !previous.profile.position?.trim()) patch.position = position;
    if (postingUrl && !previous.profile.postingUrl?.trim()) patch.postingUrl = postingUrl;
    const filled = updateJobProfile(previous, expectedVersion, patch);
    if (!filled.ok) return failed(filled.failure);
    job = filled.job;
  } else {
    if (match.kind !== 'none' || !args.createIfMissing || expectedVersion !== undefined) {
      return review(match.kind, match.candidates);
    }
    if (!newJobId) throw new AgentInputError('条件建档需要稳定的 newJobId。');
    const collision = jobs.find(candidate => candidate.id === newJobId);
    if (collision) return review('idConflict', [collision]);
    const created = createJob({ company, position, postingUrl }, { generateId: () => newJobId });
    if (!created.ok) return failed(created.failure);
    job = created.job;
  }

  const appended = step.kind === 'interview'
    ? logInterviewStep(job, job.version, step, { generateId: () => nodeId })
    : dispatchJobCommand(job, { kind: 'log-step', jobId: job.id, expectedVersion: job.version, nodeId, step });
  if (!appended.ok) return failed(appended.failure);
  // 两个领域动作的中间态从未公开。一次插入为 v1，一次更新只推进一个版本。
  return commit(db, { ...appended.job, version: job.version }, previous, nodeId, jobs);
}

function canReschedule(node: FlowNode) {
  return node.kind === 'offer' || (node.kind === 'assessment' && !node.completed) ||
    (node.kind === 'interview' && node.status === 'pending');
}

async function reschedule(
  db: D1Database,
  { jobId, expectedVersion, nodeId, previous, when, targetKind }: ReturnType<typeof parseReschedule> & { targetKind?: unknown },
) {
  const job = await getJob(db, jobId);
  if (!job) return review('notFound', []);
  if (!isFollowingUp(job)) return review('ended', [job]);
  const node = job.flow.find(item => item.id === nodeId);
  if (!node || (targetKind && node.kind !== targetKind)) return review('nodeMismatch', [job], { nodeId });
  if (node.kind === 'applied' || node.kind === 'oc') return rejected(403, 'forbidden', '该环节不支持改期。');
  if (!canReschedule(node)) return review('completed', [job], { nodeId });
  const current = getTime(node);
  if (sameTime(current, when)) return recorded(job, nodeId);
  if (job.version !== expectedVersion) return conflict();
  if (!sameTime(current, previous)) return review('previousMismatch', [job], { nodeId, current });
  const possible = job.flow.filter(other => other.kind === node.kind && canReschedule(other) &&
    sameTime(getTime(other), previous) &&
    (other.kind !== 'interview' || (node.kind === 'interview' && other.round === node.round)));
  if (possible.length > 1) {
    return review('ambiguousStep', [job], { nodeIds: possible.map(item => item.id) });
  }
  const result = node.kind === 'interview'
    ? updateInterviewStep(job, expectedVersion, nodeId, { scheduledAt: when })
    : node.kind === 'assessment'
      ? updateAssessmentStep(job, expectedVersion, nodeId, { deadline: when })
      : updateOfferStep(job, expectedVersion, nodeId, { replyDeadline: when });
  if (!result.ok) return failed(result.failure);
  return commit(db, result.job, job, nodeId);
}

function handleInputError(error: unknown): Result {
  if (!(error instanceof AgentInputError)) throw error;
  return rejected(error.status, error.status === 403 ? 'forbidden' : 'invalidInput', error.message);
}

export async function runAgentTool(db: D1Database, name: string, args: unknown): Promise<Result> {
  try {
    switch (name) {
      case 'search_jobs': return await searchJobs(db, parseSearch(args));
      case 'get_job': return confirmed({ job: await getJob(db, parseJobId(args)) });
      case 'get_schedule': {
        const filter = parseSchedule(args);
        return confirmed({ schedule: listJobSchedule(await listJobs(db), filter) });
      }
      case 'create_job': return await createApplication(db, parseCreate(args));
      case 'update_job': return await fillProfile(db, parseUpdate(args));
      case 'record_progress': return await recordProgress(db, parseProgress(args));
      case 'reschedule_step': return await reschedule(db, parseReschedule(args));
      default: return rejected(403, 'forbidden', '不允许此 Agent 操作。');
    }
  } catch (error) {
    return handleInputError(error);
  }
}

/** HTTP 旧单条命令只能映射到同一受限操作。整批拒绝，绝不拆分执行。 */
export async function runAgentCommand(db: D1Database, body: unknown): Promise<Result> {
  if (!body || typeof body !== 'object') return rejected(400, 'invalidInput', '请提交单个操作。');
  if (Array.isArray(body) || 'commands' in body) return rejected(403, 'batchForbidden', '不再接受批量操作。');
  const { kind, ...args } = body as Record<string, unknown>;
  switch (kind) {
    case 'create-job': case 'create_job': return runAgentTool(db, 'create_job', args);
    case 'update-profile': case 'update_job': return runAgentTool(db, 'update_job', args);
    case 'log-step': case 'record_progress': return runAgentTool(db, 'record_progress', args);
    case 'reschedule_step': return runAgentTool(db, 'reschedule_step', args);
    case 'update-step':
      try {
        return await reschedule(db, parseLegacyReschedule(args));
      } catch (error) {
        return handleInputError(error);
      }
    default: return rejected(403, 'forbidden', '不允许此 Agent 操作。');
  }
}
