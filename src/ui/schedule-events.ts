/**
 * 跨岗位日程事件投影（view-job-schedule 1.1）。
 *
 * 日历与跨岗位时间线两张视图共用同一份投影：从已读取的岗位卡
 * 生成带业务日期的安排清单，不引入新的领域模型或存储。
 * 日期始终表示卡片上的安排或期限，保留原精度：
 * 只投影有明确日期（date）的节点，时间待定或无日期的节点不投影；
 * 期限类节点即使已过期也保留，由 active 与状态说明其有效性。
 */

import { listJobSchedule, type Deadline, type FlowNode, type JobScheduleEntry, type JobScheduleFilter } from '../domain/index.ts';
import type { JobCardData, JobStep, StepTimeValue } from './types.ts';

export interface ScheduleEvent {
  /** 来源岗位 ID，用于从视图定位回岗位卡。 */
  jobId: string;
  /** 来源节点 ID，改期后原条目随之移动，撤回后消失。 */
  stepId: string;
  kind: JobScheduleEntry['kind'];
  company: string;
  position: string;
  /** 节点业务名称：面试为实际轮次（如「二面」），另有「笔试 / 测评」「书面 Offer」。 */
  label: string;
  /** 业务日期 YYYY-MM-DD，来自安排或期限，保留只含日期的精度。 */
  date: string;
  /** 具体时刻 HH:mm；只填日期时缺省，不自动补零点。 */
  time?: string;
  timeZone?: string;
  /** 是否计入有效安排：沿用近期安排规则，已结束申请与已完成节点为 false。 */
  active: boolean;
  /** 节点状态的明确说明：待面试／已面／已通过／待完成／已完成／答复期限。 */
  status: string;
}

/** 旧展示数据可能缺少时区，保持原精度，不推断设备时区。 */
function readDeadline(value?: StepTimeValue): Deadline | undefined {
  if (!value) return;
  if (value.precision === 'datetime' && value.time) {
    return { ...value, precision: 'datetime', time: value.time };
  }
  return { precision: 'date', date: value.date };
}

export function cardStepToFlowNode(step: JobStep): FlowNode {
  switch (step.kind) {
    case 'interview':
      return {
        id: step.id, kind: 'interview', round: step.roundLabel,
        status: step.status === 'completed' ? 'done' : 'pending',
        ...(step.passedBy && { passedBy: step.passedBy }),
        ...(step.sameRound && { sameRound: true }),
        scheduledAt: readDeadline(step.scheduledAt),
      };
    case 'assessment':
      return {
        id: step.id, kind: 'assessment', completed: step.completed,
        deadline: readDeadline(step.deadline),
      };
    case 'written_offer':
      return { id: step.id, kind: 'offer', replyDeadline: readDeadline(step.deadline) };
    default:
      return step;
  }
}

export function listScheduleEvents(
  jobs: readonly JobCardData[],
  filter?: JobScheduleFilter,
): ScheduleEvent[] {
  return jobs.flatMap(job => {
    const entries = listJobSchedule([{
      id: job.id, profile: { company: job.company, position: job.position },
      version: job.version, starred: job.starred, flow: job.steps.map(cardStepToFlowNode),
      outcome: job.result === null ? null : {
        status: job.result === 'rejected' ? 'closedByEmployer' : 'declinedByUser',
      },
    }], filter);
    return entries.map(({ jobId, nodeId, kind, label, when, active, status }) => ({
      jobId, stepId: nodeId, kind, company: job.company, position: job.position,
      label, date: when.date, active, status,
      ...(when.precision === 'datetime' ? { time: when.time } : {}),
      ...(when.precision === 'datetime' && when.timeZone ? { timeZone: when.timeZone } : {}),
    }));
  });
}
