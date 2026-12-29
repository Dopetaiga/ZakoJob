/**
 * v1 备份的编码与整包校验。
 *
 * 备份文件来自用户或另一台设备，属于不可信输入：
 * 解码时逐字段验证结构、重复标识、合法状态与可解析的日期，
 * 全部通过才返回可信的 BackupFile；任何问题都不触碰目标存储。
 * 两种运行模式共用本格式，编解码保留日期或具体时刻两种精度。
 */

import { validateDeadlineFormat } from '../domain/index.ts';
import type {
  AppliedNode,
  AssessmentNode,
  Deadline,
  FlowNode,
  InterviewNode,
  Job,
  OcNode,
  OfferNode,
} from '../domain/index.ts';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  PREFERENCE_SCOPES,
  type BackupDecodeResult,
  type BackupFile,
  type BackupIssue,
  type BoardPreferences,
} from './contract.ts';
import { validatePreferences } from './preferences.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type BackupCheck = { importing: boolean; issues: BackupIssue[] };

/** 错误只定位到已知对象，未知键本身也可能含有私密信息。 */
function checkFields(
  check: BackupCheck,
  path: string,
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (check.importing && Object.keys(value).some(key => !allowed.includes(key))) {
    check.issues.push({ path, message: '含有普通岗位备份不支持的字段。' });
  }
}

/**
 * 用同一份 v1 规则逐字段重建岗位、节点、安排、晋级依据及偏好。
 * 导出忽略额外字段，导入拒绝整包。不展开存储对象或引用其嵌套值。
 */
export function encodeBackup(
  applications: readonly Job[],
  preferences: BoardPreferences,
): BackupFile {
  const result = readBackup({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    applications,
    preferences,
  }, { importing: false, issues: [] });
  if (!result.ok) throw new Error('看板数据无法生成有效的岗位备份。');
  return result.backup;
}

/** 期限校验：结构 + 可解析的真实日历日期与时刻。 */
function checkDeadline(
  value: unknown,
  path: string,
  check: BackupCheck,
): Deadline | null {
  const { issues } = check;
  if (!isPlainObject(value)) {
    issues.push({ path, message: '期限必须是对象。' });
    return null;
  }
  const precision = value.precision;
  if (precision !== 'date' && precision !== 'datetime') {
    issues.push({
      path: `${path}.precision`,
      message: 'precision 只能是 date 或 datetime。',
    });
    return null;
  }
  if (typeof value.date !== 'string') {
    issues.push({ path: `${path}.date`, message: '日期必须是字符串。' });
    return null;
  }
  const date = value.date;
  if (precision === 'date') {
    checkFields(check, path, value, ['precision', 'date']);
    const message = validateDeadlineFormat({ precision: 'date', date });
    if (message) {
      issues.push({ path, message: '请输入有效的日历日期。' });
      return null;
    }
    return { precision: 'date', date };
  }
  checkFields(check, path, value, ['precision', 'date', 'time', 'timeZone']);
  if (typeof value.time !== 'string') {
    issues.push({ path: `${path}.time`, message: '时刻必须是字符串。' });
    return null;
  }
  const time = value.time;
  const message = validateDeadlineFormat({ precision: 'datetime', date, time });
  if (message) {
    issues.push({ path, message: '请输入有效的日历日期和时刻。' });
    return null;
  }
  if (value.timeZone !== undefined) {
    if (typeof value.timeZone !== 'string' || !value.timeZone.trim()) {
      issues.push({ path: `${path}.timeZone`, message: '时区必须是 IANA 时区名称字符串。' });
      return null;
    }
    return { precision: 'datetime', date, time, timeZone: value.timeZone };
  }
  return { precision: 'datetime', date, time };
}

/** 校验流程节点：种类、各字段与节点内唯一标识。 */
function checkFlowNode(
  value: unknown,
  path: string,
  seenNodeIds: Set<string>,
  check: BackupCheck,
): FlowNode | null {
  const { issues } = check;
  if (!isPlainObject(value)) {
    issues.push({ path, message: '流程节点必须是对象。' });
    return null;
  }
  const kind = value.kind;
  const id = value.id;
  if (typeof id !== 'string' || !id.trim()) {
    issues.push({ path: `${path}.id`, message: '节点 ID 必须是非空字符串。' });
    return null;
  }
  if (seenNodeIds.has(id)) {
    issues.push({ path: `${path}.id`, message: '节点 ID 在该岗位内重复。' });
    return null;
  }
  seenNodeIds.add(id);
  switch (kind) {
    case 'applied': {
      checkFields(check, path, value, ['kind', 'id']);
      const node: AppliedNode = { kind: 'applied', id };
      return node;
    }
    case 'assessment': {
      checkFields(check, path, value, ['kind', 'id', 'completed', 'deadline']);
      if (typeof value.completed !== 'boolean') {
        issues.push({ path: `${path}.completed`, message: 'completed 必须是布尔值。' });
        return null;
      }
      const node: AssessmentNode = { kind: 'assessment', id, completed: value.completed };
      if (value.deadline !== undefined && value.deadline !== null) {
        const deadline = checkDeadline(value.deadline, `${path}.deadline`, check);
        if (!deadline) {
          return null;
        }
        node.deadline = deadline;
      }
      return node;
    }
    case 'interview': {
      checkFields(check, path, value, ['kind', 'id', 'round', 'status', 'scheduledAt', 'sameRound', 'passedBy']);
      if (typeof value.round !== 'string' || !value.round.trim()) {
        issues.push({ path: `${path}.round`, message: '面试轮次名称不能为空。' });
        return null;
      }
      if (value.status !== 'pending' && value.status !== 'done') {
        issues.push({
          path: `${path}.status`,
          message: '面试状态只能是 pending 或 done。',
        });
        return null;
      }
      const node: InterviewNode = {
        kind: 'interview',
        id,
        round: value.round,
        status: value.status,
      };
      if (value.sameRound !== undefined && typeof value.sameRound !== 'boolean') {
        issues.push({ path: `${path}.sameRound`, message: '同轮加试必须是布尔值。' });
        return null;
      }
      if (value.sameRound) node.sameRound = true;
      const passedBy = value.passedBy;
      if (passedBy !== undefined) {
        if (node.status !== 'done' || !isPlainObject(passedBy) ||
            typeof passedBy.nodeId !== 'string' || !passedBy.nodeId.trim() ||
            (passedBy.previousStatus !== 'pending' && passedBy.previousStatus !== 'done')) {
          issues.push({ path: `${path}.passedBy`, message: '晋级依据须包含触发场次和合法原状态，当前状态须为 done。' });
          return null;
        }
        checkFields(check, `${path}.passedBy`, passedBy, ['nodeId', 'previousStatus']);
        node.passedBy = { nodeId: passedBy.nodeId, previousStatus: passedBy.previousStatus };
      }
      if (value.scheduledAt !== undefined && value.scheduledAt !== null) {
        const scheduledAt = checkDeadline(value.scheduledAt, `${path}.scheduledAt`, check);
        if (!scheduledAt) {
          return null;
        }
        node.scheduledAt = scheduledAt;
      }
      return node;
    }
    case 'oc': {
      checkFields(check, path, value, ['kind', 'id']);
      const node: OcNode = { kind: 'oc', id };
      return node;
    }
    case 'offer': {
      checkFields(check, path, value, ['kind', 'id', 'replyDeadline']);
      const node: OfferNode = { kind: 'offer', id };
      if (value.replyDeadline !== undefined && value.replyDeadline !== null) {
        const replyDeadline = checkDeadline(value.replyDeadline, `${path}.replyDeadline`, check);
        if (!replyDeadline) {
          return null;
        }
        node.replyDeadline = replyDeadline;
      }
      return node;
    }
    default:
      issues.push({ path: `${path}.kind`, message: '未知的环节种类。' });
      return null;
  }
}

/** 校验一份岗位记录：标识唯一、资料合法、流程有序、结果合法。 */
function checkJob(value: unknown, path: string, seenJobIds: Set<string>, check: BackupCheck): Job | null {
  const { issues } = check;
  if (!isPlainObject(value)) {
    issues.push({ path, message: '岗位必须是对象。' });
    return null;
  }
  checkFields(check, path, value, ['id', 'profile', 'starred', 'flow', 'outcome', 'version']);
  const id = value.id;
  if (typeof id !== 'string' || !id.trim()) {
    issues.push({ path: `${path}.id`, message: '岗位 ID 必须是非空字符串。' });
    return null;
  }
  if (seenJobIds.has(id)) {
    issues.push({ path: `${path}.id`, message: '岗位 ID 在备份中重复。' });
    return null;
  }
  seenJobIds.add(id);
  const markInvalid = (field: string, message: string) => {
    issues.push({ path: `${path}.${field}`, message });
  };

  // 资料：可序列化的六项文本字段。
  const profileValue = value.profile;
  if (!isPlainObject(profileValue)) {
    markInvalid('profile', '资料必须是对象。');
    return null;
  }
  const profile: Job['profile'] = {};
  const profileFields = ['company', 'position', 'postingUrl', 'location', 'salary', 'jobDescription'] as const;
  checkFields(check, `${path}.profile`, profileValue, profileFields);
  for (const key of profileFields) {
    const fieldValue = profileValue[key];
    if (fieldValue === undefined) {
      continue;
    }
    if (fieldValue === null) {
      continue;
    }
    if (typeof fieldValue !== 'string') {
      markInvalid(`profile.${key}`, '资料字段必须是字符串。');
      return null;
    }
    profile[key] = fieldValue;
  }
  if (!profile.postingUrl && !(profile.company?.trim() && profile.position?.trim())) {
    markInvalid('profile', '岗位须有招聘链接，或同时有公司与职位。');
    return null;
  }
  if (profile.postingUrl) {
    try {
      const url = new URL(profile.postingUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('protocol');
      }
    } catch {
      markInvalid('profile.postingUrl', '招聘链接必须是可打开的 HTTP 或 HTTPS 地址。');
      return null;
    }
  }

  // 版本与星标。
  if (typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1) {
    markInvalid('version', '版本必须是正整数。');
    return null;
  }
  if (typeof value.starred !== 'boolean') {
    markInvalid('starred', 'starred 必须是布尔值。');
    return null;
  }

  // 有序流程：节点 ID 在岗位内唯一，按原有顺序还原。
  if (!Array.isArray(value.flow)) {
    markInvalid('flow', '流程必须是数组。');
    return null;
  }
  const seenNodeIds = new Set<string>();
  const flow: FlowNode[] = [];
  for (const [index, nodeValue] of value.flow.entries()) {
    const node = checkFlowNode(nodeValue, `${path}.flow[${index}]`, seenNodeIds, check);
    if (!node) {
      return null;
    }
    flow.push(node);
  }
  // 节点 ID 已在岗位内去重。只允许指向紧邻的下一场面试，因此一次登记至多晋级一场。
  let nextInterview: InterviewNode | undefined;
  for (let i = flow.length - 1; i >= 0; i--) {
    const node = flow[i];
    if (node.kind !== 'interview') continue;
    if (node.passedBy && (node.passedBy.nodeId !== nextInterview?.id || nextInterview.sameRound)) {
      markInvalid(`flow[${i}].passedBy.nodeId`, '晋级依据须指向本岗位紧邻的下一场面试，且不能由同轮加试触发。');
      return null;
    }
    nextInterview = node;
  }

  // 结果：空或合法状态。
  let outcome: Job['outcome'] = null;
  if (value.outcome !== undefined && value.outcome !== null) {
    if (!isPlainObject(value.outcome)) {
      markInvalid('outcome', '申请结果必须是对象。');
      return null;
    }
    checkFields(check, `${path}.outcome`, value.outcome, ['status']);
    if (
      value.outcome.status !== 'closedByEmployer' &&
      value.outcome.status !== 'declinedByUser'
    ) {
      markInvalid(
        'outcome.status',
        '结果只能是 closedByEmployer 或 declinedByUser。',
      );
      return null;
    }
    outcome = { status: value.outcome.status };
  }

  return { id, profile, starred: value.starred, flow, outcome, version: value.version };
}

function checkPreferences(value: unknown, check: BackupCheck): BoardPreferences | null {
  function checkLayout(layout: unknown, path: string): void {
    if (!isPlainObject(layout)) return;
    checkFields(check, path, layout, ['modules']);
    if (!Array.isArray(layout.modules)) return;
    for (const [index, entry] of layout.modules.entries()) {
      if (!isPlainObject(entry)) continue;
      const entryPath = `${path}.modules[${index}]`;
      checkFields(check, entryPath, entry, ['id', 'visible']);
      if (typeof entry.id !== 'string') {
        check.issues.push({ path: entryPath, message: '模块标识必须是字符串。' });
      }
    }
  }

  const before = check.issues.length;
  if (isPlainObject(value)) {
    checkFields(check, 'preferences', value, PREFERENCE_SCOPES);
    checkLayout(value.shared, 'preferences.shared');
    for (const device of ['mobile', 'desktop']) {
      const override = value[device];
      if (!isPlainObject(override)) continue;
      const path = `preferences.${device}`;
      checkFields(check, path, override, override.overridden === true ? ['overridden', 'layout'] : ['overridden']);
      if (override.overridden === true) checkLayout(override.layout, `${path}.layout`);
    }
  }
  if (check.issues.length !== before) return null;
  const result = validatePreferences(value);
  if (result.ok) return result.preferences;
  for (const issue of result.issues) {
    check.issues.push({ path: issue.path, message: '备份中的布局偏好无效。' });
  }
  return null;
}

/**
 * 整包校验并解析一份已解析的备份 JSON（来自 JSON.parse 或存储读取）。
 * 全部岗位与偏好合法时返回可信 BackupFile；否则返回可定位到
 * 问题记录或字段的问题列表，目标尚未写入。
 */
export function decodeBackup(parsed: unknown): BackupDecodeResult {
  return readBackup(parsed, { importing: true, issues: [] });
}

function readBackup(parsed: unknown, check: BackupCheck): BackupDecodeResult {
  if (!isPlainObject(parsed)) {
    return { ok: false, issues: [{ path: '', message: '备份必须是 JSON 对象。' }] };
  }
  const { issues } = check;
  checkFields(check, '', parsed, ['format', 'version', 'applications', 'preferences']);
  if (parsed.format !== BACKUP_FORMAT) {
    issues.push({
      path: 'format',
      message: `格式标识应为「${BACKUP_FORMAT}」。`,
    });
  }
  if (parsed.version !== BACKUP_VERSION) {
    issues.push({
      path: 'version',
      message: `备份版本不受支持，本版本可读取 ${BACKUP_VERSION}。`,
    });
  }
  if (!Array.isArray(parsed.applications)) {
    issues.push({ path: 'applications', message: 'applications 必须是岗位数组。' });
  }
  const preferences = checkPreferences(parsed.preferences, check);

  const applications: Job[] = [];
  if (Array.isArray(parsed.applications)) {
    const seenJobIds = new Set<string>();
    for (const [index, jobValue] of parsed.applications.entries()) {
      const job = checkJob(jobValue, `applications[${index}]`, seenJobIds, check);
      if (job) {
        applications.push(job);
      }
    }
  }

  if (issues.length > 0 || !preferences) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      applications,
      preferences,
    },
  };
}
