/** 仅描述可发现的 Agent 接口。完整输入和写入权限由共用服务校验。 */
function object(properties: Record<string, unknown>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

const text = { type: 'string', minLength: 1 };
const date = { type: 'string', format: 'date' };
const deadline = {
  oneOf: [
    object({ precision: { const: 'date' }, date }, ['precision', 'date']),
    object({
      precision: { const: 'datetime' }, date,
      time: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' },
      timeZone: { ...text, description: 'IANA 时区，如 Asia/Shanghai。未知时请先核对。' },
    }, ['precision', 'date', 'time', 'timeZone']),
  ],
};

const clues = { company: text, position: text, postingUrl: { ...text, pattern: '^https?://' } };
const profile = object({ ...clues, location: text, salary: text, jobDescription: text });
const target = { jobId: text, expectedVersion: { type: 'integer', minimum: 1 } };
const step = {
  oneOf: [
    object({ kind: { enum: ['applied', 'oc'] } }, ['kind']),
    object({ kind: { const: 'assessment' }, deadline }, ['kind']),
    object({ kind: { const: 'interview' }, round: text, scheduledAt: deadline }, ['kind']),
    object({ kind: { const: 'offer' }, replyDeadline: deadline }, ['kind']),
  ],
};

function tool(name: string, description: string, inputSchema: ReturnType<typeof object>, readOnlyHint: boolean) {
  return { name, description, inputSchema, annotations: { readOnlyHint, openWorldHint: false } };
}

export const agentTools = [
  tool('search_jobs', '查询岗位候选及版本，可包含已结束申请。', object({
    query: text, company: text, position: text, url: text, includeEnded: { type: 'boolean' },
  }), true),
  tool('get_job', '按岗位 ID 读取资料、结果、历史和版本。', object({ jobId: text }, ['jobId']), true),
  tool('get_schedule', '按登记日期查询面试与期限，包含区间两端。', object({
    fromDate: date, toDate: date, kind: { enum: ['all', 'interview', 'deadline'] }, activeOnly: { type: 'boolean' },
  }), true),
  tool('create_job', '用稳定 ID 建档。提供招聘链接，或同时提供公司和职位。', object({
    jobId: text, input: profile,
  }, ['jobId', 'input']), false),
  tool('update_job', '按已读版本补充空缺资料。修改已有值请在网页核对。', object({
    ...target, patch: profile,
  }, ['jobId', 'expectedVersion', 'patch']), false),
  tool('record_progress', '登记一条新进展。已有岗位须带已读版本。未注明面试轮次时省略 round。'
    + '仅获准在无匹配时建档才传 createIfMissing 和稳定的 newJobId。', object({
    ...target, ...clues, nodeId: { ...text, description: '来源事件派生的稳定 ID，重试时沿用。' },
    step, createIfMissing: { type: 'boolean' }, newJobId: text,
  }, ['nodeId', 'step']), false),
  tool('reschedule_step', '仅按明确通知改期。指定待办节点、原安排（原先待定为 null）和新时间。', object({
    ...target, nodeId: text, previous: { anyOf: [deadline, { type: 'null' }] }, when: deadline,
  }, ['jobId', 'expectedVersion', 'nodeId', 'previous', 'when']), false),
];
